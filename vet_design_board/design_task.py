"""Design tasks of the design board: a store's brief to a designer, each round of the designer's work, and the
seller's decision on it. The moves are those of `core.design_task_flow`.

- `write` is the one code in the app that UPDATEs a task (guard DES-01). It moves a task only while its status is one
  the person saw and every `where` column holds one of the given values, so the database, not a reload, decides who
  wins when two people act at once; a row taken over from Lark (`is_legacy`) moves only for a caller that says so. The
  same statement bumps `events_count` (and `rounds_count` for a submission); the event (and the round) is inserted at
  that index. The UPDATE holds the task row, so no other writer of the task comes between, and nothing reads the
  index of the child rows (a locking read there takes a gap lock that two tasks can deadlock on).
  `set_month_points_status` is the other UPDATE: the close and reopening of a month lock or open its points at once.
- A move never saves the task document. `create` and `revise` insert a whole new task under the write flag.
- `create` and `revise` run in `one_at_a_time`: the mint's locking read can take a gap lock that reaches another
  store's numbers, so a rare deadlock of two mints says to try again and InnoDB has rolled the whole write back.
- Every method checks a feature key, then the store of the task (`frappe.has_permission` runs the store register):
  a task of another store answers like one that does not exist.
- Approval sets the points (the category's points times the quantity) and the day they count on (the approval day,
  site time), and makes the `VET Design` of the SKU so that uploads and orders find it.
- A round is never changed once decided. Until then its designer may change it (`edit_submission`), which counts the
  edit on the round (`edits`); a decision names the edit the person saw, so a changed round is never decided unseen.
  The round keeps its links and images as they were just before its latest edit (`previous_links`, `previous_files`).
  The designer may also take the round back to keep working (`recall_submission`): it is closed as `recalled`, which is
  nobody's decision and never the card's cover, and the next submit is the next round.
"""

import io
import json
import mimetypes
import re
from datetime import datetime
from typing import NoReturn
from urllib.parse import urlsplit

import frappe
from frappe import _
from frappe.model.document import Document
from frappe.utils import cint, get_datetime, now_datetime
from frappe.utils.html_utils import sanitize_html
from PIL import Image
from vet_erp.contract import access, design
from vet_erp.contract.access import log_sensitive_action
from vet_erp.contract.ops import one_at_a_time

from vet_design_board import design_requester, design_sku, design_task_notice
from vet_design_board.core import design_points
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import (
	CATEGORY,
	CREATIVE_LEAD,
	EVENT,
	PRODUCT,
	ROUND,
	SKU,
	STORE,
	TASK,
	TASK_WRITE,
	writing,
)

MAX_FILES = 10
# The key a page sends with a request that makes a task (`_sent_before`): a UUID, or another word of this shape.
REQUEST_KEY = re.compile(r"[A-Za-z0-9-]{16,64}")
BAD_KEY = "Mã yêu cầu không hợp lệ, tải lại trang rồi gửi lại."
PDF = "application/pdf"
IMAGE_TYPES = access.UPLOAD_TYPES - {PDF}  # what a picture shows inline
# Lark's largest brief asked for 112 designs; the theme is a Data field.
MAX_QUANTITY, THEME_LENGTH = 1000, 140
PRIVATE_FILES = "/private/files/"
WORK_TYPES = ("design", "video")
# What a person may change in a brief nobody works on; files are added, never removed.
BRIEF_FIELDS = ("category", "quantity", "theme", "deadline", "request_text", "reference_links")
# What a person may note on a done task, legacy ones included.
ANNOTATIONS = ("has_sales", "amazon_listing", "creative_ratio", "video_review")
EVENT_OF = {
	"update": "updated",
	"assign": "assigned",
	"claim": "claimed",
	"unclaim": "unclaimed",
	"submit": "submitted",
	"pause": "paused",
	"resume": "resumed",
	"void": "voided",
	"withdraw": "withdrawn",
	"void_sku": "sku_voided",
	"priority": "prioritized",
	"recall_submission": "submission_recalled",
}
# How the note of a claim starts when the task had no designer (`assign` writes "designer: <old> → <new>").
NOBODY_BEFORE = "designer:  →"
# child DocType -> (table field of the task, the task's counter that numbers its rows)
CHILD = {ROUND: ("rounds", "rounds_count"), EVENT: ("events", "events_count")}

# Who may take an approval back: the person who may decide the task, or the one who manages the board.
WITHDRAW_FEATURES = ("design.task.decide", "design.task.manage")
MONTH_CLOSED = "Tháng {0} đã chốt điểm, cần mở lại tháng đó."
POINTS_LOCKED = "Điểm đã chốt, chỉ người quản lý điểm rút duyệt được."
OTHER_PRODUCT = "Loại thiết kế này dùng mã sản phẩm khác SKU; huỷ task rồi tạo task mới."
READ_ONLY = "Task nhập từ Lark chỉ để xem."
PAUSED_BY_ANOTHER = "Việc đang tạm ngưng. Nhờ người quản lý mở lại."
FIX_ONLY = "Task đã xong chỉ giao lại được khi đang chờ sửa file."
# A decision on a round its designer changed after the person read it (`edit_submission`).
EDITED = "Designer vừa sửa kết quả. Xem lại rồi duyệt."
# The `attached_to_field` of a result image taken out of a round waiting for a decision: the File stays attached (pins
# may point at it, an undo puts it back) but it is neither a brief image nor a result any more.
REMOVED_RESULT = "removed_result"
# `attached_to_field` of the File of a mockup, the field of the round that lists its URL.
MOCKUP = "mockup_files"
# What a mockup may be, by its bytes, and the media type its name must then give. A phone writes a JPEG that holds a
# second picture (a gain map): Pillow opens it as a JPEG and calls it MPO, a browser shows the first picture.
MOCKUP_FORMATS = ("PNG", "JPEG", "WEBP")
MOCKUP_TYPES = {"PNG": "image/png", "JPEG": "image/jpeg", "MPO": "image/jpeg", "WEBP": "image/webp"}
NOT_MOCKUP = "Mockup phải là ảnh PNG, JPG hoặc WEBP."
MOCKUP_TOO_LARGE = "Mockup quá lớn, hãy gửi ảnh nhỏ hơn."
RESULT_IS_MOCKUP = "Một file không vừa là kết quả vừa là mockup."
TOO_MANY_FILES = "Mỗi lần gửi tối đa {0} file, tính cả mockup."
# Besides the person who asked for a task, who may change how soon it is wanted.
PRIORITY_ROLES = frozenset({CREATIVE_LEAD, "VET Operations Lead", "System Manager"})


# ---------------------------------------------------------------- the one writer


def _tuple(value) -> tuple:
	"""Values for `IN %s`: a bare string bound there renders as `IN 'open'`."""
	items = value if isinstance(value, list | tuple | set | frozenset) else (value,)
	return tuple("" if item is None else item for item in items)


