"""Reading a dump of the Lark design Base (the `lark-cli` layout) into design board rows, and the checks of an import.

A dump is `tables-*.json`, `fields/<table_id>.json`, `records/<table_id>.jsonl` (one record a line: `record_id`,
`created_time`, `last_modified_time`, `created_by` and the cells under `fields`) and `_meta.json` with `dumped_at`, the
time the dump was taken. A cell holds what Lark's API gives: a number or a numeric text, a text, a list of text
segments, a select's text, a person (`id`, name and e-mail), a list of them under `users`, a date in epoch milliseconds.
A top-level `_meta` key of any JSON file is not Lark's and is never read as data.

- Store codes and SKUs are kept as Lark wrote them; a SKU is compared by `sku_key` (stripped, upper case), as the
  registry's unique index compares it.
- A row never carries a person's name or e-mail: a person is looked up in the config maps by their Lark id, a
  designer by their legacy code, and the row holds the ERP user the map gives, or nothing. Order rows keep a fixed
  list of fields and no free text.
- Reconciliation is keyed by legacy designer code and day (or month), so it needs no ERP user.

Pure functions, no Frappe.
"""

import json
import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from pathlib import Path
from zoneinfo import ZoneInfo

from vet_design_board.core import design_points
from vet_design_board.core import design_sku as core_sku

ROLES = (
	"stores",
	"categories",
	"designers",
	"design",
	"video",
	"order",
	"month_team",
	"month_leader",
	"daily",
	"skip",
)
STORE_ROLES = ("design", "video")
TASK_ROLES = (*STORE_ROLES, "order")

# Lark's labels, as the Base shows them.
HAS_SALES = "Có Sales"
STATUS = {
	"Chờ làm": "todo",
	"Đang thiết kế": "in_progress",
	"Xong": "done",
	"Tạm ngưng": "paused",
	HAS_SALES: "done",
}
CONFIRMATION = {
	"Không cần khách xác nhận": "not_needed",
	"Cần khách xác nhận": "needed",
	"Đang chờ khách xác nhận": "waiting",
	"Khách đã chốt": "confirmed",
}
AMAZON_LISTING = {"✅ Được phép": "allowed", "❌ Không được phép": "not_allowed"}
CREATIVE_RATIO = {
	"Sáng tạo 100%>20%": "original",
	"Redesign trên 70% >50%": "redesign_70",
	"Redesign trên 50%>70%": "redesign_50",
	"Redesgin Dưới 50%<30%": "redesign_under_50",
	"Chưa listing": "not_listed",
}
VIDEO_REVIEW = {
	"Đã phân tích chỉ số": "analyzed",
	"Chờ phân tích chỉ số": "awaiting_analysis",
	"Đang theo dõi kết quả": "tracking",
	"Chưa chạy": "not_run",
}
# The month table's tier column, by the start of its label.
TIER = (
	("Bậc 1", design_points.TIER1),
	("Bậc 2", design_points.TIER2),
	("Bậc 3", design_points.TIER3),
	("Không thưởng", design_points.NONE),
	("Chưa có Target", design_points.NONE),
)
# The columns a table of each role must have; a table without them was given the wrong role.
NEEDS = {
	"stores": ("ID Store", "Store"),
	"categories": ("Tên", "Điểm"),
	"designers": ("ID Desnginer",),
	"design": ("Mã SKU sản phẩm", "ID Store", "Trạng thái"),
	"video": ("Mã SKU sản phẩm", "ID Store", "Trạng thái", "Sản phẩm"),
	"order": ("Mã đơn hàng", "Mã SKU sản phẩm", "Trạng thái"),
	"month_team": ("Year-Month", "Điểm theo tháng"),
	"month_leader": ("Year-Month", "Thưởng Leader"),
	"daily": ("Ngày", "Điểm theo ngày"),
}
# Supplier columns of the category table: (column, supplier).
SUPPLIERS = (
	("Hapix", "Hapix"),
	("Anprints", "Anprints"),
	("Lidong", "Lidong"),
	("Printdoor", "Printdoor"),
	("Dreamship", "Dreamship"),
	("Luxury", "Luxury"),
	("Template merchize", "Merchize"),
)
# The structured Lark columns a legacy design or video task keeps in `legacy_data`: (key, column).
LEGACY_DATA = (
	("level", "Cấp độ"),
	("approval_rate", "Tỷ lệ duyệt thiết kế"),
	("result_link", "Link kết quả"),
	("notify", "Gửi thông báo"),
)
# What a legacy task keeps of an order-return row: no request text, image, attachment or other free text.
ORDER_FIELDS = frozenset(
	{
		"work_type",
		"is_legacy",
		"legacy_key",
		"legacy_url",
		"legacy_order_code",
		"sku",
		"legacy_sku_fulfillment",
		"category",
		"points",
		"legacy_designer_code",
		"designer",
		"done_day",
		"status",
		"customer_confirmation",
		"points_status",
	}
)
# Keys of a parsed row that are not task fields: how the import matches, orders and dates it.
META = frozenset({"store_code", "seq", "created_ms", "edited_ms"})
TABLE_ID = re.compile(r"tbl[0-9A-Za-z]+")
THEME_LENGTH = 140
TEXT_LENGTH = 16383  # a TEXT column holds 65,535 bytes, and a character takes four at most


@dataclass(frozen=True)
class Skip:
	"""A record the import leaves out, and why."""

	reason: str


@dataclass(frozen=True)
class Maps:
	"""What turns a record into ERP values: the site's time zone (times), the Base's URL for record links, ERP users by
	legacy designer code and by Lark person id, the legacy designer code of a Lark person id or full name (from the
	designers table; kept in memory to read the points tables), the Base's time zone, in which a Lark date is a day, and
	the store code of each store name of the store table (`store_names`)."""

	tz: str = "Asia/Bangkok"
	base_url: str = ""
	designers: dict[str, str] = field(default_factory=dict)
	lark_users: dict[str, str] = field(default_factory=dict)
	codes: dict[str, str] = field(default_factory=dict)
	day_tz: str = "Asia/Bangkok"
	store_names: dict[str, str] = field(default_factory=dict)

	def person(self, value) -> str | None:
		"""The ERP user of the first mapped Lark person of a person cell."""
		for key in user_keys_of(value):
			if user := self.lark_users.get(key) or self.designers.get(self.codes.get(key, "")):
				return user
		return None


# ---------------------------------------------------------------- reading the dump


def load_dump(path) -> dict:
	"""The tables of the dump (id, name), the column names of each table and `dumped_at` (None without
	`_meta.json`). Records are read table by table with `records`."""
	root = Path(path)
	tables = []
	for page in sorted(root.glob("tables-*.json")):
		tables.extend(json.loads(page.read_text(encoding="utf-8"))["data"]["tables"])
	# A table id names files of the dump: one that is not a Lark id could point outside it.
	if bad := [t["id"] for t in tables if not TABLE_ID.fullmatch(str(t["id"]))]:
		raise ValueError(f"not a Lark table id: {', '.join(str(b) for b in bad)}")
	columns = {}
	for table in tables:
		spec = root / "fields" / f"{table['id']}.json"
		if spec.is_file():
			columns[table["id"]] = [
				f["name"] for f in json.loads(spec.read_text(encoding="utf-8"))["data"]["fields"]
			]
	meta = root / "_meta.json"
	dumped_at = json.loads(meta.read_text(encoding="utf-8")).get("dumped_at") if meta.is_file() else None
	return {"root": str(root), "tables": tables, "columns": columns, "dumped_at": dumped_at or None}