def write(
	name: str,
	from_statuses: tuple[str, ...],
	to_status: str,
	*,
	event: dict,
	where: dict | None = None,
	allow_legacy: bool = False,
	new_round: dict | None = None,
	**values,
) -> bool:
	"""Set `to_status` and `values` on task `name` only while its status is one of `from_statuses`, each `where` column
	holds one of its values, and it is not a legacy row unless `allow_legacy`; then add `event` (and `new_round`).
	True when it moved; on False nothing was written."""
	now, user = now_datetime(), frappe.session.user
	values = {"status": to_status, "modified": now, "modified_by": user, **values}
	params = {f"set_{field}": value for field, value in values.items()}
	sets = [f"`{field}` = %(set_{field})s" for field in values]
	sets.append("events_count = events_count + 1")
	if new_round is not None:
		sets.append("rounds_count = rounds_count + 1")
	clauses = ["name = %(task_name)s", "status IN %(from_statuses)s"]
	params.update(task_name=name, from_statuses=_tuple(from_statuses))
	for n, (field, allowed) in enumerate((where or {}).items()):
		clauses.append(f"IFNULL(`{field}`, '') IN %(where_{n})s")
		params[f"where_{n}"] = _tuple(allowed)
	if not allow_legacy:
		clauses.append("is_legacy = 0")
	# nosemgrep: frappe-sql-format-injection  # only field names from this app's code are formatted in
	frappe.db.sql(f"UPDATE `tabVET Design Task` SET {', '.join(sets)} WHERE {' AND '.join(clauses)}", params)
	if frappe.db._cursor.rowcount != 1:
		return False
	if new_round is not None:
		_add_row(name, ROUND, {"designer": user, "submitted_at": now, **new_round})
	_add_row(name, EVENT, {"by_user": user, "at": now, **event})
	return True


def set_month_points_status(first_day, last_day, status: str) -> int:
	"""Set `points_status` on every task whose points count on a day from `first_day` to `last_day`, in one statement
	and without an event: the close of a month (`design_points`) holds the rows it read until it commits. The number
	of tasks changed."""
	frappe.db.sql(
		"update `tabVET Design Task` set points_status = %s where done_day between %s and %s",
		(status, first_day, last_day),
	)
	return frappe.db._cursor.rowcount


def set_cover(name: str, source: str | None, key: str | None) -> None:
	"""Keep the cover of the card of task `name` (`task_cover`): the image it was made from and the object key of its
	preview. Not a move: no event, and the task's modified time stays."""
	frappe.db.set_value(TASK, name, {"cover_source": source, "cover_thumb": key}, update_modified=False)


def set_brief_picture(name: str, version: str | None) -> None:
	"""Keep the version of the reference picture the card of task `name` shows while it has no cover (`brief_image`), None
	when there is none. Not a move, as `set_cover`."""
	frappe.db.set_value(TASK, name, "brief_picture_version", version, update_modified=False)


def withhold_brief_pictures(names: list[str]) -> None:
	"""Keep that the tasks `names` had a File marked as the customer's photo (`brief_image`): their cards show no picture of the
	brief from now on, the mark taken away again or not. Not a move, as `set_cover`."""
	frappe.db.set_value(
		TASK,
		{"name": ["in", names]},
		{"brief_picture_withheld": 1, "brief_picture_version": None},
		update_modified=False,
	)


def _add_row(name: str, child: str, values: dict) -> None:
	"""Insert a round or an event of the task at the index its counter just reached."""
	field, counter = CHILD[child]
	idx = cint(frappe.db.get_value(TASK, name, counter))
	if child == ROUND:
		values = {**values, "round_no": idx}
	frappe.get_doc(
		{"doctype": child, "parent": name, "parenttype": TASK, "parentfield": field, "idx": idx, **values}
	).db_insert()


def _refuse_moved(name: str, action: str | None = None) -> NoReturn:
	"""Say why a move did not happen: the row is Lark's, or the task changed while the person looked at it."""
	now = frappe.db.get_value(TASK, name, ["is_legacy", "designer"], as_dict=True)
	if now.is_legacy:
		frappe.throw(_(READ_ONLY))
	if action == "claim" and now.designer and now.designer != frappe.session.user:
		frappe.throw(_("Task đã giao cho người khác."))
	frappe.throw(_("Task đã đổi trạng thái, tải lại để xem."))


def _move(
	doc: Document,
	action: str,
	seen: str,
	*,
	note: str | None = None,
	where: dict | None = None,
	new_round: dict | None = None,
	**values,
) -> str:
	"""Take `action` on a task the person saw in status `seen`; the status it ends in. The task must still be the one
	read (`events_count`), so a note of the old value and a value computed from it stay true."""
	if not isinstance(seen, str):
		_refuse_moved(doc.name, action)
	try:
		to = flow.move(action, seen, doc.paused_from)
	except flow.FlowError:
		_refuse_moved(doc.name, action)
	if to == flow.VOID:
		values["order_key"] = None  # a voided order task no longer holds the key of its placement
	moved = write(
		doc.name,
		(seen,),
		to,
		event={"event": EVENT_OF[action], "note": note},
		where={"events_count": (doc.events_count,), **(where or {})},
		new_round=new_round,
		**values,
	)
	if not moved:
		_refuse_moved(doc.name, action)
	design_task_notice.after_move(doc.name, action)
	return to


# ---------------------------------------------------------------- reading and checking what a person sends


def _task(name, feature: str) -> Document:
	"""The task, for a person with `feature` who may see its store (and asked for it, see `not_theirs`)."""
	access.require(feature)
	if not isinstance(name, str) or not frappe.db.exists(TASK, name):
		raise frappe.PermissionError
	doc = frappe.get_doc(TASK, name)
	if not frappe.has_permission(TASK, "read", doc=doc) or design_requester.not_theirs(feature, doc):
		raise frappe.PermissionError
	return doc


def _clean(text: str) -> str:
	"""HTML sanitized for a raw write, inside JSON too: `sanitize_html` skips JSON, the desk Report View renders it."""
	return sanitize_html(text, always_sanitize=True) if flow.has_tag(text := flow.defused(text)) else text


def _reason(action: str, reason) -> str:
	if reason is not None and not isinstance(reason, str):
		reason = None
	if problem := flow.reason_problem(action, reason):
		frappe.throw(_(problem))
	return _clean((reason or "").strip())


def _text(value) -> str | None:
	if value is not None and not isinstance(value, str):
		frappe.throw(_("Nội dung phải là chữ."))
	return _clean((value or "").strip()) or None


def _brief(values: dict) -> dict:
	"""The fields of a brief as a person typed them, checked and cleaned; only the keys given."""
	out = {}
	for field, value in values.items():
		if field == "quantity":
			out[field] = cint(value)
			if not 1 <= out[field] <= MAX_QUANTITY:
				frappe.throw(_("Số lượng phải từ 1 đến {0}.").format(MAX_QUANTITY))
		elif field == "deadline":
			try:
				out[field] = get_datetime(value) if value else None
				# A time with its own zone cannot be set against the site's clock (TypeError): it is no time the form sends.
				past = bool(out[field]) and out[field] < now_datetime()
			except (TypeError, ValueError):
				frappe.throw(_("Hạn không đúng dạng ngày giờ."))
			if past:
				frappe.throw(_("Hạn đã qua. Chọn một thời điểm sau bây giờ, hoặc để trống."))
		else:
			out[field] = _text(value)
			if field == "theme" and len(out[field] or "") > THEME_LENGTH:
				frappe.throw(_("Chủ đề dài quá {0} ký tự.").format(THEME_LENGTH))
			if field == "reference_links" and (problem := flow.links_problem(out[field])):
				frappe.throw(_(problem))
	return out


def _category(name) -> frappe._dict:
	category = (
		frappe.db.get_value(CATEGORY, name, ["name", "product", "points", "active"], as_dict=True)
		if isinstance(name, str) and name
		else None
	)
	if not category or not category.active:
		frappe.throw(_("Loại thiết kế này không còn dùng."))
	return category


def task_category(doc: Document, name) -> frappe._dict:
	"""The category `name` for task `doc`: an order task is scored by one of the order kind, any other by an active one."""
	if doc.work_type == "order":
		from vet_design_board import design_order

		return design_order.order_category(name)
	return _category(name)