def records(dump: dict, table_id: str) -> Iterator[dict]:
	"""The records of one table, one at a time (the whole dump does not fit in memory as objects)."""
	path = Path(dump["root"]) / "records" / f"{table_id}.jsonl"
	if not path.is_file():
		return
	with path.open(encoding="utf-8") as lines:
		for line in lines:
			if line.strip():
				yield json.loads(line)


def missing_columns(role: str, columns: Iterable[str]) -> list[str]:
	return [name for name in NEEDS.get(role, ()) if name not in set(columns)]


# ---------------------------------------------------------------- cells


def _number_text(value: int | float) -> str:
	return str(int(value)) if float(value).is_integer() else str(value)


def text_of(value) -> str:
	"""The text a cell shows: text segments joined, a number as text, a select or link by its text, several values
	joined by ", ". A person or a group chat gives no text (a name is never read)."""
	if value is None or isinstance(value, bool):
		return ""
	if isinstance(value, int | float):
		return _number_text(value)
	if isinstance(value, str):
		return value.strip()
	if isinstance(value, dict):
		for key in ("text", "link", "value"):
			if value.get(key) not in (None, ""):
				return text_of(value[key])
		return ""
	if isinstance(value, list):
		parts = [text_of(item) for item in value]
		if value and all(isinstance(item, dict) for item in value):
			return "".join(parts).strip()
		return ", ".join(part for part in parts if part)
	return ""


def prose_of(value, links: bool = False) -> str:
	"""The text of a free-text cell as Lark shows it: its segments joined as they are, spaces kept; with `links`, a link
	segment is written as its target, whatever title Lark shows for it."""
	if isinstance(value, list) and value and all(isinstance(item, dict) for item in value):
		return "".join(
			str(
				item["link"]
				if links and item.get("type") == "url" and item.get("link")
				else item.get("text") or ""
			)
			for item in value
		).strip()
	return text_of(value)


def number_of(value) -> Decimal | None:
	"""A cell's number (Lark sends some numbers as text), None when empty or not a number."""
	text = text_of(value)
	if not text:
		return None
	try:
		number = Decimal(text)
	except InvalidOperation:
		return None
	return number if number.is_finite() else None


def user_keys_of(value) -> list[str]:
	"""The Lark ids of the people (or group chats) of a cell: one, a list, or a formula's `users`/`groups`. Used only
	to look a person up in the config; never stored."""
	if isinstance(value, dict):
		for key in ("users", "groups"):
			if key in value:
				return user_keys_of(value[key])
		return [value["id"]] if isinstance(value.get("id"), str) and value["id"] else []
	if isinstance(value, list):
		return [key for item in value for key in user_keys_of(item)]
	return []


def person_emails(records: Iterable[dict]) -> dict[str, str]:
	"""The e-mail (lower case) of each Lark person a record names, by Lark id: who made it and its person cells,
	formulas included. Used only to find the person's ERP account; never stored."""
	emails: dict[str, str] = {}

	def walk(value) -> None:
		if isinstance(value, list):
			for item in value:
				walk(item)
		elif isinstance(value, dict):
			if "users" in value:
				walk(value["users"])
				return
			key, email = value.get("id"), value.get("email")
			if isinstance(key, str) and key and isinstance(email, str) and "@" in email:
				emails[key] = email.strip().lower()

	for record in records:
		walk(record.get("created_by"))
		for value in (record.get("fields") or {}).values():
			walk(value)
	return emails


def moment_of(epoch_ms, tz: str) -> datetime | None:
	"""A Lark time (epoch milliseconds) as the naive site time it was."""
	number = number_of(epoch_ms)
	if number is None:
		return None
	moment = datetime.fromtimestamp(int(number) / 1000, UTC).astimezone(ZoneInfo(tz))
	return moment.replace(tzinfo=None)


def day_of(epoch_ms, tz: str) -> date | None:
	moment = moment_of(epoch_ms, tz)
	return moment.date() if moment else None