def _product(work_type: str, category: frappe._dict, product) -> str:
	"""The product code the SKU starts with: the category's for design work, the chosen video product for video."""
	if work_type == "video":
		row = (
			frappe.db.get_value(PRODUCT, product, ["active", "for_video"], as_dict=True)
			if isinstance(product, str) and product
			else None
		)
		if not row or not row.active or not row.for_video:
			frappe.throw(_("Chọn một sản phẩm video đang dùng."))
		return product
	if not category.product:
		frappe.throw(_("Loại thiết kế này chưa có mã sản phẩm."))
	if not frappe.db.get_value(PRODUCT, category.product, "active"):
		frappe.throw(_("Sản phẩm {0} đã tắt.").format(category.product))
	return category.product


def workers() -> set[str]:
	"""The people who hold a role that works design tasks."""
	roles = sorted(access.roles_of("design.task.work"))
	return set(
		frappe.get_all("Has Role", filters={"parenttype": "User", "role": ["in", roles]}, pluck="parent")
	)


def _designer(user, store: str) -> str:
	"""A person who works design tasks and sees `store`, so the task given to them is one they can open. A partner
	names them by the key they read (`access.person_key`), never by an e-mail."""
	if access.is_partner(frappe.session.user):
		user = access.person_of(user, workers())
	if (
		not isinstance(user, str)
		or not frappe.db.get_value("User", user, "enabled")
		or not access.allows("design.task.work", user)
		or not frappe.has_permission(STORE, "read", store, user=user)
	):
		frappe.throw(_("Người này không nhận task thiết kế."))
	return user


def _own_files(
	value, types: frozenset[str] = access.UPLOAD_TYPES, kept: frozenset[str] = frozenset()
) -> list[tuple[str | None, str]]:
	"""The person's own private uploads that nothing holds yet, as (File name, URL); `value` lists File names, each
	of one of the media `types`. An entry of `kept`, the URLs of files the task already holds that the caller lets
	stay (`edit_submission`), stands for itself as (None, URL)."""
	if value in (None, "", []):
		return []
	if isinstance(value, str):
		try:
			value = json.loads(value)
		except ValueError:
			value = None
	if not isinstance(value, list) or not all(isinstance(name, str) for name in value):
		frappe.throw(_("Ảnh gửi kèm phải là danh sách file."))
	names = list(dict.fromkeys(value))
	if len(names) > MAX_FILES:
		frappe.throw(_("Mỗi lần gửi tối đa {0} ảnh.").format(MAX_FILES))
	found = []
	for name in names:
		if name in kept:
			found.append((None, name))
			continue
		file = frappe.db.get_value(
			"File",
			{
				"name": name,
				"owner": frappe.session.user,
				"is_private": 1,
				"is_folder": 0,
				"attached_to_name": ["is", "not set"],
			},
			["file_url", "file_name"],
			as_dict=True,
		)
		url = file.file_url if file else None
		if not url or not url.startswith(PRIVATE_FILES) or flow.has_tag(url):
			frappe.throw(_("Tải ảnh lên trước rồi mới gửi kèm, với tên file không có dấu <."))
		# A file is served with the type its path gives: an HTML or SVG file would open as a page. The types a partner
		# may upload (`partner_access`) are the board's for everyone.
		if any(mimetypes.guess_type(n or "")[0] not in types for n in (urlsplit(url).path, file.file_name)):
			frappe.throw(
				_("Chỉ gửi kèm được ảnh JPG, PNG, GIF, WEBP hoặc file PDF.")
				if PDF in types
				else _("Chỉ nhận ảnh JPG, PNG, GIF hoặc WEBP.")
			)
		found.append((name, url))
	return found


def _mockups(value, limit: int) -> list[tuple[str, str]]:
	"""The mockups a person sends with a round, at most `limit`, as `_own_files` gives them: each a PNG, JPEG or WebP by
	its bytes, which the name must agree with, of no more bytes and pixels than a preview is made from. Only the header of
	the image is decoded. The File checked is the one `_attach` then takes, by its name."""
	from vet_design_board import task_cover

	files = _own_files(value, types=IMAGE_TYPES)
	if len(files) > limit:
		frappe.throw(_("Mỗi lần gửi tối đa {0} mockup.").format(limit))
	for name, url in files:
		file = frappe.get_doc("File", name)
		# Before its content is read; what the storage then gives is measured too, as the size is only a field.
		if cint(file.file_size) > task_cover.MAX_BYTES:
			frappe.throw(_(MOCKUP_TOO_LARGE))
		try:
			content = file.get_content(encodings=[])
			if len(content) > task_cover.MAX_BYTES:
				frappe.throw(_(MOCKUP_TOO_LARGE))
			with Image.open(io.BytesIO(content), formats=MOCKUP_FORMATS) as image:
				kind, pixels = MOCKUP_TYPES.get(image.format), image.width * image.height
		except task_cover.UNREADABLE:
			kind, pixels = None, 0
		named = {mimetypes.guess_type(n or "")[0] for n in (urlsplit(url).path, file.file_name)}
		if named != {kind}:
			frappe.throw(_(NOT_MOCKUP))
		if pixels > task_cover.MAX_PIXELS:
			frappe.throw(_(MOCKUP_TOO_LARGE))
	return files


def with_mockups(files: list[tuple[str, str]], value, limit: int) -> list[tuple[str, str]]:
	"""`_mockups` for a round that hands in `files`: no File is both, nor two uploads of the same bytes, which share the
	URL the round keeps, and the two together are one round's files."""
	mockups = _mockups(value, limit)
	# File names and URLs together: a URL starts with a slash, so neither is ever taken for the other.
	if {part for file in files for part in file} & {part for file in mockups for part in file}:
		frappe.throw(_(RESULT_IS_MOCKUP))
	if len(files) + len(mockups) > MAX_FILES:
		frappe.throw(_(TOO_MANY_FILES).format(MAX_FILES))
	return mockups


def _lines(files: list[tuple[str, str]]) -> str | None:
	"""The URLs of `files` as a round keeps them, one per line."""
	return "\n".join(url for _name, url in files) or None


def _attach(task: str, files: list[tuple[str, str]], field: str | None = None) -> None:
	"""Attach each file while it is still as it was checked: the person's, attached to nothing, private and at the URL the
	round keeps. Of two requests sending the same upload, the second is refused. `field` says what the File is to the
	task (`MOCKUP`)."""
	for name, url in files:
		frappe.db.sql(
			"update `tabFile` set attached_to_doctype = %s, attached_to_name = %s, attached_to_field = %s "
			"where name = %s and owner = %s and ifnull(attached_to_name, '') = '' and is_private = 1 "
			"and binary file_url = %s",
			(TASK, task, field, name, frappe.session.user, url),
		)
		if frappe.db._cursor.rowcount != 1:
			frappe.throw(_("Tải ảnh lên trước rồi mới gửi kèm."))


def _sent_before(request_key) -> dict | None:
	"""The task a request with `request_key` already made, as `create` and `revise` answer; None for a new key. A key
	is the person's own (a UUID the page makes when it opens the form), so a resent request whose answer was lost gets
	the task it made instead of a second one and a second SKU; the unique `request_key` stops two at once."""
	if request_key in (None, ""):
		return None
	if not isinstance(request_key, str) or not REQUEST_KEY.fullmatch(request_key):
		frappe.throw(_(BAD_KEY))
	made = frappe.db.get_value(
		TASK, {"request_key": request_key}, ["name", "sku", "requested_by"], as_dict=True
	)
	if made and made.requested_by != frappe.session.user:
		frappe.throw(_(BAD_KEY))
	return {"task": made.name, "sku": made.sku} if made else None