def seq_of(fields: dict) -> int:
	"""The number of a store row: `Khoá STT` once Lark locked it, else `STT` (which moves while unlocked); 0 when
	neither is a whole number above 0."""
	for column in ("Khoá STT", "STT"):
		number = number_of(fields.get(column))
		if number is not None:
			return int(number) if number == number.to_integral_value() and number > 0 else 0
	return 0


def store_code_of(fields: dict) -> str:
	return text_of(fields.get("ID Store"))


def task_store_code(fields: dict, maps: Maps) -> str:
	"""The store code of a task row: its `ID Store` when that is a code of the store table, else the code the store table
	gives the row's `Store` name, as Lark's own lookup does (a dump can hold the lookup's internal ids instead of its
	text); empty when neither resolves."""
	code = store_code_of(fields)
	if code in maps.store_names.values():
		return code
	return maps.store_names.get(text_of(fields.get("Store")), "")


def task_designer_code(fields: dict, maps: Maps) -> str:
	"""The legacy designer code of a task row: its `ID Desnginer` when that is a code of the designers table, else the
	code the designers table gives the row's `Designer` name (the same lookup as for stores), else the cell as it is."""
	code = text_of(fields.get("ID Desnginer"))
	if code in maps.codes.values():
		return code
	return maps.codes.get(text_of(fields.get("Designer"))) or code


def store_names(rows: Iterable[dict]) -> dict[str, str]:
	"""Store code by store name, from the records of the store table."""
	names = {}
	for record in rows:
		f = record.get("fields") or {}
		if (code := store_code_of(f)) and (name := text_of(f.get("Store"))):
			names[name] = code
	return names


def ambiguous_store_names(rows: Iterable[dict]) -> dict[str, list[str]]:
	"""Store names the store table gives more than one code: a task row of such a name has no single store."""
	codes: dict[str, set[str]] = {}
	for record in rows:
		f = record.get("fields") or {}
		if (code := store_code_of(f)) and (name := text_of(f.get("Store"))):
			codes.setdefault(name, set()).add(code)
	return {name: sorted(held) for name, held in sorted(codes.items()) if len(held) > 1}


def legacy_key(table_id: str, record: dict) -> str:
	return f"{table_id}:{record.get('record_id') or record.get('id') or ''}"


def record_number(kind: str, table_id: str, record: dict, maps: Maps) -> dict:
	"""The store code, number and SKU of a design or video record, whatever else it holds: Lark used the number even
	when the import leaves the record out, so the floors and the freeze list read these, not the imported rows."""
	f = record.get("fields") or {}
	store = task_store_code(f, maps)
	return {
		"work_type": kind,
		"legacy_key": legacy_key(table_id, record),
		"store_code": store,
		"seq": seq_of(f) if store else 0,
		"sku": text_of(f.get("Mã SKU sản phẩm")),
	}


def _url(maps: Maps, table_id: str, record_id: str) -> str | None:
	return f"{maps.base_url}?table={table_id}&record={record_id}" if maps.base_url else None


# ---------------------------------------------------------------- rows


def legacy_task(kind: str, table_id: str, record: dict, maps: Maps) -> dict | Skip:
	"""The task fields of a design, video or order-return record (`is_legacy = 1`), with `store_code`, `seq`,
	`created_ms` and `edited_ms` beside them (META); `category` is the category's Lark name and `points` a Decimal.
	Order rows keep ORDER_FIELDS only."""
	f = record.get("fields") or {}
	label = text_of(f.get("Trạng thái"))
	if label and label not in STATUS:
		return Skip("unknown_status")
	code = task_designer_code(f, maps)
	store = task_store_code(f, maps) if kind in STORE_ROLES else ""
	sku = text_of(f.get("Mã SKU sản phẩm"))
	category = text_of(f.get("Loại Thiết Kế (tính điểm)"))
	if not (label or code or store or sku or category):
		return Skip("empty")
	status = STATUS.get(label, "todo")
	done = status == "done"
	key = legacy_key(table_id, record)
	designer = maps.designers.get(code) or maps.person(f.get("Designer (User Lark)"))
	row = {
		"work_type": kind,
		"is_legacy": 1,
		"legacy_key": key,
		"legacy_url": _url(maps, table_id, key.split(":", 1)[1]),
		"sku": sku or None,
		"category": category or None,
		"points": number_of(f.get("Điểm")) or Decimal(0),
		"legacy_designer_code": code or None,
		"designer": designer,
		"done_day": day_of(f.get("Ngày hoàn thành"), maps.day_tz) if done else None,
		"status": status,
		"points_status": "open",
		"store_code": store,
		"seq": seq_of(f) if store else 0,
		"created_ms": record.get("created_time"),
		"edited_ms": record.get("last_modified_time"),
	}
	if kind == "order":
		row.update(
			legacy_order_code=text_of(f.get("Mã đơn hàng")) or None,
			legacy_sku_fulfillment=text_of(f.get("SKU Fulfillment")) or None,
			customer_confirmation=CONFIRMATION.get(text_of(f.get("Xác nhận của khách")), ""),
		)
		return row
	quantity = number_of(f.get("Số lượng"))
	data = {key: text for key, column in LEGACY_DATA if (text := text_of(f.get(column)))}
	row.update(
		product=text_of(f.get("Sản phẩm" if kind == "video" else "Mã sản phẩm")) or None,
		personalized=1 if f.get("Personalized") else 0,
		quantity=max(int(quantity), 1) if quantity is not None and quantity >= 1 else 1,
		theme=text_of(f.get("Chủ đề"))[:THEME_LENGTH] or None,
		request_text=prose_of(f.get("Yêu cầu Video" if kind == "video" else "Yêu cầu thiết kế"))[:TEXT_LENGTH]
		or None,
		reference_links=prose_of(f.get("Link Tham Khảo"), links=True)[:TEXT_LENGTH] or None,
		note=(prose_of(f.get("Ghi chú dữ liệu")) or prose_of(f.get("Ghi chú mẫu")))[:TEXT_LENGTH] or None,
		deadline=moment_of(f.get("Deadline"), maps.tz),
		has_sales=1 if label == HAS_SALES else 0,
		requested_by=maps.person(record.get("created_by") or f.get("Người tạo task")),
		requested_at=moment_of(record.get("created_time"), maps.tz),
		started_at=moment_of(f.get("Ngày bắt đầu"), maps.tz),
		done_at=moment_of(f.get("Giờ hoàn thành") or f.get("Ngày hoàn thành"), maps.tz) if done else None,
		amazon_listing=AMAZON_LISTING.get(text_of(f.get("Listing Amazon")), ""),
		creative_ratio=CREATIVE_RATIO.get(text_of(f.get("Tỷ lên mẫu sáng tạo")), ""),
		video_review=VIDEO_REVIEW.get(text_of(f.get("Trạng thái Review Video")), "")
		if kind == "video"
		else "",
		legacy_data=json.dumps(data, ensure_ascii=False, sort_keys=True) if data else None,
	)
	return row


def store_of(record: dict, maps: Maps) -> dict | Skip:
	"""A record of the store table: its code, the store's name, platform, the two group chats and the default
	designer."""
	f = record.get("fields") or {}
	code = store_code_of(f)
	if not code:
		return Skip("no_code")
	chats = [user_keys_of(f.get(column)) for column in ("Nhóm lên mẫu", "Nhóm trả mẫu")]
	return {
		"code": code,
		"name": text_of(f.get("Store")) or code,
		"platform": text_of(f.get("Platform")) or None,
		"new_task_chat_id": chats[0][0] if chats[0] else None,
		"return_chat_id": chats[1][0] if chats[1] else None,
		"default_designer": maps.person(f.get("Designer")),
		"created_ms": record.get("created_time") or 0,
	}