def _insert(values: dict, event: str, note: str | None = None) -> Document:
	"""A new task in `todo`, with its first event."""
	now, user = now_datetime(), frappe.session.user
	doc = frappe.get_doc(
		{
			"doctype": TASK,
			"status": flow.TODO,
			"requested_by": user,
			"requested_at": now,
			"points_status": "open",
			"rounds_count": 0,
			"events_count": 1,
			**values,
			"events": [{"event": event, "by_user": user, "at": now, "note": note}],
		}
	)
	logged = len(frappe.local.message_log)
	try:
		with writing(TASK_WRITE):
			doc.insert(ignore_permissions=True)
	except (frappe.UniqueValidationError, frappe.DuplicateEntryError):
		# A locking read sees the row another connection committed, which the snapshot of this one does not.
		key = values.get("request_key")
		if not key or not frappe.db.sql(
			f"select name from `tab{TASK}` where request_key = %s for update", key
		):
			raise
		# The same request is being made on another connection, which committed first; the duplicate's own
		# message is dropped so the person reads one.
		del frappe.local.message_log[logged:]
		frappe.throw(_("Yêu cầu này vừa được gửi, tải lại bảng để xem task."))
	return doc


# ---------------------------------------------------------------- the moves


@frappe.whitelist(methods=["POST"])
def create(
	work_type: str,
	design_store: str,
	category: str,
	personalized: int = 0,
	quantity: int = 1,
	deadline: str | None = None,
	theme: str | None = None,
	request_text: str | None = None,
	reference_links: str | None = None,
	reference_files: list | str | None = None,
	designer: str | None = None,
	product: str | None = None,
	reuse_sku: str | None = None,
	replaces: str | None = None,
	priority: int = flow.NORMAL,
	request_key: str | None = None,
) -> dict:
	"""A new task of a live store with a SKU minted from the store's counter, or, with `reuse_sku` (a registry row of
	the same store), the design code of that SKU on another product. `replaces` names a voided task it takes over, once.
	`request_key` is the caller's key of this request (`_sent_before`): sent again, the request gets the task it made."""
	access.require("design.task.create")
	if work_type not in WORK_TYPES:
		frappe.throw(_("Loại việc không hợp lệ."))
	if (
		not isinstance(design_store, str)
		or not frappe.db.exists(STORE, design_store)
		or not design_requester.may_ask_in(design_store)
	):
		raise frappe.PermissionError
	if sent := _sent_before(request_key):
		return sent
	cat = _category(category)
	sku_product = _product(work_type, cat, product)
	brief = _brief(
		{
			"quantity": quantity,
			"deadline": deadline,
			"theme": theme,
			"request_text": request_text,
			"reference_links": reference_links,
		}
	)
	files = _own_files(reference_files)
	brief["priority"] = _priority(priority)
	designer = _designer(designer, design_store) if designer else None
	personalized = cint(personalized)
	if replaces:
		old = _task(replaces, "design.task.create")
		if old.status != flow.VOID or old.design_store != design_store:
			frappe.throw(_("Chỉ thay được task đã huỷ của cùng store."))
	if reuse_sku:
		source = (
			frappe.db.get_value(SKU, reuse_sku, ["design_store", "work_type"], as_dict=True)
			if isinstance(reuse_sku, str)
			else None
		)
		if (
			not source
			or (source.design_store, source.work_type) != (design_store, work_type)
			or not frappe.has_permission(SKU, "read", reuse_sku)
		):
			frappe.throw(_("Chỉ dùng lại được SKU cùng store và cùng loại việc."))
	with one_at_a_time():
		if replaces:
			# The store's counter first, as a plain create (`design_sku.mint`) takes it before it inserts its task, so
			# the two never wait on each other in turn. The lock on the old row lets one replacement at a time
			# through; the locking read, through the index of `replaces`, sees what the other one committed, which a
			# plain read after the reads above would not.
			frappe.db.sql(
				"select name from `tabVET Design Counter` where name = %s for update", (design_store,)
			)
			frappe.db.sql("select name from `tabVET Design Task` where name = %s for update", (replaces,))
			if frappe.db.sql(
				"select name from `tabVET Design Task` where replaces = %s limit 1 for update", (replaces,)
			):
				frappe.throw(_("Task đã huỷ này đã có task thay."))
		if reuse_sku:
			row = design_sku.sibling(reuse_sku, sku_product, personalized)
		else:
			row = design_sku.mint(design_store, sku_product, personalized, work_type)
		doc = _insert(
			{
				"work_type": work_type,
				"design_store": design_store,
				"sku_ref": row.name,
				"sku": row.sku,
				"category": cat.name,
				"product": sku_product,
				"personalized": personalized,
				"designer": designer,
				"replaces": replaces or None,
				"request_key": request_key or None,
				**brief,
			},
			"created",
		)
		frappe.db.set_value(SKU, row.name, "first_task", doc.name, update_modified=False)
	_attach(doc.name, files)
	if files:
		from vet_design_board import brief_image

		brief_image.queue(doc.name)
	design_task_notice.after_move(doc.name, "create")
	return {"task": doc.name, "sku": row.sku}


def _priority(value) -> int:
	if value not in flow.PRIORITIES:
		frappe.throw(_("Mức ưu tiên không hợp lệ."))
	return value


def may_set_priority(doc: Document, user: str | None = None) -> bool:
	"""The person who asked for the task, a Creative Lead and the admins; a designer or a seller who did not ask only read it."""
	user = user or frappe.session.user
	return doc.requested_by == user or bool(PRIORITY_ROLES & set(frappe.get_roles(user)))


def _new_priority(doc: Document, value) -> int | None:
	"""The priority a person gives the task, or None when it has it already. Refused to who may not set one, and in a
	status whose priority does not change, on every way there is to change it."""
	new = _priority(value)
	if new == cint(doc.priority):
		return None
	if not may_set_priority(doc):
		raise frappe.PermissionError
	if not flow.may_move("priority", doc.status):
		_refuse_moved(doc.name)
	return new


def _same(old, new) -> bool:
	if isinstance(new, datetime):
		return bool(old) and get_datetime(old) == new
	return (old or None) == (new or None)


@frappe.whitelist(methods=["POST"])
def update(task: str, seen_status: str, changes: dict | str) -> str:
	"""Change the brief of a task nobody works on (`todo`, `paused`): only the fields in `changes`, a dict of
	`BRIEF_FIELDS` and `reference_files` (more files to add)."""
	doc = _task(task, "design.task.manage")
	if isinstance(changes, str):
		try:
			changes = json.loads(changes)
		except ValueError:
			changes = None
	if not isinstance(changes, dict) or not changes or set(changes) - {*BRIEF_FIELDS, "reference_files"}:
		frappe.throw(_("Chỉ đổi được loại, số lượng, chủ đề, hạn, yêu cầu, link và ảnh tham khảo."))
	files = _own_files(changes.get("reference_files"))
	values = _brief({f: v for f, v in changes.items() if f not in ("category", "reference_files")})
	if "category" in changes:
		cat = task_category(doc, changes["category"])
		if doc.work_type == "design" and cat.product != doc.product:
			frappe.throw(_(OTHER_PRODUCT))
		values["category"] = cat.name
	changed = {f: v for f, v in values.items() if not _same(doc.get(f), v)}
	if not changed and not files:
		return doc.status
	# Keys and numbers only: the text of the brief stays out of the history.
	notes = [f"{f}: {doc.get(f)} → {v}" if f in ("category", "quantity") else f for f, v in changed.items()]
	if files:
		notes.append(f"reference_files +{len(files)}")
	to = _move(doc, "update", seen_status, note=", ".join(notes), **changed)
	_attach(doc.name, files)
	if files:
		from vet_design_board import brief_image

		brief_image.queue(doc.name)
	return to


@frappe.whitelist(methods=["POST"])
def set_priority(task: str, priority: int) -> str:
	"""Change how soon a task is wanted. Only the person who asked for it, a Creative Lead and the admins may; the move
	is refused for a task that is done, voided or taken over from Lark."""
	doc = _task(task, "design.board.read")
	_priority(priority)
	if not may_set_priority(doc):
		raise frappe.PermissionError
	new = _new_priority(doc, priority)
	if new is None:
		return doc.status
	return _move(doc, "priority", doc.status, note=f"priority: {cint(doc.priority)} → {new}", priority=new)


@frappe.whitelist(methods=["POST"])
def assign(
	task: str,
	designer: str,
	seen_status: str,
	seen_round: int | None = None,
	priority: int | None = None,
	note: str | None = None,
) -> str:
	"""Give the task to a designer. A done task is given on only while a fix is asked of an order task, and only by a
	Creative Lead (`design_requester.is_creative_lead`): the new designer answers the fix, the deadline and the
	points stay (they belong to the designer who first handed it in, `core.design_points.points_owner`).

	`seen_round` is the count of rounds the person saw: a task handed in since is not given on, even when its status and
	its designer are the same again. `priority` and `note` (a comment for the designer) go with the move or not at all;
	a task its designer already holds takes neither, and a done one no other priority."""
	from vet_design_board import design_comment

	doc = _task(task, "design.task.manage")
	pending_fix = doc.status == flow.DONE
	if pending_fix and not (doc.work_type == "order" and cint(doc.fix_requested)):
		frappe.throw(_(FIX_ONLY))
	if pending_fix and not design_requester.is_creative_lead():
		raise frappe.PermissionError
	if seen_round is not None and (type(seen_round) is not int or seen_round != cint(doc.rounds_count)):
		_refuse_moved(doc.name)
	designer = _designer(designer, doc.design_store)
	if designer == doc.designer:
		return doc.status
	notes, values, where = [f"designer: {doc.designer or ''} → {designer}"], {}, {}
	if priority is not None and (new := _new_priority(doc, priority)) is not None:
		notes.append(f"priority: {cint(doc.priority)} → {new}")
		values["priority"] = new
	comment = design_comment.checked(note)
	# The database checks the round and the fix again at the write, as `design_order.cancel_fix` does.
	if seen_round is not None:
		where["rounds_count"] = (seen_round,)
	if pending_fix:
		where["fix_requested"] = (1,)
		values["first_designer"] = doc.first_designer or doc.designer
	to = _move(
		doc,
		"assign",
		seen_status,
		note=", ".join(notes),
		where=where,
		designer=designer,
		**values,
	)
	if pending_fix and doc.designer:
		design_task_notice.fix_given_away(doc.name, doc.designer)
	if comment:
		design_comment.post(doc.name, comment)
	return to


@frappe.whitelist(methods=["POST"])
def claim(task: str, seen_status: str, category: str | None = None) -> str:
	"""The designer takes the task they were given, or an order or video task nobody was given (`flow.claim_problem`).
	An order task is scored by the category its designer picks as they claim it (`design_order.order_category`)."""
	doc = _task(task, "design.task.work")
	user = frappe.session.user
	# A row taken over from Lark is refused by the move itself, as read-only.
	if not doc.is_legacy and (problem := flow.claim_problem(doc.work_type, doc.designer, user)):
		frappe.throw(_(problem))
	# The note, in the style of `assign`, is how `unclaim` knows the task had no designer before the claim.
	notes = [] if doc.designer else [f"{NOBODY_BEFORE} {user}"]
	values = {}
	if doc.work_type == "order" and not doc.is_legacy:
		from vet_design_board import design_order

		# None while there is no order category to pick: the task is scored 0 until one is chosen. One the Creative Lead
		# chose is kept.
		if not design_order.keeps_category(doc, category) and (cat := design_order.category_needed(category)):
			values["category"] = cat.name
			if changed := design_order.category_note(doc.category, cat):
				notes.append(changed)
	return _move(
		doc,
		"claim",
		seen_status,
		note=", ".join(notes) or None,
		# Only an order or video task is taken from nobody; the database checks the designer again at the write.
		where={"designer": ("", user) if doc.work_type in flow.OPEN_QUEUE else (user,)},
		designer=user,
		started_at=now_datetime(),
		**values,
	)


def _was_unassigned(doc: Document, user: str) -> bool:
	"""Whether the task came to `user` by their own claim while it had no designer, with no assignment since: a lead who
	gave it (back) to them after the claim decided who holds it. A task claimed before `claim` wrote its note keeps its
	designer: a lead may have given it to them."""
	last = next((event for event in reversed(doc.events) if event.event in ("claimed", "assigned")), None)
	return (
		bool(last)
		and last.event == "claimed"
		and last.by_user == user
		and (last.note or "").startswith(NOBODY_BEFORE)
	)


@frappe.whitelist(methods=["POST"])
def unclaim(task: str, seen_status: str) -> str:
	"""The designer who holds a task in progress gives it back, until the first round is handed in."""
	doc = _task(task, "design.task.work")
	user = frappe.session.user
	if doc.designer != user:
		frappe.throw(_("Chỉ designer đang giữ task mới trả lại được."), frappe.PermissionError)
	if cint(doc.rounds_count):
		frappe.throw(_("Đã gửi kết quả, không trả lại việc được."))
	return _move(
		doc,
		"unclaim",
		seen_status,
		where={"designer": (user,)},
		designer=None if _was_unassigned(doc, user) else user,
		started_at=None,
	)


@frappe.whitelist(methods=["POST"])
def submit(
	task: str,
	seen_status: str,
	result_links: str | None = None,
	result_files: list | str | None = None,
	note: str | None = None,
	fixed_pins: list | str | None = None,
	category: str | None = None,
	mockups: list | str | None = None,
) -> str:
	"""The designer of the task hands in a round: links, private images, or both, a note that becomes the first
	comment of the round, and the pins of the earlier round they fixed (`design_pins.mark_fixed`). `category` is for an
	order task only (`design_order.submit_order`). `mockups` are images of the work on the product, beside the result and
	never in its place: only a hand-in carries them, so a later one says anew whether the task has any (`has_mockup`)."""
	from vet_design_board import design_comment, design_pins

	doc = _task(task, "design.task.work")
	user = frappe.session.user
	if doc.designer != user:
		frappe.throw(_("Chỉ designer của task mới gửi kết quả được."), frappe.PermissionError)
	links, files = _text(result_links), _own_files(result_files)
	if doc.work_type == "order" and not doc.is_legacy:
		from vet_design_board import design_order

		return design_order.submit_order(doc, seen_status, links, files, note, category, mockups)
	if not links and not files:
		frappe.throw(_("Cần ít nhất một link hoặc ảnh kết quả."))
	shown = with_mockups(files, mockups, MAX_FILES - 1)
	note = design_comment.note_of(note)
	# Before the move, so a refused list writes nothing; a refused move rolls the marks back with the request.
	design_pins.mark_fixed(doc.name, cint(doc.rounds_count), fixed_pins)
	to = _move(
		doc,
		"submit",
		seen_status,
		where={"designer": (user,)},
		new_round={"result_links": links, "result_files": _lines(files), MOCKUP: _lines(shown)},
		has_mockup=int(bool(shown)),
		last_submitted_at=now_datetime(),
		first_designer=doc.first_designer or user,
	)
	_attach(doc.name, files)
	_attach(doc.name, shown, MOCKUP)
	if note:
		design_comment.write(doc.name, note)
	from vet_design_board import file_check, task_cover

	if files:
		task_cover.queue(doc.name, tell=True)  # the UPDATE of `_attach` runs no File event
		file_check.queue(doc.name)
	task_cover.queue_thumbs(doc.name, [url for _name, url in (*files, *shown)])
	return to