def category_of(record: dict) -> dict | Skip:
	"""A record of the category table (its image is not copied). Its product code is the new one where the row has it,
	else the old one (the column was renamed when the new codes came), else the column of a dump made before that."""
	f = record.get("fields") or {}
	name = text_of(f.get("Tên"))
	if not name:
		return Skip("no_name")
	new_code = text_of(f.get("Mã sản phẩm mới"))
	return {
		"category_name": name,
		"design_kind": text_of(f.get("Loại thiết kế")) or None,
		"group_name": text_of(f.get("Danh mục")) or None,
		"product_code": new_code or text_of(f.get("Mã sản phẩm cũ")) or text_of(f.get("Mã sản phẩm")),
		"product_confirmed": int(bool(new_code)),
		"points": number_of(f.get("Điểm")) or Decimal(0),
		"difficulty": text_of(f.get("Mức độ")) or None,
		"rules": text_of(f.get("Quy định")) or None,
		"avg_time": text_of(f.get("Thời gian trung bình hoàn thành mẫu")) or None,
		"supplier_refs": [
			{"supplier": supplier, "ref": ref}
			for column, supplier in SUPPLIERS
			if (ref := text_of(f.get(column)))
		],
	}


def designer_codes(rows: Iterable[dict]) -> dict[str, str]:
	"""Legacy designer code by Lark person id and by full name, from the designers table: how the points tables,
	which name a designer, are read. Kept in memory only."""
	codes = {}
	for record in rows:
		f = record.get("fields") or {}
		if not (code := text_of(f.get("ID Desnginer"))):
			continue
		for key in user_keys_of(f.get("User Lark")):
			codes[key] = code
		if name := text_of(f.get("Họ và tên Designer")):
			codes[name] = code
	return codes


def _code(fields: dict, codes: dict[str, str]) -> str | None:
	for key in [*user_keys_of(fields.get("User Lark")), text_of(fields.get("Họ và tên Designer"))]:
		if key and key in codes:
			return codes[key]
	return None


def tier_of(label: str, points: Decimal, required: Decimal) -> str:
	"""The tier of a month row by its label; a formula cell that came back as an option id instead of its text gets
	the tier Lark's formula gives the row's numbers."""
	for prefix, tier in TIER:
		if label.startswith(prefix):
			return tier
	if required <= 0:
		return design_points.NONE
	return design_points.bonus(design_points.Params(), points, required).tier


def lark_months(team: Iterable[dict], leader: Iterable[dict], codes: dict[str, str]) -> tuple[dict, int]:
	"""The months Lark paid, by `YYYY-MM`: a row per designer (by legacy code) and the leader's bonus; and the number
	of team rows left out (no month or no known designer)."""
	months: dict[str, dict] = {}
	left_out = 0

	def month(year_month: str) -> dict:
		return months.setdefault(
			year_month,
			{"rows": [], "leader_code": None, "team_excess": Decimal(0), "leader_rate": 0, "leader_bonus": 0},
		)

	def num(f: dict, column: str) -> Decimal:
		return number_of(f.get(column)) or Decimal(0)

	for record in team:
		f = record.get("fields") or {}
		year_month, code = text_of(f.get("Year-Month")), _code(f, codes)
		if not (re.fullmatch(r"\d{4}-\d{2}", year_month) and code):
			left_out += 1
			continue
		points, required = num(f, "Điểm theo tháng"), num(f, "Điểm yêu cầu (final)")
		month(year_month)["rows"].append(
			{
				"code": code,
				"override_workdays": int(number_of(f.get("Ngày công theo tháng (manual)")) is not None),
				"workdays": num(f, "Ngày công theo tháng (final)"),
				"leave_days": num(f, "Số ngày nghỉ thực tế"),
				"override_required": int(number_of(f.get("Điểm yêu cầu (manual)")) is not None),
				"required_points": required,
				"points": points,
				"excess": num(f, "Điểm dư"),
				"ratio": num(f, "% Điểm vượt thực tế"),
				"tier": tier_of(text_of(f.get("Phân loại Mức/Bậc thưởng")), points, required),
				"bonus_points": num(f, "Điểm tính thưởng"),
				"bonus_amount": int(num(f, "Thưởng").quantize(Decimal(1), ROUND_HALF_UP)),
			}
		)
	for record in leader:
		f = record.get("fields") or {}
		year_month = text_of(f.get("Year-Month"))
		if not re.fullmatch(r"\d{4}-\d{2}", year_month):
			continue
		month(year_month).update(
			leader_code=_code(f, codes),
			team_excess=num(f, "Tổng điểm dư team"),
			leader_rate=int(num(f, "Đơn giá thưởng Leader")),
			leader_bonus=int(num(f, "Thưởng Leader").quantize(Decimal(1), ROUND_HALF_UP)),
		)
	return months, left_out


def lark_daily(rows: Iterable[dict], codes: dict[str, str], tz: str) -> dict[tuple[str, date], Decimal]:
	"""Lark's points per designer (legacy code) and day (in the Base's zone `tz`), from the daily table, rounded to
	0.01."""
	out: dict[tuple[str, date], list[Decimal]] = {}
	for record in rows:
		f = record.get("fields") or {}
		code, day = _code(f, codes), day_of(f.get("Ngày"), tz)
		if code and day:
			out.setdefault((code, day), []).append(number_of(f.get("Điểm theo ngày")) or Decimal(0))
	return {key: design_points.day_points(values) for key, values in out.items()}


# ---------------------------------------------------------------- SKUs, numbers and conflicts


def sku_key(sku: str | None) -> str:
	"""A SKU as the registry's unique index compares it (case-insensitive) without the spaces around it."""
	return (sku or "").strip().upper()


def sku_groups(rows: Iterable[dict]) -> tuple[dict[str, list[dict]], list[dict]]:
	"""Rows by SKU key, oldest record first (the one the registry row names first), and every key held by more than
	one record: the first spelling and the records' legacy keys."""
	by_key: dict[str, list[dict]] = {}
	for row in rows:
		if key := sku_key(row.get("sku")):
			by_key.setdefault(key, []).append(row)
	for group in by_key.values():
		group.sort(key=lambda r: (r.get("created_ms") or 0, r["legacy_key"]))
	duplicates = [
		{"sku": group[0]["sku"], "records": [r["legacy_key"] for r in group]}
		for _key, group in sorted(by_key.items())
		if len(group) > 1
	]
	return by_key, duplicates


def floors(rows: Iterable[dict]) -> dict[str, int]:
	"""The highest number Lark used per store code over every store and video row (order rows have no store)."""
	return core_sku.legacy_floor((r["store_code"], r["seq"]) for r in rows if r["work_type"] in STORE_ROLES)


def floors_from_names(names: Iterable[str], codes: Iterable[str]) -> dict[str, int]:
	"""Per code, the highest number in `VET Design` names that carry it as `-<CODE><n>` followed by `-`, `#` or the
	end. With hyphenated codes a name of another store can match (`-C12` in a name of `AB-C`): that only raises a
	floor and leaves numbers unused, never gives one twice."""
	names = list(names)
	found: dict[str, int] = {}
	for code in sorted({c for c in codes if c}):
		needle = f"-{code}"
		pattern = re.compile(rf"-{re.escape(code)}(\d+)(?=-|#|$)")
		for name in names:
			if needle in name:
				for match in pattern.finditer(name):
					found[code] = max(found.get(code, 0), int(match.group(1)))
	return found


def month_of(day: date | None) -> str | None:
	return day.strftime("%Y-%m") if day else None