def _edit_note(old_links: str | None, links: str | None, old: list[str], new: list[str]) -> str:
	"""What an edit changed, in counts: "Thêm 1 ảnh · Gỡ 1 ảnh · Đổi link"; a replaced image is one of each."""
	added, gone = sum(url not in old for url in new), sum(url not in new for url in old)
	parts = [f"Thêm {added} ảnh" if added else "", f"Gỡ {gone} ảnh" if gone else ""]
	if (old_links or None) != (links or None):
		parts.append("Đổi link")
	if not added and not gone and old != new:
		parts.append("Đổi thứ tự ảnh")
	return " · ".join(part for part in parts if part)


@frappe.whitelist(methods=["POST"])
def edit_submission(
	task: str,
	seen_round: int,
	seen_edits: int,
	result_links: str | None = None,
	result_files: list | str | None = None,
	note: str | None = None,
) -> dict:
	"""The designer changes the round waiting for a decision, before anyone decided it: its links, and its images as
	the whole new list (`result_files`), each a URL the round holds, a URL of an image an earlier edit of the task took
	out (an undo puts it back), or the File name of a fresh upload. Bound to the round and the edit the designer saw
	(`seen_round`, `seen_edits`); a decision binds to the edit too (`_decide`), so the seller never decides a round
	that changed after their read. A removed image keeps its File, attached to the task (`REMOVED_RESULT`). Answers the
	status and the round's edit count: unchanged when the edit changed nothing and wrote nothing."""
	from vet_design_board import design_comment, file_check, task_cover

	doc = _task(task, "design.task.work")
	user = frappe.session.user
	if doc.designer != user:
		frappe.throw(_("Chỉ designer của task mới sửa kết quả được."), frappe.PermissionError)
	_refuse_for_order(doc)
	seen_round, seen_edits = cint(seen_round), cint(seen_edits)
	row = next((r for r in doc.rounds if r.round_no == seen_round), None)
	# Read first, so a stale request writes nothing; the UPDATE below holds the round to the same edit.
	if (
		doc.status != flow.SUBMITTED
		or seen_round != cint(doc.rounds_count)
		or not row
		or row.decision
		or cint(row.edits) != seen_edits
	):
		_refuse_moved(doc.name)
	old = [url for url in (row.result_files or "").split("\n") if url]
	taken_out = frappe.get_all(
		"File",
		filters={
			"attached_to_doctype": TASK,
			"attached_to_name": doc.name,
			"attached_to_field": REMOVED_RESULT,
			"owner": user,
		},
		pluck="file_url",
	)
	links = _text(result_links)
	files = _own_files(result_files, kept=frozenset(old) | frozenset(taken_out))
	urls = list(dict.fromkeys(url for _name, url in files))
	if not links and not urls:
		frappe.throw(_("Cần ít nhất một link hoặc ảnh kết quả."))
	# An edit never touches the mockups of the round, but they count among its files and none becomes a result, also not
	# through another upload of the same bytes or an image put back.
	mockups = (row.mockup_files or "").splitlines()
	if set(urls) & set(mockups):
		frappe.throw(_(RESULT_IS_MOCKUP))
	if len(urls) + len(mockups) > MAX_FILES:
		frappe.throw(_(TOO_MANY_FILES).format(MAX_FILES))
	changes = _edit_note(row.result_links, links, old, urls)
	if not changes:
		return {"status": doc.status, "edits": seen_edits}
	note = design_comment.note_of(note)
	now = now_datetime()
	moved = write(
		doc.name,
		(flow.SUBMITTED,),
		flow.SUBMITTED,
		event={"event": "submission_edited", "note": f"Lần {seen_round}: {changes}"},
		where={"rounds_count": (seen_round,), "designer": (user,)},
	)
	if not moved:
		_refuse_moved(doc.name)
	frappe.db.sql(
		# The previous lists first: MariaDB assigns left to right, each later assignment reading the new values.
		"update `tabVET Design Task Round` set previous_links = result_links, previous_files = result_files, "
		"result_links = %s, result_files = %s, edits = ifnull(edits, 0) + 1, edited_at = %s, file_check = null "
		"where name = %s and ifnull(decision, '') = '' and ifnull(edits, 0) = %s",
		(links, "\n".join(urls) or None, now, row.name, seen_edits),
	)
	if frappe.db._cursor.rowcount != 1:
		_refuse_moved(doc.name)
	_mark_removed(
		doc.name, user, [url for url in old if url not in urls], [url for url in urls if url in taken_out]
	)
	_attach(doc.name, [(name, url) for name, url in files if name])
	if note:
		design_comment.write(doc.name, note)
	task_cover.queue(doc.name, tell=True)
	task_cover.queue_thumbs(doc.name, [url for url in urls if url not in old])
	file_check.queue(doc.name)
	design_task_notice.after_move(doc.name, "edit_submission")
	return {"status": flow.SUBMITTED, "edits": seen_edits + 1}


@frappe.whitelist(methods=["POST"])
def recall_submission(task: str, seen_round: int, seen_edits: int) -> str:
	"""The designer takes the round waiting for a decision back to keep working on it: the round is closed as
	`recalled` (decided by the designer, now), the task is `in_progress` again and the person who asked is told. Bound
	to the round and the edit the designer saw, like `edit_submission`; points do not change. A recalled round is no
	longer where the card's cover comes from (`task_cover`); the next submit is the next round."""
	from vet_design_board import task_cover

	doc = _task(task, "design.task.work")
	user = frappe.session.user
	if doc.designer != user:
		frappe.throw(_("Chỉ designer của task mới rút kết quả được."), frappe.PermissionError)
	_refuse_for_order(doc)
	seen_round, seen_edits = cint(seen_round), cint(seen_edits)
	row = next((r for r in doc.rounds if r.round_no == seen_round), None)
	if (
		doc.status != flow.SUBMITTED
		or seen_round != cint(doc.rounds_count)
		or not row
		or row.decision
		or cint(row.edits) != seen_edits
	):
		_refuse_moved(doc.name)
	to = _move(
		doc,
		"recall_submission",
		flow.SUBMITTED,
		note=f"Lần {seen_round}",
		where={"rounds_count": (seen_round,), "designer": (user,)},
	)
	# The task row moved under its event count, so no decision or edit of this round got in between.
	_decide(doc.name, seen_round, "recalled", edits=seen_edits)
	task_cover.queue(doc.name, tell=True)
	return to


def _mark_removed(task: str, owner: str, removed: list[str], back: list[str]) -> None:
	"""Mark the Files of the images an edit took out of the round (`REMOVED_RESULT`), and unmark the ones it put back:
	the designer's own, as a brief image of the same content shares the file's URL."""
	for field, was, urls in ((REMOVED_RESULT, "", removed), (None, REMOVED_RESULT, back)):
		if urls:
			frappe.db.sql(
				"update `tabFile` set attached_to_field = %s where attached_to_doctype = %s and attached_to_name = %s "
				"and ifnull(attached_to_field, '') = %s and owner = %s and file_url in %s",
				(field, TASK, task, was, owner, _tuple(urls)),
			)


def _refuse_for_order(doc: Document) -> None:
	"""A move an order task does not have: nobody decides it, and it has no SKU of its own (`design_order`)."""
	if doc.work_type == "order" and not doc.is_legacy:
		from vet_design_board import design_order

		frappe.throw(_(design_order.NOT_FOR_ORDER))


def _decision_check(doc: Document, seen_round, seen_edits) -> tuple[int, int]:
	"""The round the person decides on, and the edit of it they saw; refused when they handed it in themselves, when
	they cannot see it yet, or when its designer changed it since their read (`edit_submission`). A round is inserted
	with the count that names it, so once seen its designer is fixed; the UPDATE that decides holds the task to that
	count and the round to that edit: a round handed in or changed after the person's read is never decided unseen."""
	seen_round, seen_edits = cint(seen_round), cint(seen_edits)
	row = frappe.db.get_value(
		ROUND,
		{"parent": doc.name, "parenttype": TASK, "round_no": seen_round},
		["designer", "edits"],
		as_dict=True,
	)
	if not row or not row.designer:
		_refuse_moved(doc.name)
	if row.designer == frappe.session.user:
		frappe.throw(_("Không tự duyệt kết quả mình gửi."))
	if cint(row.edits) != seen_edits:
		frappe.throw(_(EDITED))
	return seen_round, seen_edits


def _decide(
	name: str,
	round_no: int,
	decision: str,
	reason: str | None = None,
	*,
	was: str = "",
	edits: int | None = None,
) -> None:
	"""Write the decision on the round that holds decision `was` (none yet by default), and `edits` when given (the
	edit the person saw), by its primary key: an UPDATE through the `parent` index would also lock the gap before the
	next task's rounds."""
	row = frappe.db.get_value(ROUND, {"parent": name, "parenttype": TASK, "round_no": round_no})
	edited = "" if edits is None else " and ifnull(edits, 0) = %(edits)s"
	# nosemgrep: frappe-sql-format-injection  # only a clause of this code is formatted in
	frappe.db.sql(
		"update `tabVET Design Task Round` set decision = %(decision)s, decided_by = %(user)s, decided_at = %(at)s, "
		f"return_reason = %(reason)s where name = %(row)s and ifnull(decision, '') = %(was)s{edited}",
		{
			"decision": decision,
			"user": frappe.session.user,
			"at": now_datetime(),
			"reason": reason,
			"row": row,
			"was": was,
			"edits": edits,
		},
	)
	if frappe.db._cursor.rowcount != 1:
		# The latest edit, not the snapshot of this transaction: an edit that won the race says so.
		if edits is not None and cint(frappe.db.get_value(ROUND, row, "edits", for_update=True)) != edits:
			frappe.throw(_(EDITED))
		_refuse_moved(name)


@frappe.whitelist(methods=["POST"])
def approve(task: str, seen_round: int, seen_edits: int = 0) -> str:
	"""The seller takes the round the person saw, as they saw it (`seen_edits`): the task is done and its points count
	on today, unless Lark paid them (`points_paid_elsewhere`, set when an approval of a Lark-paid month was withdrawn)."""
	doc = _task(task, "design.task.decide")
	_refuse_for_order(doc)
	seen_round, seen_edits = _decision_check(doc, seen_round, seen_edits)
	category_points = frappe.db.get_value(CATEGORY, doc.category, "points") if doc.category else 0
	# A Float field: its text is the number the person typed, so no float arithmetic reaches the points.
	points = (
		0
		if cint(doc.points_paid_elsewhere)
		else design_points.task_points(str(category_points or 0), cint(doc.quantity))
	)
	now = now_datetime()
	moved = write(
		doc.name,
		(flow.SUBMITTED,),
		flow.DONE,
		event={"event": "approved", "note": f"Lần {seen_round}"},
		# The category the points were read from: a change of it since makes the approval refuse.
		where={"rounds_count": (seen_round,), "category": (doc.category,)},
		done_at=now,
		done_day=now.date(),
		points=float(points),
	)
	if not moved:
		_refuse_moved(doc.name)
	_decide(doc.name, seen_round, "approved", edits=seen_edits)
	if doc.work_type == "design":
		# The print design of the SKU, which uploads and orders look up; a video has none.
		design.ensure_design(doc.sku)
	design_task_notice.after_move(doc.name, "approve")
	return flow.DONE


@frappe.whitelist(methods=["POST"])
def return_(task: str, seen_round: int, reason: str, seen_edits: int = 0) -> str:
	"""The seller sends the round back to the designer with a reason, as they saw it (`seen_edits`)."""
	doc = _task(task, "design.task.decide")
	_refuse_for_order(doc)
	reason = _reason("return", reason)
	seen_round, seen_edits = _decision_check(doc, seen_round, seen_edits)
	moved = write(
		doc.name,
		(flow.SUBMITTED,),
		flow.RETURNED,
		event={"event": "returned", "note": f"Lần {seen_round}"},
		where={"rounds_count": (seen_round,)},
	)
	if not moved:
		_refuse_moved(doc.name)
	_decide(doc.name, seen_round, "returned", reason, edits=seen_edits)
	design_task_notice.after_move(doc.name, "return")
	return flow.RETURNED


def withdraw_feature(doc: Document, user: str | None = None) -> str | None:
	"""The right by which the person may take back an approval of the task, None when they hold none for it."""
	return next(
		(
			feature
			for feature in WITHDRAW_FEATURES
			if access.allows(feature, user) and not design_requester.not_theirs(feature, doc, user)
		),
		None,
	)


@frappe.whitelist(methods=["POST"])
def withdraw_approval(task: str, seen_round: int, reason: str) -> str:
	"""Take back the approval of a design or video task whose approved round was the wrong one: the task goes back to
	its designer, its points are gone until it is approved again, and the round stays in the history as withdrawn."""
	from vet_design_board import design_points, task_cover

	try:
		doc = _task(task, WITHDRAW_FEATURES[0])
	except frappe.PermissionError:
		doc = _task(task, WITHDRAW_FEATURES[1])
	_refuse_for_order(doc)  # the file an order task took into its order is not taken back by this move
	reason = _reason("withdraw_approval", reason)
	if doc.is_legacy:
		frappe.throw(_(READ_ONLY))
	if doc.work_type not in WORK_TYPES:
		frappe.throw(_("Chỉ rút duyệt được task thiết kế hoặc video."))
	seen_round = cint(seen_round)
	if doc.status != flow.DONE or not doc.done_day or cint(doc.rounds_count) != seen_round:
		_refuse_moved(doc.name)
	if frappe.db.get_value(SKU, doc.sku_ref, "status") != "active":
		frappe.throw(_("SKU của task này đã huỷ."))
	month = design_points.month_of(doc.done_day)
	# A month Lark paid (or any month while no Lark month is set) has no ERP points to protect: it goes through, and the
	# task never earns ERP points again (`approve`), whatever the fence becomes. An ERP month takes its row first, as
	# every write of a month does, and is refused once closed.
	lark_paid = bool(design_points.fence(month))
	if not lark_paid and design_points.lock_month(month).status == "closed":
		frappe.throw(_(MONTH_CLOSED).format(month))
	if doc.points_status == "locked" and not access.allows("design.points.manage"):
		frappe.throw(_(POINTS_LOCKED))
	moved = write(
		doc.name,
		(flow.DONE,),
		flow.RETURNED,
		event={"event": "approval_withdrawn", "note": f"Lần {seen_round}"},
		where={"rounds_count": (seen_round,), "events_count": (doc.events_count,)},
		done_at=None,
		done_day=None,
		points=0,
		points_status="open",
		points_paid_elsewhere=1 if lark_paid else doc.points_paid_elsewhere,
	)
	if not moved:
		_refuse_moved(doc.name)
	_decide(doc.name, seen_round, "withdrawn", reason, was="approved")
	log_sensitive_action("design_approval_withdrawn", f"{TASK}/{doc.name}", reason)
	task_cover.queue(doc.name, tell=True)  # the withdrawn round is no longer where the cover comes from
	design_task_notice.after_move(doc.name, "withdraw_approval")
	return flow.RETURNED