def conflicts(
	rows: Iterable[dict],
	registry: set[tuple[str, int]],
	stores: dict[str, dict],
	months: dict[str, dict],
	last_lark_month: str | None,
) -> list[dict]:
	"""Rows the import may not write, one entry per reason (kind, legacy key, store code, number, month, points):
	`minted_pair`, the ERP already gave the (store code, number) (`registry`, by Lark code); `above_live_floor`, a
	store already live (`stores`, by Lark code) whose number is past its `floor_at_live`; `closed_month`, a done row in
	an ERP month that is closed (`months`: source erp, or after `last_lark_month`); `order_after_fence`, an
	order-return row done after `last_lark_month`, whose points belong to the ERP's own order-bound requests."""
	found = []
	for row in rows:
		code, seq = row.get("store_code") or "", row.get("seq") or 0
		month = month_of(row.get("done_day")) if row.get("status") == "done" else None
		kinds = []
		if code and seq and (code, seq) in registry:
			kinds.append("minted_pair")
		store = stores.get(code) if code else None
		if store and store.get("status") == "live" and seq > (store.get("floor_at_live") or 0):
			kinds.append("above_live_floor")
		erp = month and last_lark_month and month > last_lark_month
		held = months.get(month) if month else None
		if held and held.get("status") == "closed" and (held.get("source") == "erp" or erp):
			kinds.append("closed_month")
		if row.get("work_type") == "order" and erp:
			kinds.append("order_after_fence")
		found.extend(
			{
				"kind": kind,
				"legacy_key": row["legacy_key"],
				"store_code": code,
				"seq": seq,
				"month": month,
				"points": str(row.get("points") or 0),
			}
			for kind in kinds
		)
	return found


# ---------------------------------------------------------------- reconciliation


def points_by_code(rows: Iterable[dict]) -> dict[tuple[str, date], Decimal]:
	"""Points per (legacy designer code, day) of the done rows with a designer code, as a day of the ERP sums them."""
	items: dict[tuple[str, date], list[Decimal]] = {}
	for row in rows:
		if row.get("status") == "done" and row.get("done_day") and row.get("legacy_designer_code"):
			key = (row["legacy_designer_code"], row["done_day"])
			items.setdefault(key, []).append(Decimal(str(row.get("points") or 0)))
	return {key: design_points.day_points(values) for key, values in items.items()}


def by_month(points: dict[tuple[str, date], Decimal]) -> dict[tuple[str, str], Decimal]:
	out: dict[tuple[str, str], Decimal] = {}
	for (code, day), value in points.items():
		key = (code, month_of(day))
		out[key] = out.get(key, Decimal(0)) + value
	return out


def reconcile(lark: dict, ours: dict) -> dict:
	"""How two sets of numbers by the same keys agree: keys equal, keys different (both values), the sum of the
	absolute differences, and keys on one side only. Values are compared to 0.01; a zero matches a missing key (Lark's
	daily table holds a row for days without points)."""

	def cent(value) -> Decimal:
		return Decimal(str(value)).quantize(design_points.CENT, ROUND_HALF_UP)

	def name(key) -> str:
		return " ".join(str(part) for part in key) if isinstance(key, tuple) else str(key)

	out = {"equal": 0, "different": [], "abs_diff": Decimal(0), "only_lark": [], "only_ours": []}
	for key in sorted(set(lark) | set(ours), key=name):
		if not cent(lark.get(key, 0)) and not cent(ours.get(key, 0)):
			out["equal"] += 1
		elif key not in ours:
			out["only_lark"].append(name(key))
		elif key not in lark:
			out["only_ours"].append(name(key))
		elif cent(lark[key]) == cent(ours[key]):
			out["equal"] += 1
		else:
			out["different"].append(
				{"key": name(key), "lark": str(cent(lark[key])), "ours": str(cent(ours[key]))}
			)
			out["abs_diff"] += abs(cent(lark[key]) - cent(ours[key]))
	out["abs_diff"] = str(out["abs_diff"])
	return out