def _pause_right(doc: Document, user: str | None = None) -> str | None:
	"""As whom the person may pause this very task and take it up again: "manager" (they run it, `not_theirs`), "holder"
	(its designer, for no other move than these two), or None. One who runs other tasks and not this one is asked
	about as its designer only."""
	user = user or frappe.session.user
	manage = "design.task.manage"
	if access.allows(manage, user) and not design_requester.not_theirs(manage, doc, user):
		return "manager"
	if not doc.is_legacy and doc.designer == user and access.allows("design.task.work", user):
		return "holder"
	return None


def paused_by(doc: Document) -> str | None:
	"""Who paused the task last."""
	events = [event for event in doc.events if event.event == EVENT_OF["pause"]]
	return max(events, key=lambda event: event.idx).by_user if events else None


def _to_pause(name) -> tuple[Document, str]:
	"""The task and the right on it (`_pause_right`); without one it answers like a task that does not exist."""
	if not isinstance(name, str) or not frappe.db.exists(TASK, name):
		raise frappe.PermissionError
	doc = frappe.get_doc(TASK, name)
	right = _pause_right(doc) if frappe.has_permission(TASK, "read", doc=doc) else None
	if not right:
		raise frappe.PermissionError
	return doc, right


@frappe.whitelist(methods=["POST"])
def pause(task: str, seen_status: str, reason: str) -> str:
	"""Put the task aside, with a reason that stays in its history: whoever manages it, or the designer who holds it."""
	doc, _right = _to_pause(task)
	reason = _reason("pause", reason)
	return _move(doc, "pause", seen_status, note=reason, paused_from=seen_status)


@frappe.whitelist(methods=["POST"])
def resume(task: str) -> str:
	"""Back to the status the task was paused from. Its designer takes up only what they paused themselves."""
	doc, right = _to_pause(task)
	if right == "holder" and doc.status == flow.PAUSED and paused_by(doc) != frappe.session.user:
		frappe.throw(_(PAUSED_BY_ANOTHER))
	return _move(doc, "resume", flow.PAUSED, where={"paused_from": (doc.paused_from,)}, paused_from=None)


@frappe.whitelist(methods=["POST"])
def void(task: str, seen_status: str, reason: str) -> str:
	"""Cancel a task before approval ("Huỷ task"): its number is never given again, and the SKU given for it is void."""
	from vet_design_board import design_order

	doc = design_order.manage_doc(task)
	reason = _reason("void", reason)
	to = _move(doc, "void", seen_status, void_reason=reason)
	_finish_void(doc, reason)
	return to


@frappe.whitelist(methods=["POST"])
def cancel_fix(task: str, seen_status: str) -> str:
	"""Take back the fix asked of an order task ("Huỷ yêu cầu sửa"): it stays done with its file and its points."""
	from vet_design_board import design_order

	return design_order.cancel_fix(design_order.manage_doc(task), seen_status)


def _finish_void(doc: Document, reason: str) -> None:
	"""After a task is voided: void the SKU it first held and log the reason."""
	registry = (
		frappe.db.get_value(SKU, doc.sku_ref, ["first_task", "status"], as_dict=True) if doc.sku_ref else None
	)
	if registry and registry.first_task == doc.name and registry.status == "active":
		design_sku.void(doc.sku_ref, reason)
	log_sensitive_action("design_task_voided", f"{TASK}/{doc.name}", reason)


@frappe.whitelist(methods=["POST"])
def void_sku(task: str, reason: str) -> str:
	"""Cancel the SKU of a done task ("Huỷ SKU"): the task stays done with its points."""
	doc = _task(task, "design.points.manage")
	_refuse_for_order(doc)
	reason = _reason("void_sku", reason)
	to = _move(doc, "void_sku", flow.DONE)
	design_sku.void(doc.sku_ref, reason)
	return to


@frappe.whitelist(methods=["POST"])
def revise(
	task: str,
	request_text: str,
	category: str | None = None,
	deadline: str | None = None,
	designer: str | None = None,
	request_key: str | None = None,
) -> dict:
	"""A revision of a done task: a new task with the same SKU and its own points. `request_key` as for `create`."""
	parent = _task(task, "design.task.create")
	_refuse_for_order(parent)
	if parent.is_legacy:
		frappe.throw(_(READ_ONLY))
	if parent.status != flow.DONE:
		frappe.throw(_("Chỉ sửa lại được task đã duyệt."))
	if frappe.db.get_value(SKU, parent.sku_ref, "status") != "active":
		frappe.throw(_("SKU của task này đã huỷ."))
	# A closed store takes no new task; a revision mints nothing, so it does not meet the check of the mint.
	design_sku._live_store(parent.design_store)
	if sent := _sent_before(request_key):
		return sent
	cat = _category(category or parent.category)
	if parent.work_type == "design" and cat.product != parent.product:
		frappe.throw(_(OTHER_PRODUCT))
	brief = _brief({"request_text": request_text, "deadline": deadline})
	if not brief["request_text"]:
		frappe.throw(_("Cần ghi yêu cầu sửa."))
	values = {
		field: parent.get(field) for field in ("work_type", "design_store", "sku_ref", "sku", "product")
	}
	values.update(personalized=parent.personalized, quantity=parent.quantity, theme=parent.theme)
	with one_at_a_time():
		doc = _insert(
			{
				**values,
				**brief,
				"category": cat.name,
				"designer": _designer(designer, parent.design_store) if designer else None,
				"revision_of": parent.name,
				"request_key": request_key or None,
			},
			"revised",
			f"revision of {parent.name}",
		)
	design_task_notice.after_move(doc.name, "revise")
	return {"task": doc.name, "sku": doc.sku}


@frappe.whitelist(methods=["POST"])
def annotate(task: str, field: str, value: str | int | None) -> str:
	"""Note what became of a done task (sales, Amazon, creativity, video review); legacy tasks too."""
	doc = _task(task, "design.task.manage")
	if field not in ANNOTATIONS or (field == "video_review" and doc.work_type != "video"):
		frappe.throw(_("Không ghi được trường này."))
	if doc.status != flow.DONE:
		frappe.throw(_("Chỉ ghi được cho task đã duyệt."))
	if field == "has_sales":
		if value not in (0, 1, "0", "1"):
			frappe.throw(_("Giá trị không hợp lệ."))
		new = cint(value)
		if new == cint(doc.has_sales):
			return flow.DONE
		values = {
			"has_sales": new,
			"has_sales_at": now_datetime() if new else None,
			"has_sales_by": frappe.session.user if new else None,
		}
	else:
		new = value or ""
		if not isinstance(new, str) or new not in frappe.get_meta(TASK).get_field(field).options.split("\n"):
			frappe.throw(_("Giá trị không hợp lệ."))
		if new == (doc.get(field) or ""):
			return flow.DONE
		values = {field: new or None}
	moved = write(
		doc.name,
		(flow.DONE,),
		flow.DONE,
		event={"event": "annotated", "note": f"{field}: {doc.get(field) or ''} → {new}"},
		where={"events_count": (doc.events_count,)},
		allow_legacy=True,
		**values,
	)
	if not moved:
		_refuse_moved(doc.name)
	design_task_notice.after_move(doc.name, "annotate")
	return flow.DONE
