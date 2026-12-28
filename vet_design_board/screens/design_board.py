"""What the design board reads ("Thiết kế"), for a person with `design.board.read`.

- `options()`: the stores the person sees (live and Lark history), active categories, video products, the people who
  work design tasks, and the person's design feature keys;
- `board(filters, shown)`: per column (status; an order task done with a fix asked of it stands in "Cần sửa", `flow.column_of`), its count, how many of the board's own tasks are late (`flow.is_overdue`) and
  how many Lark rows are (`late_lark`: they finish on Lark), and its first `PAGE` cards, or as many as `shown` names for
  it (a board read again keeps what "Xem thêm" loaded); a done card only for `DONE_DAYS` unless the filter `all_done` is on; a void task is in no column;
- `column(status, filters, start)`: the next `PAGE` cards of one column;
- `rows(filters, start, page_length, order_by)`: one page of the list view and its total; `due`, `work`,
  `open_first`, `designer` and a designer's own `queue` order it by parts the database reads one after the other
  (`_part_rows`), so its last page is always in reach;
- `filter_totals(filters)`: how many tasks and how many points of done tasks the filters match, the board's own and the Lark rows apart;
- `grid(filters, sort, group, key, start, page_length)`: the grid view, which sorts, groups and adds up in the server: a page of
  its rows (at most `GRID_MAX` an answer) and their total, or with no `page_length` the totals of the bar and the groups' headers;
- `task(name)`: the sheet of one task: its fields (with `sales`), rounds with the pins on their images (`design_pins`),
  the comments on it (`design_comment`), history, related tasks, the files copied from Lark by column (`lark_board_attachments`), and each move with whether
  the person may take it now and why not;
- `brief_picture(task)`: the reference picture a card shows while its task has no cover (`brief_image`), small;
- `mockup(task)`: the first mockup of the newest round of a task as a picture, for the page of the order it is made for;
- `palette(q)`: the Ctrl+K rows of the Workspace for a SKU start or a task id, in the board's tasks and the Lark history;
- `suggest(field, filters)`: under the search box of the theme or of the SKU, what the typed text finds with the other
  filters of the board;
- `duplicates(design_store, category, theme)`: for a person who may create a task in that store, the few recent tasks
  of the same store and category (and theme, when one is typed) that may be the same work.

Every read is `frappe.get_list`, so the DocPerms and the store register decide what is seen before any limit: a task of
another store is counted nowhere and answers as one that does not exist. Filters: `design_store`, `designer`,
`work_type`, `status` (or `active`: "Đang làm" and "Cần sửa" together), `due` (`overdue`, `today`, `week`), `mine` (given to me or asked by me), `assigned` (`me`: given to me, as the session says who; `me_or_none`: given to me, or to nobody yet on the board's own tasks; `me_or_claimable`: given to me, or to nobody yet and of a work type I may claim; `claimable`: only the latter, not started), `asked` (`me`: asked by me), `open` (not done and not
void, but an order task done with a fix asked of it is open: with `assigned`, a designer's queue), `unassigned` (no designer yet), `legacy` (absent: every task, the board's own first in a column; 0: the board's own tasks; 1: only the
rows taken over from Lark), `q` (start of the SKU), `find` (start of the SKU, a whole task id, or the whole number of an order),
`all_done`, `cover` (1: only tasks whose card has a picture, 2: only those with one of the design), `mockup` (1: only done tasks whose newest round has a mockup, which is then
their picture), `priority` (1: high and urgent, 2: urgent only), `sort` (`priority`: the urgent ones first in each
column), `from` and `to` (the day the task was asked for, both included), `done_from` and `done_to` (the day it was approved, both
included: with one of them the done column is not cut to `DONE_DAYS`), `scope` (the screen the board is locked to: `templates`,
`internal`, `video` or `order`, see `SCOPES`), `category`, `product`, `requested_by` (not for
a partner, who reads no requester), `theme` (a part of the theme) and `cond`, the free filter: up to
`free_filter.MAX_ROWS` conditions "field, operator, value" joined by all or any of them, on the allow-list of
`core.board_free_filter` only. Nothing here writes.
"""

import io
import json
import re
import unicodedata
from datetime import date, timedelta
from typing import NamedTuple
from urllib.parse import quote

import frappe
from frappe import _
from frappe.query_builder.functions import Count
from frappe.utils import cint, flt, get_datetime, now_datetime
from PIL import Image
from vet_erp.contract import access, orders, screens, thumbs
from vet_erp.contract import design as erp_design
from vet_erp.contract.storage import StorageUnavailable
from werkzeug.wrappers import Response

from vet_design_board import (
	brief_image,
	design_order,
	design_points,
	design_requester,
	design_task,
	task_cover,
)
from vet_design_board.core import board_free_filter as free_filter
from vet_design_board.core import board_grid
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import (
	CATEGORY,
	COMMENT,
	EVENT,
	FULFILLMENT,
	MONTH,
	PIN,
	PRODUCT,
	ROUND,
	SKU,
	STORE,
	TASK,
)
from vet_design_board.design_lark import NO_NAME, name_of
from vet_design_board.lark_board_attachments import LABELS as LARK_LABELS

READ = "design.board.read"
LINE = "VET Order Line"
PAGE = 30
# A board read again keeps the cards a person already loaded with "Xem thêm" (`shown`), up to this many a column.
SHOWN_MAX = 300
# `suggest`: rows offered under a search box, and how many distinct themes are read to rank them. shortcut: with more
# themes than that holding the text, the most used may be missed; a narrower text finds it.
SUGGEST = 8
SUGGEST_THEMES_READ = 200
DONE_DAYS = 30
# The most tasks one `changed` call reads: the moves the board heard in a couple of seconds, not a page.
CHANGED_MAX = 50
# The longest name a task can have (a Frappe name column).
NAME_MAX = 140
COLUMNS = (flow.TODO, flow.IN_PROGRESS, flow.SUBMITTED, flow.RETURNED, flow.DONE, flow.PAUSED)
# The events a task enters its status with: the newest one says since when it stands where it is.
STATUS_EVENTS = (
	"created",
	"revised",
	"claimed",
	"unclaimed",
	"submitted",
	"approved",
	"approval_withdrawn",
	"returned",
	"paused",
	"resumed",
	# An order task enters "Cần sửa" with a fix asked, and is done again with the hand-in that answers it or the ask taken back.
	"fix_requested",
	"fix_cancelled",
	"file_taken_in",
	"file_waits",
	"file_linked",
	"file_kept",
	# The designer took the round back: in progress again (`design_task.recall_submission`).
	"submission_recalled",
)
# The four screens of the board, each a scope locked by its route. The work type decides: an order task sits in the internal
# store VET but is only on the order screen. `templates` and `internal` are the design tasks of the other stores and of the
# internal ones.
SCOPES = frozenset({"templates", "internal", "video", "order"})
FILTERS = frozenset(
	{
		"scope",
		"design_store",
		"designer",
		"work_type",
		"status",
		"due",
		"mine",
		"assigned",
		"asked",
		"open",
		"unassigned",
		"legacy",
		"q",
		"find",
		"all_done",
		"cover",
		"mockup",
		"priority",
		"sort",
		"from",
		"to",
		"done_from",
		"done_to",
		"category",
		"product",
		"requested_by",
		"theme",
		"cond",
	}
)
# Where a card reads the reference picture it shows (`brief_picture`), before the name of its task.
BRIEF_PICTURE = "/api/method/vet_design_board.screens.design_board.brief_picture?task="
CARD_FIELDS = [
	"name",
	"sku",
	"design_store",
	"work_type",
	"category",
	"theme",
	"designer",
	"deadline",
	"priority",
	"status",
	"last_submitted_at",
	"requested_at",
	"started_at",
	"rounds_count",
	"has_sales",
	"is_legacy",
	"fix_requested",
	"cover_thumb",
	"cover_source",
	"brief_picture_version",
	"brief_shape",
	# What the number of its order is asked by; neither leaves the server (`_cards`).
	"order_line",
	"placement",
]
# The decisions of a round that sent its task back to the designer.
RETURNS = ("returned", "withdrawn")
ROW_FIELDS = [*CARD_FIELDS, "product", "quantity", "requested_by", "done_day", "points"]
ROUND_FIELDS = (
	"round_no",
	"designer",
	"submitted_at",
	"result_links",
	"result_files",
	"edits",
	"edited_at",
	"previous_links",
	"previous_files",
	"decision",
	"decided_by",
	"decided_at",
	"return_reason",
)
SORTS = ("deadline", "requested_at", "done_day", "sku", "priority", "theme")
# The orders of the list the database cannot give in one read (`_buckets`): by deadline with the tasks that have none last,
# by what is to be done first, and the open tasks before the closed ones. `designer` is one of them too, by the names of the
# designers, which stand in another table (`_designer_rows`).
BUCKET_SORTS = ("due", "work", "open_first")
WORK_RANK = (
	flow.RETURNED,
	flow.TODO,
	flow.IN_PROGRESS,
	flow.SUBMITTED,
	flow.PAUSED,
	flow.DONE,
	flow.VOID,
)
# The `status` filter of what a designer works on now: "Đang làm" and "Cần sửa" (`flow.column_of`).
ACTIVE = "active"
# The key each move of `design_task` checks first, as its method does.
FEATURE_OF = {
	"claim": "design.task.work",
	"unclaim": "design.task.work",
	"submit": "design.task.work",
	# The designer changes the round waiting for a decision (`design_task.edit_submission`).
	"edit_submission": "design.task.work",
	# The designer takes that round back to keep working (`design_task.recall_submission`).
	"recall_submission": "design.task.work",
	"approve": "design.task.decide",
	"return": "design.task.decide",
	"assign": "design.task.manage",
	"update": "design.task.manage",
	"pause": "design.task.manage",
	"resume": "design.task.manage",
	"void": "design.task.manage",
	"annotate": "design.task.manage",
	"void_sku": "design.points.manage",
	# Either right allows it (`design_task.withdraw_feature`): this is the one the person is told they lack.
	"withdraw_approval": "design.task.decide",
	"revise": "design.task.create",
	"cancel_fix": "design.task.manage",
	"change_category": "design.points.manage",
	"lock_points": "design.points.manage",
	"sibling": "design.task.create",
	"priority": "design.board.read",
}
PEOPLE = frozenset(
	{"designer", "first_designer", "requested_by", "has_sales_by", "decided_by", "by_user", "author"}
)
# A user id in the note of a move (`assign` writes "designer: <old> → <new>").
USER_ID = re.compile(r"[^\s:→,]+@[^\s:→,]+")
NO_RIGHT = "Bạn không có quyền này."
NOT_REQUESTER = "Chỉ người yêu cầu hoặc Creative Lead đổi được mức ưu tiên."
NOT_NOW = "Không làm được ở trạng thái này."
RECALL_NOT_DESIGNER = "Chỉ designer của task mới rút kết quả được."
READ_ONLY = "Task nhập từ Lark chỉ để xem."
SKU_VOID = "SKU của task này đã huỷ."
POINTS_LOCKED = "Điểm đã chốt."
# `duplicates`: how far back a task may be the same work, how many are shown, and how many of the newest tasks of the
# store and category are read to match a theme. shortcut: a theme is matched among those newest only, so an older
# match goes unseen; raise the scan if a store and category ever hold more than that in `DUPLICATE_DAYS`.
DUPLICATE_DAYS, DUPLICATE_LIMIT, DUPLICATE_SCAN = 90, 5, 200
# `palette`: the badge (text and Badge tone) of each status and the words of a task's second line, as the board says
# them (the labels of `WORK_STATUS`, `STATUS_TONE` and `DESIGN_WORK_TYPE_LABEL` in the frontend, which these must equal); the
# rows of each group, which a person narrows by typing more; the longest text read (a SKU is far shorter).
PALETTE_STATUS = {
	flow.TODO: ("Mới, chờ nhận", "info"),
	flow.IN_PROGRESS: ("Đang làm", "review"),
	flow.SUBMITTED: ("Chờ duyệt", "attention"),
	flow.RETURNED: ("Cần sửa", "blocked"),
	flow.DONE: ("Xong", "success"),
	flow.PAUSED: ("Tạm ngưng", "neutral"),
	flow.VOID: ("Đã huỷ", "neutral"),
}
PALETTE_WORK_TYPES = {"design": "Thiết kế", "video": "Video", "order": "Trả đơn"}
PALETTE_GROUPS = {"tasks": "Task thiết kế", "lark": "Lịch sử Lark", "id": "Mã task"}
PALETTE_FIELDS = ["name", "sku", "design_store", "work_type", "category", "status"]
PALETTE_LIMIT, PALETTE_TEXT_MAX = 8, 64
# A task id is the record's hash: letters and digits only, so a SKU with a dash never reads as one.
TASK_ID = re.compile(r"[0-9a-z]{10}", re.IGNORECASE)


def _parse(raw) -> dict:
	if raw in (None, "", {}):
		return {}
	try:
		given = json.loads(raw) if isinstance(raw, str) else raw
	except ValueError:
		given = None
	if not isinstance(given, dict) or set(given) - FILTERS:
		frappe.throw(_("Bộ lọc không hợp lệ."))
	return given


def _like_start(text: str) -> str:
	return free_filter.like_escaped(text) + "%"


def require_read():
	"""The gate of the board's saved views (`vet_contract.SAVED_VIEW_LISTS`): whoever reads the board."""
	access.require(READ)


def overdue_filters(now, fixes: bool = False) -> list:
	"""The tasks `flow.is_overdue` flags late. A task without a deadline is never late, and is left out by name: the
	list compares an empty Datetime as 0001-01-01, so `deadline < now` alone would take it. With `fixes` a done order task
	waiting for a fix is late too (`flow.column_of`); that group needs `_flat` among other filters."""
	active = ["status", "not in", list(flow.NOT_ACTIVE)]
	return [
		["deadline", "is", "set"],
		["deadline", "<", now],
		flow.or_fix_pending(active) if fixes else active,
	]


def _done_ranged(given: dict) -> bool:
	"""Whether the filters bound the day a task was approved."""
	return given.get("done_from") not in (None, "") or given.get("done_to") not in (None, "")


def _scope_where(scope, every_store: bool = False) -> list:
	"""The filters of a screen's scope. The internal stores are read through the store register, so a person never
	reaches a store they may not read by naming it."""
	if not isinstance(scope, str) or scope not in SCOPES:
		frappe.throw(_("Bộ lọc không hợp lệ."))
	if scope in ("video", "order"):
		return [["work_type", "=", scope]]
	# `every_store`: a figure read outside the board's store rights (HR's designer stats) needs every internal store to
	# place its tasks on the right screen; the rows themselves are still limited by the caller's own store condition.
	read = frappe.get_all if every_store else frappe.get_list
	internal = read(STORE, filters={"internal": 1}, pluck="name", limit_page_length=0)
	if scope == "internal":
		# No internal store seen: no task. A store in the list would not do: the list reads an empty store as "", which
		# would match the tasks that have none; no name is empty.
		return [
			["work_type", "=", "design"],
			*([["design_store", "in", internal]] if internal else [["name", "in", [""]]]),
		]
	return [["work_type", "=", "design"], *([["design_store", "not in", internal]] if internal else [])]


def _where(given: dict) -> tuple[list, list]:
	"""(filters, or-filters) of `given`, whatever the column."""
	where = []
	if given.get("scope") not in (None, ""):
		where += _scope_where(given["scope"])
	legacy = given.get("legacy")
	if legacy not in (None, ""):
		if legacy not in (0, 1, "0", "1"):
			frappe.throw(_("Bộ lọc không hợp lệ."))
		where.append(["is_legacy", "=", cint(legacy)])
	partner = access.is_partner(frappe.session.user)
	for field in ("design_store", "designer", "work_type", "status", "category", "product", "requested_by"):
		value = given.get(field)
		if value in (None, ""):
			continue
		if not isinstance(value, str):
			frappe.throw(_("Bộ lọc không hợp lệ."))
		if field == "designer" and partner:
			# A partner filters by the key they read; a key that names no designer matches no task.
			value = access.person_of(value, design_task.workers()) or "-"
		elif field == "requested_by" and partner:
			# A partner reads no requester, so a link that names one (shared by staff) shows no task rather than an error.
			value = "-"
		if field == "status":
			where += (
				[flow.or_fix_pending(["status", "in", [flow.RETURNED, flow.IN_PROGRESS]])]
				if value == ACTIVE
				else flow.column_filters(value)
			)
		else:
			where.append([field, "=", value])
	now = now_datetime()
	due = given.get("due")
	if due == "overdue":
		where += overdue_filters(now, fixes=True)
	elif due in ("today", "week"):
		start = get_datetime(now.date())
		end = start + timedelta(days=1 if due == "today" else 7)
		where += [["deadline", ">=", start], ["deadline", "<", end]]
	elif due not in (None, ""):
		frappe.throw(_("Bộ lọc không hợp lệ."))
	q = given.get("q")
	if q not in (None, ""):
		if not isinstance(q, str):
			frappe.throw(_("Bộ lọc không hợp lệ."))
		where.append(["sku", "like", _like_start(q.strip())])
	find = given.get("find")
	if find not in (None, ""):
		if not isinstance(find, str):
			frappe.throw(_("Bộ lọc không hợp lệ."))
		text = find.strip()
		if text:
			# One group among the other filters: a task id finds its task only where the rest and the store scope let it. `q`
			# stays the start of a SKU alone, as any ten letters read as an id.
			by_sku = ["sku", "like", _like_start(text)]
			ways = [by_sku]
			if TASK_ID.fullmatch(text):
				ways.append(["name", "=", text])
			# The number of an order finds its tasks, for who may know it. A number has a digit: a word is not looked up.
			if any(letter.isdigit() for letter in text) and (tasks := design_order.of_order_number(text)):
				ways.append(["name", "in", tasks])
			where.append(free_filter.joined(ways, "or") if len(ways) > 1 else by_sku)
	theme = given.get("theme")
	if theme not in (None, ""):
		if not isinstance(theme, str):
			frappe.throw(_("Bộ lọc không hợp lệ."))
		where.append(["theme", "like", f"%{free_filter.like_escaped(theme.strip())}%"])
	for key, op, shift in (("from", ">=", 0), ("to", "<", 1)):
		value = given.get(key)
		if value in (None, ""):
			continue
		day = free_filter.day_of(value)
		if day is None:
			frappe.throw(_("Bộ lọc không hợp lệ."))
		where.append(["requested_at", op, get_datetime(day + timedelta(days=shift))])
	for key, op in (("done_from", ">="), ("done_to", "<=")):
		value = given.get(key)
		if value in (None, ""):
			continue
		day = free_filter.day_of(value)
		if day is None:
			frappe.throw(_("Bộ lọc không hợp lệ."))
		where.append(["done_day", op, day])
	if _done_ranged(given):
		# An empty day compares as 0001-01-01, so a task not done would be "before" any day.
		where.append(["done_day", "is", "set"])
	priority = given.get("priority")
	if priority not in (None, ""):
		if priority not in (flow.HIGH, flow.URGENT, str(flow.HIGH), str(flow.URGENT)):
			frappe.throw(_("Bộ lọc không hợp lệ."))
		where.append(["priority", ">=", cint(priority)])
	if cint(given.get("unassigned")):
		where.append(["designer", "is", "not set"])
	# A partner is given no picture of a brief (`_cards`).
	if cint(given.get("cover")) == 1 and not partner:
		where.append(
			free_filter.joined([["cover_thumb", "!=", ""], ["brief_picture_version", "!=", ""]], "or")
		)
	elif cint(given.get("cover")):
		where.append(["cover_thumb", "is", "set"])
	if cint(given.get("mockup")):
		# Done, whatever the other filters say: a round taken back is nobody's picture.
		where += [["has_mockup", "=", 1], ["status", "=", flow.DONE]]
	opened = given.get("open")
	if opened not in (None, ""):
		if opened not in (0, 1, "0", "1"):
			frappe.throw(_("Bộ lọc không hợp lệ."))
		if cint(opened):
			where.append(_open_where())
	for key, field in (("assigned", "designer"), ("asked", "requested_by")):
		person = given.get(key)
		if person not in (None, ""):
			# "me" is the one who reads: the filter never names a person, so nobody else's tasks can be asked for by it.
			if person == "me_or_claimable" and field == "designer":
				# What the reader may work on: what is given to them, and what nobody holds and they may claim
				# (`flow.claim_problem`): a general design task waits for the Creative Lead.
				open_queue = free_filter.joined(
					[
						[field, "in", [""]],
						["is_legacy", "=", 0],
						["work_type", "in", sorted(flow.OPEN_QUEUE)],
					],
					"and",
				)
				where.append(free_filter.joined([[field, "=", frappe.session.user], open_queue], "or"))
				continue
			if person == "claimable" and field == "designer":
				# What nobody holds and the reader may claim, by the same rule.
				where += [
					[field, "is", "not set"],
					["is_legacy", "=", 0],
					["status", "=", flow.TODO],
					["work_type", "in", sorted(flow.OPEN_QUEUE)],
				]
				continue
			if person == "me_or_none" and field == "designer":
				# A designer's open queue: what is given to them and what nobody holds yet (an order or video task to claim).
				# A Lark row nobody holds is read-only and nobody can claim it, so only the board's own tasks count as unheld.
				unheld = free_filter.joined([[field, "in", [""]], ["is_legacy", "=", 0]], "and")
				where.append(free_filter.joined([[field, "=", frappe.session.user], unheld], "or"))
				continue
			if person != "me":
				frappe.throw(_("Bộ lọc không hợp lệ."))
			where.append([field, "=", frappe.session.user])
	cond = given.get("cond")
	if cond not in (None, "", {}):
		try:
			match, rows = free_filter.parse(cond)
		except ValueError:
			frappe.throw(_("Bộ lọc không hợp lệ."))
		where += free_filter.conditions(
			match,
			rows,
			partner=partner,
			person_of=lambda key: access.person_of(key, design_task.workers()),
		)
	user = frappe.session.user
	either = [["designer", "=", user], ["requested_by", "=", user]] if cint(given.get("mine")) else []
	return where, either


def _ranked(given: dict) -> bool:
	"""Whether the cards of a column stand by priority first (`sort`: `priority`) rather than by deadline."""
	if given.get("sort") not in (None, "", "priority"):
		frappe.throw(_("Bộ lọc không hợp lệ."))
	return given.get("sort") == "priority"


def _mixed(given: dict) -> bool:
	"""Whether the board shows its own tasks and the Lark rows together (no `legacy` filter)."""
	return given.get("legacy") in (None, "")


def _in_column(status: str, given: dict) -> list:
	"""The filters of one column: its status, and for done the last `DONE_DAYS` unless `all_done` or a range of approval days
	(`done_from`, `done_to`) is asked for, which says how far back to look. An order task done with a fix asked of it
	stands in "Cần sửa" (`flow.column_of`), never in "Xong", so the cut does not drop it."""
	extra = flow.column_filters(status)
	if status == flow.DONE and not cint(given.get("all_done")) and not _done_ranged(given):
		extra.append(["done_day", ">=", (now_datetime() - timedelta(days=DONE_DAYS)).date()])
	return extra


def _flat(where: list) -> list:
	"""`where` as the `filters` of `frappe.get_list`. A group of the free filter (`[a, "or", b]`) cannot stand in a plain
	list of filters, so when `where` holds one, every member is joined to the next with "and"."""
	return free_filter.joined(where, "and") if any(isinstance(one[0], list) for one in where) else where


def _count(where: list, either: list) -> int:
	rows = frappe.get_list(
		TASK, filters=_flat(where), or_filters=either, fields=[{"COUNT": "*", "as": "total"}]
	)
	return int(rows[0].total) if rows else 0


def _by_column(where: list, either: list) -> dict[str, int]:
	"""How many of the tasks the filters match stand in each column (`flow.column_of`), every one of them counted: one
	grouped read. A column with none is not in the answer."""
	rows = frappe.get_list(
		TASK,
		filters=_flat(where),
		or_filters=either,
		fields=["status", "fix_requested", {"COUNT": "*", "as": "total"}],
		group_by="status, fix_requested",
		limit_page_length=0,
	)
	counts: dict[str, int] = {}
	for row in rows:
		column = flow.column_of(row.status, cint(row.fix_requested))
		counts[column] = counts.get(column, 0) + int(row.total)
	return counts


def _counts(where: list, either: list, given: dict) -> dict[str, int]:
	"""Per column (`flow.column_of`: a done order task with a fix asked stands in "Cần sửa"), the tasks each column holds
	under the filters of the board (`_in_column`): one grouped read for every column, not a count each. "Xong" is cut to its
	last days, so it is counted apart when it is cut (and then without any fix asked)."""
	counts = _by_column(where, either)
	cut = _in_column(flow.DONE, given)
	if any(one[0] == "done_day" for one in cut) and counts.get(flow.DONE):
		counts[flow.DONE] = _count(where + cut, either)
	return counts


def _late(where: list, either: list) -> dict[tuple[str, int], int]:
	"""Per column and source (`is_legacy`), the tasks `flow.is_overdue` flags late under the filters of the board: one
	grouped read for every column, not a count each. A pair with none late is not in the answer."""
	rows = frappe.get_list(
		TASK,
		filters=_flat(where + overdue_filters(now_datetime(), fixes=True)),
		or_filters=either,
		fields=["status", "fix_requested", "is_legacy", {"COUNT": "*", "as": "total"}],
		group_by="status, fix_requested, is_legacy",
		limit_page_length=0,
	)
	late: dict[tuple[str, int], int] = {}
	for row in rows:
		key = (flow.column_of(row.status, cint(row.fix_requested)), cint(row.is_legacy))
		late[key] = late.get(key, 0) + int(row.total)
	return late


def _people(rows: list) -> list:
	"""Beside each person field of `rows`, `<field>_name`. A partner never reads a user id, which is the person's
	e-mail: to them the field is a key that names nobody (`access.person_key`, what `design_task` takes back
	from them), a name made from the e-mail is no name (`design_lark.name_of`), and a user id in a note names nobody,
	rather than being looked up, which would tell them whether that user exists and their name."""
	partner = access.is_partner(frappe.session.user)
	ids = {row[field] for row in rows for field in PEOPLE & set(row) if row[field]}
	names = (
		{
			u.name: _name_for(u, partner)
			for u in frappe.get_all(
				"User", filters={"name": ["in", sorted(ids)]}, fields=["name", "full_name", "email"]
			)
		}
		if ids
		else {}
	)
	for row in rows:
		for field in PEOPLE & set(row):
			user = row[field]
			row[f"{field}_name"] = (names.get(user) or (None if partner else user)) if user else None
			if partner and user:
				row[field] = access.person_key(user)
		if partner and row.get("note"):
			row["note"] = USER_ID.sub("?", row["note"])
	return rows


def _name_for(user, partner: bool) -> str | None:
	"""The name of `user` (a row with `name`, `full_name` and `email`) to show: as it is to staff; to a partner none
	when it is made from the e-mail address, whose local part it would give away."""
	if not partner:
		return user.full_name
	name = name_of(user)
	return None if name == NO_NAME else name


def _sales(skus) -> dict[str, int]:
	"""Per SKU, the orders that have an item of exactly that SKU, whatever the store and not counting a cancelled item:
	one grouped read for all the SKUs of a page. A SKU nobody ordered is not in the answer. Order volume is internal,
	so no partner is given it (`_with_sales`)."""
	skus = sorted({sku for sku in skus if sku})
	if not skus:
		return {}
	line = frappe.qb.DocType(LINE)
	found = (
		frappe.qb.from_(line)
		.select(line.sku, Count(line.order).distinct())
		.where(line.sku.isin(skus) & (line.state != orders.LINE_CANCELLED))
		.groupby(line.sku)
		.run()
	)
	return {sku: int(orders) for sku, orders in found}


def _with_sales(rows: list) -> list:
	"""`sales` on each of `rows`, for a person who is no partner."""
	if not access.is_partner(frappe.session.user):
		sold = _sales(row["sku"] for row in rows)
		for row in rows:
			row["sales"] = sold.get(row["sku"], 0)
	return rows


def _category_names(rows: list) -> dict[str, str]:
	return {
		c.name: c.category_name
		for c in frappe.get_all(
			CATEGORY,
			filters={"name": ["in", sorted({r.category for r in rows if r.category})]},
			fields=["name", "category_name"],
		)
	}


def _cards(rows: list) -> list[dict]:
	"""Rows with the category's name, the names of the people, whether the task is late, whether an order task is due
	within hours (`due_soon`, `flow.is_due_soon`), the shape of its customer's brief (`brief_shape`), whether the reader
	may claim it (`claimable`, `flow.claim_problem`), the number of the order of an order task (`order`, None for who may not
	know it), how many orders hold its SKU (`sales`) and the cover: the public
	URL of its preview (`cover`) and the private URL of the image it was made from (`cover_full`), never the object key.
	A task with no cover shows a reference picture of its brief, small, by an address of this site (`brief_picture`; `cover_full`
	stays None) while it may still be shown (`brief_image.shown`), but not to a
	partner, who may not call it (`vet_contract.PARTNER_METHODS`). An order task with no cover shows the store's picture of the listing in the same way, by its public address, to who may know the order.
	Fills `rows` in place and returns the same list (`board` relies on it)."""
	categories = _category_names(rows)
	now = now_datetime()
	base = thumbs.public_base() if any(row.get("cover_thumb") for row in rows) else None
	facts = design_order.order_facts(rows)
	partner = access.is_partner(frappe.session.user)
	briefs = brief_image.shown(
		{
			row.name: row.brief_picture_version
			for row in rows
			if not partner and row.get("brief_picture_version") and not row.get("cover_thumb")
		}
	)
	for row in rows:
		# The item itself stays here: the browser gets the number of its order, for who may know it.
		row.pop("order_line", None)
		row.pop("placement", None)
		known = facts.get(row.name) or {}
		row["order"] = known.get("order")
		key, source = row.pop("cover_thumb", None), row.pop("cover_source", None)
		row["cover"] = thumbs.url_for(base, key) if base and key else None
		row["cover_full"] = source if row["cover"] else None
		version = row.pop("brief_picture_version", None)
		if not key and not partner:
			# No task has both: `brief_image` makes no copy for an order task.
			if version and row.name in briefs:
				row["cover"] = f"{BRIEF_PICTURE}{quote(row.name)}&v={version}"
			elif known.get("picture"):
				row["cover"] = known["picture"]["url"]
		row["category_name"] = categories.get(row.category)
		deadline = get_datetime(row.deadline) if row.deadline else None
		row["overdue"] = flow.is_overdue(
			deadline, flow.column_of(row.status, cint(row.get("fix_requested"))), now
		)
		row["due_soon"] = due_soon(row, deadline, now)
		row["brief_shape"] = brief_shape(row.get("brief_shape"))
	user = frappe.session.user
	works = access.allows(FEATURE_OF["claim"], user)
	for row in rows:
		# Whether the card offers "Nhận việc" to the person reading it; `claim` decides again.
		row["claimable"] = (
			works
			and not row.get("is_legacy")
			and row.status == flow.TODO
			and flow.claim_problem(row.work_type, row.designer, user) is None
		)
	# An order task whose category the Creative Lead chose is claimed with it: the card offers no list to pick from.
	chosen = design_order.locked_among(rows)
	for row in rows:
		row["category_locked"] = row.name in chosen
	since = _status_since([row.name for row in rows if not row.get("is_legacy")])
	edits = _last_edits([row for row in rows if row.status == flow.SUBMITTED and not row.get("is_legacy")])
	returns = _returns([row.name for row in rows if cint(row.rounds_count)])
	for row in rows:
		row["status_since"] = since.get(row.name)
		row["last_edits"] = edits.get(row.name, 0)
		row["returns"] = returns.get(row.name, 0)
	return _people(_with_sales(rows))


def _show_mockups(given: dict, rows: list) -> None:
	"""With the filter `mockup`, the cover of each of the cards `rows` is the first mockup of its newest round: the public
	URL of its thumbnail (`cover`) and the private URL of the file (`cover_full`), which a card shows until the thumbnail
	is made. Read for the whole page at once."""
	if not cint(given.get("mockup")) or not rows:
		return
	names = [row["name"] for row in rows]
	first = {
		(r.parent, r.round_no): (r.mockup_files or "").split("\n")[0]
		for r in frappe.get_all(
			ROUND,
			filters={"parent": ["in", names], "parenttype": TASK, "mockup_files": ["is", "set"]},
			fields=["parent", "round_no", "mockup_files"],
			limit_page_length=0,
		)
	}
	files = {
		(f.attached_to_name, f.file_url): f.content_hash
		for f in frappe.get_all(
			"File",
			filters={
				"attached_to_doctype": TASK,
				"attached_to_name": ["in", names],
				"attached_to_field": design_task.MOCKUP,
			},
			fields=["attached_to_name", "file_url", "content_hash"],
			limit_page_length=0,
		)
	}
	base = thumbs.public_base()
	for row in rows:
		url = first.get((row["name"], cint(row["rounds_count"])))
		there = (row["name"], url) in files
		digest = files.get((row["name"], url))
		row["cover"] = thumbs.url_for(base, task_cover.thumb_key(digest)) if base and digest else None
		row["cover_full"] = url if there else None


def _returns(names: list[str]) -> dict[str, int]:
	"""How many times each task of `names` was sent back for changes: its rounds returned, or approved and then
	withdrawn ("Lần sửa N" on the card)."""
	if not names:
		return {}
	return {
		row.parent: cint(row.n)
		for row in frappe.get_all(
			ROUND,
			filters={"parenttype": TASK, "parent": ["in", names], "decision": ["in", RETURNS]},
			fields=["parent", {"COUNT": "*", "as": "n"}],
			group_by="parent",
		)
	}


def due_soon(row, deadline, now) -> bool:
	"""Whether the card shows "Gấp": an order task due within hours (`flow.is_due_soon`), a done one too while a fix of
	it is asked for."""
	status = flow.column_of(row.status, cint(row.get("fix_requested")))
	return row.work_type == "order" and flow.is_due_soon(deadline, status, now)


def brief_shape(text: str | None) -> dict | None:
	"""The shape of an order task's customer brief (`core.design_order.brief_shape`) as stored, or None."""
	try:
		shape = json.loads(text) if text else None
	except ValueError:
		return None
	return shape if isinstance(shape, dict) else None


def _last_edits(rows: list) -> dict[str, int]:
	"""How many times the designer changed the round each of `rows` waits on: a decision from the board (key A) names
	the edit the card showed, not one made after."""
	if not rows:
		return {}
	last = {row.name: cint(row.rounds_count) for row in rows}
	return {
		r.parent: cint(r.edits)
		for r in frappe.get_all(
			ROUND,
			filters={"parenttype": TASK, "parent": ["in", sorted(last)]},
			fields=["parent", "round_no", "edits"],
		)
		if r.round_no == last[r.parent]
	}


def _status_since(names: list[str]) -> dict:
	"""When each task of `names` (the board's own, not Lark rows) entered its status, by its newest status event."""
	if not names:
		return {}
	return {
		row.parent: row.since
		for row in frappe.get_all(
			EVENT,
			filters={"parenttype": TASK, "parent": ["in", names], "event": ["in", STATUS_EVENTS]},
			fields=["parent", {"MAX": "at", "as": "since"}],
			group_by="parent",
		)
	}


def _page(
	where: list,
	either: list,
	status: str,
	start: int,
	ranked: bool = False,
	mixed: bool = False,
	length: int | None = None,
	cards: bool = True,
	fields: list | None = None,
) -> list[dict]:
	"""One page of a column. `mixed` (no `legacy` filter): an open column puts the board's own tasks, the ones a person
	can move, before the read-only rows taken over from Lark; "Xong" stays newest first, whatever the source. Without
	`cards` the rows come as read, for a caller that makes cards of several pages at once; `fields` reads fewer than a
	card needs (then without `cards`)."""
	order = "deadline asc, name asc"
	if status == flow.DONE:
		order = "done_day desc, name desc"
	elif ranked:
		order = "priority desc, deadline asc, name asc"
	if mixed and status != flow.DONE:
		order = f"is_legacy asc, {order}"
	assert not (fields and cards), "a card needs every card field"
	found = frappe.get_list(
		TASK,
		filters=_flat(where),
		or_filters=either,
		fields=fields or CARD_FIELDS,
		order_by=order,
		limit_start=start,
		limit_page_length=length or PAGE,
	)
	return _cards(found) if cards else found


@frappe.whitelist(methods=["GET"])
def options() -> dict:
	access.require(READ)
	designers = frappe.get_all(
		"User",
		filters={"name": ["in", sorted(design_task.workers()) or [""]], "enabled": 1},
		fields=["name", "full_name", "email"],
		order_by="full_name asc",
	)
	stores = frappe.get_list(
		STORE,
		filters={"status": ["in", ["live", "legacy"]]},
		fields=["name", "label", "status", "default_designer", "internal"],
		order_by="name asc",
		limit_page_length=0,
	)
	# The create picker offers the stores where the server lets the person ask (`design_task.create`).
	may_ask = design_requester.askable(store.name for store in stores)
	for store in stores:
		store.may_ask = store.name in may_ask
	if access.is_partner(frappe.session.user):
		# Every designer, by name only (`NO_NAME` for one made from the e-mail); the value a partner sends back is the
		# key `design_task` reads.
		designers = [{"name": access.person_key(d.name), "full_name": name_of(d)} for d in designers]
		for store in stores:
			store.default_designer = (
				access.person_key(store.default_designer) if store.default_designer else None
			)
	else:
		designers = [{"name": d.name, "full_name": d.full_name} for d in designers]
	return {
		"stores": stores,
		# What a designer picks as they claim an order task, which sets its points (`design_order.order_category`).
		"order_categories": design_order.categories(),
		"categories": frappe.get_list(
			CATEGORY,
			filters={"active": 1},
			fields=["name", "category_name", "product", "points", "group_name"],
			order_by="category_name asc",
			limit_page_length=0,
		),
		"video_products": frappe.get_list(
			PRODUCT, filters={"active": 1, "for_video": 1}, fields=["name", "label"], limit_page_length=0
		),
		"products": _products(),
		"designers": designers,
		"requesters": [] if access.is_partner(frappe.session.user) else _requesters(),
		# Whether the person sees any task at all: an empty board then invites a first task rather than a filter change.
		"has_tasks": bool(frappe.get_list(TASK, pluck="name", limit_page_length=1)),
		"features": [key for key in access.features_of(frappe.session.user) if key.startswith("design.")],
	}


def _products() -> list[dict]:
	"""The products of the tasks the person sees, with their label, for the filter "Sản phẩm"."""
	codes = frappe.get_list(
		TASK, filters={"product": ["is", "set"]}, pluck="product", distinct=True, limit_page_length=0
	)
	if not codes:
		return []
	return frappe.get_all(
		PRODUCT, filters={"name": ["in", sorted(set(codes))]}, fields=["name", "label"], order_by="name asc"
	)


def _requesters() -> list[dict]:
	"""The people who asked for a task the person sees, by name, for the filter "Người yêu cầu"."""
	users = frappe.get_list(
		TASK,
		filters={"requested_by": ["is", "set"]},
		pluck="requested_by",
		distinct=True,
		limit_page_length=0,
	)
	if not users:
		return []
	return frappe.get_all(
		"User",
		filters={"name": ["in", sorted(set(users))]},
		fields=["name", "full_name"],
		order_by="full_name asc",
	)


@frappe.whitelist(methods=["GET"])
def board(filters: dict | str | None = None, shown: dict | str | None = None) -> dict:
	access.require(READ)
	given = _parse(filters)
	sized = _shown(shown)
	where, either = _where(given)
	ranked = _ranked(given)
	late = _late(where, either)
	counts = _counts(where, either, given)
	columns = {}
	for status in COLUMNS:
		here = where + _in_column(status, given)
		columns[status] = {
			**_head(status, counts, late),
			"cards": _page(
				here, either, status, 0, ranked, _mixed(given), sized.get(status, PAGE), cards=False
			),
		}
	# The cards of the six columns are made in one go (categories, people, sales, status times: one read each, not six);
	# `_cards` fills the rows in place, so each column's list holds its cards.
	cards = _cards([row for entry in columns.values() for row in entry["cards"]])
	_show_mockups(given, cards)
	return {"columns": columns}


def _head(status: str, counts: dict, late: dict) -> dict:
	"""What a column says above its cards: how many tasks it holds and how many of them are late."""
	return {
		"count": counts.get(status, 0),
		"late": late.get((status, 0), 0),
		"late_lark": late.get((status, 1), 0),
	}


# A read, but sent as a POST like `column` (`useMutation`).
@frappe.whitelist(methods=["GET", "POST"])
def changed(
	names: list | str | None = None, filters: dict | str | None = None, shown: dict | str | None = None
) -> dict:
	"""After the board heard tasks `names` change (`design_task_notice.tell_board`): what `board` would answer under the same
	filters and `shown`, cheaper. Each column gives its counts and the names of its shown cards in order; the cards come
	only for the moved tasks and for the last ones of each column, where a task enters when one above it leaves. The
	board keeps its other cards as they are.
	"""
	access.require(READ)
	wanted = _names(names)
	given = _parse(filters)
	sized = _shown(shown)
	where, either = _where(given)
	ranked = _ranked(given)
	late = _late(where, either)
	counts = _counts(where, either, given)
	columns, fetch = {}, set(wanted)
	for status in COLUMNS:
		here = where + _in_column(status, given)
		order = [
			row.name
			for row in _page(
				here,
				either,
				status,
				0,
				ranked,
				_mixed(given),
				sized.get(status, PAGE),
				cards=False,
				fields=["name"],
			)
		]
		columns[status] = {**_head(status, counts, late), "names": order}
		if wanted:
			fetch.update(order[-len(wanted) :])
	fetch &= {name for column in columns.values() for name in column["names"]}
	rows = (
		frappe.get_list(
			TASK, filters={"name": ["in", sorted(fetch)]}, fields=CARD_FIELDS, limit_page_length=0
		)
		if fetch
		else []
	)
	_show_mockups(given, _cards(rows))
	return {"columns": columns, "cards": {row.name: row for row in rows}}


def _names(raw) -> list[str]:
	"""The task names `changed` is asked about: a list of strings, at most `CHANGED_MAX`, each once."""
	if raw in (None, "", []):
		return []
	try:
		given = json.loads(raw) if isinstance(raw, str) else raw
	except ValueError:
		given = None
	if (
		not isinstance(given, list)
		or len(given) > CHANGED_MAX
		or not all(isinstance(n, str) and 0 < len(n) <= NAME_MAX for n in given)
	):
		frappe.throw(_("Bộ lọc không hợp lệ."))
	return sorted(set(given))


def _shown(raw) -> dict[str, int]:
	"""How many cards of each column the board shows: the first page at least, `SHOWN_MAX` at most."""
	if raw in (None, "", {}):
		return {}
	try:
		given = json.loads(raw) if isinstance(raw, str) else raw
	except ValueError:
		given = None
	if not isinstance(given, dict) or set(given) - set(COLUMNS):
		frappe.throw(_("Bộ lọc không hợp lệ."))
	return {status: min(max(cint(count), PAGE), SHOWN_MAX) for status, count in given.items()}


# A read, but "Xem thêm" sends it as a POST (`useDesignColumnPage` is a mutation).
@frappe.whitelist(methods=["GET", "POST"])
def column(status: str, filters: dict | str | None = None, start: int = 0) -> dict:
	access.require(READ)
	if status not in COLUMNS:
		frappe.throw(_("Bộ lọc không hợp lệ."))
	given = _parse(filters)
	where, either = _where(given)
	here = where + _in_column(status, given)
	start = max(cint(start), 0)
	cards = _page(here, either, status, start, _ranked(given), _mixed(given))
	_show_mockups(given, cards)
	return {"count": _count(here, either), "cards": cards}


@frappe.whitelist(methods=["GET"])
def rows(
	filters: dict | str | None = None,
	start: int = 0,
	page_length: int = screens.DEFAULT_PAGE_SIZE,
	order_by: str = "deadline",
) -> dict:
	access.require(READ)
	given = _parse(filters)
	answer = _list(given, start, page_length, order_by)
	_show_mockups(given, answer["rows"])
	return answer


def _list(given: dict, start: int, page_length: int, order_by: str) -> dict:
	"""The page of `rows`, in the order asked for."""
	where, either = _where(given)
	page_length = min(max(cint(page_length), 1), screens.MAX_PAGE_SIZE)
	if _queue_asked(order_by, given):
		return _bucket_rows(where, either, _queue_buckets(), max(cint(start), 0), page_length)
	# The queue's order is for a designer's own queue only: anywhere else it reads as the default order.
	sort = (
		"deadline asc"
		if _queue_of(order_by)
		else screens.parse_sort(order_by, (*SORTS, *BUCKET_SORTS, "designer"), "deadline asc")
	)
	if sort.split()[0] == "designer":
		return _designer_rows(where, either, sort.endswith("desc"), max(cint(start), 0), page_length)
	if sort.split()[0] in BUCKET_SORTS:
		return _bucket_rows(where, either, _buckets(sort), max(cint(start), 0), page_length)
	# The bare default ("deadline", what the list sends with no sort chosen) is the board's order; a chosen sort is pure.
	order = GRID_ORDER if order_by in ("", "deadline") or _queue_of(order_by) else f"{sort}, name asc"
	found = frappe.get_list(
		TASK,
		filters=_flat(where),
		or_filters=either,
		fields=ROW_FIELDS,
		order_by=order,
		limit_start=max(cint(start), 0),
		limit_page_length=page_length,
	)
	return {"rows": _cards(found), "total": _count(where, either)}


class Bucket(NamedTuple):
	"""A part of an ordered list: the tasks of some columns of the board (`flow.column_of`; None for every column), all of them
	or only those with a deadline or without one (`dated`), in an order the database gives."""

	columns: tuple[str, ...] | None
	dated: bool | None
	order: str

	def filters(self) -> list:
		dated = [] if self.dated is None else [["deadline", "is", "set" if self.dated else "not set"]]
		if self.columns is None:
			return dated
		if self.columns == OPEN_COLUMNS:
			return [_open_where(), *dated]
		if self.columns == CLOSED_COLUMNS:
			return [free_filter.joined([["status", "=", flow.VOID], _done_where()], "or"), *dated]
		if self.columns == UNSENT_COLUMNS:
			return [*flow.column_filters(flow.SUBMITTED, negate=True), *dated]
		return [*flow.column_filters(*self.columns), *dated]


OPEN_COLUMNS = tuple(one for one in WORK_RANK if one not in (flow.DONE, flow.VOID))
CLOSED_COLUMNS = (flow.DONE, flow.VOID)
# Every column but the one that waits for a decision (`_queue_buckets`).
UNSENT_COLUMNS = tuple(one for one in WORK_RANK if one != flow.SUBMITTED)


def _open_where() -> list:
	"""The tasks still to be finished: not done and not void, or done with a fix asked."""
	return flow.or_fix_pending(["status", "not in", list(CLOSED_COLUMNS)])


def _done_where() -> list:
	return free_filter.joined(flow.column_filters(flow.DONE), "and")


def _buckets(sort: str) -> list[Bucket]:
	"""The parts of the list in the order `sort` ("due asc", "work desc"). `due`: every task with a deadline by it, then
	every task without one, in both directions. `work`: by `WORK_RANK` (`desc` turns the ranks around only), and in a rank
	as `due asc`. `open_first` (one direction): the open tasks, the board's own before the Lark rows, by deadline and then
	those without one; then the closed ones, the last done first. Every order ends with the name, so tasks of one deadline
	keep one order from page to page."""
	field, direction = sort.split()
	if field == "due":
		return [Bucket(None, True, f"deadline {direction}, name asc"), Bucket(None, False, "name asc")]
	if field == "open_first":
		return [
			Bucket(OPEN_COLUMNS, True, "is_legacy asc, deadline asc, name asc"),
			Bucket(OPEN_COLUMNS, False, "is_legacy asc, name asc"),
			Bucket(CLOSED_COLUMNS, None, "done_day desc, name desc"),
		]
	ranks = WORK_RANK if direction == "asc" else WORK_RANK[::-1]
	return [
		Bucket((column,), dated, "deadline asc, name asc" if dated else "name asc")
		for column in ranks
		for dated in (True, False)
	]


def _queue_buckets() -> list[Bucket]:
	"""The parts of a designer's queue (`board_grid.QUEUE`), in the order the grid gives it in memory: the tasks waiting for
	review after the rest, each part by deadline with the tasks that have none last."""
	return [
		Bucket(
			columns, dated, "deadline asc, is_legacy asc, name asc" if dated else "is_legacy asc, name asc"
		)
		for columns in (UNSENT_COLUMNS, (flow.SUBMITTED,))
		for dated in (True, False)
	]


def _bucket_rows(where: list, either: list, buckets: list[Bucket], start: int, length: int) -> dict:
	"""A page of the list whose order is that of `buckets`. Two grouped reads say how many tasks each part holds. The counts
	are not `_counts`, which cuts "Xong"."""
	every, undated = (_by_column(where + extra, either) for extra in ([], [["deadline", "is", "not set"]]))

	def size(bucket: Bucket) -> int:
		def held(counts: dict[str, int]) -> int:
			if bucket.columns is None:
				return sum(counts.values())
			return sum(counts.get(column, 0) for column in bucket.columns)

		if bucket.dated is None:
			return held(every)
		return held(every) - held(undated) if bucket.dated else held(undated)

	parts = [Part(bucket.filters(), bucket.order, size(bucket)) for bucket in buckets]
	return _part_rows(where, either, parts, start, length)


def _designer_rows(where: list, either: list, descending: bool, start: int, length: int) -> dict:
	"""A page of the list by the names of the designers as the reader reads them, each one's tasks by deadline, and the
	tasks nobody holds last in both directions. One grouped read says how many tasks each designer has."""
	held: dict[str, int] = {}
	for row in frappe.get_list(
		TASK,
		filters=_flat(where),
		or_filters=either,
		fields=["designer", {"COUNT": "*", "as": "total"}],
		group_by="designer",
		limit_page_length=0,
	):
		held[row.designer or ""] = held.get(row.designer or "", 0) + int(row.total)
	nobody = held.pop("", 0)
	users = sorted(held)
	shown = _people([{"designer": user} for user in users])
	names = {
		user: _fold(row["designer_name"] or row["designer"]) for user, row in zip(users, shown, strict=True)
	}
	order = "deadline asc, name asc"
	parts = [
		Part([["designer", "=", user]], order, held[user])
		for user in sorted(users, key=lambda user: (names[user], user), reverse=descending)
	]
	if nobody:
		parts.append(Part([["designer", "is", "not set"]], order, nobody))
	return _part_rows(where, either, parts, start, length)


class Part(NamedTuple):
	"""A part of an ordered list: what narrows the list to it, its own order and how many tasks it holds."""

	filters: list
	order: str
	holds: int


def _part_rows(where: list, either: list, parts: list[Part], start: int, length: int) -> dict:
	"""A page of the list made of `parts`, one after the other, read from the parts it falls in. Nothing is sorted in memory,
	so no row is out of reach however many there are (the grid's own sorts cut at `GRID_LEAN_MAX`)."""
	found, skip = [], start
	for part in parts:
		if skip >= part.holds:
			skip -= part.holds
			continue
		found += _part_read(where, either, part.filters, part.order, skip, length - len(found))
		skip = 0
		if len(found) >= length:
			break
	return {"rows": _cards(found), "total": sum(part.holds for part in parts)}


def _part_read(where: list, either: list, extra: list, order: str, start: int, length: int) -> list:
	"""The tasks of one part of the list, as read (`_cards` makes the cards)."""
	return frappe.get_list(
		TASK,
		filters=_flat(where + extra),
		or_filters=either,
		fields=ROW_FIELDS,
		order_by=order,
		limit_start=start,
		limit_page_length=length,
	)


def _first_card(where: list, either: list, sort: str) -> dict | None:
	"""The first row of the list in the order `sort`, or None: one row read from each part until one has any, nothing counted."""
	for bucket in _buckets(sort):
		if found := _part_read(where, either, bucket.filters(), bucket.order, 0, 1):
			return _cards(found)[0]
	return None


def _queue_of(sort) -> bool:
	"""Whether `sort` is the queue's order, in either direction."""
	order = board_grid.parse_sort(sort)
	return order is not None and order[0] == board_grid.QUEUE


def _queue_asked(sort, given: dict) -> bool:
	"""Whether the queue's order is asked for and allowed: only with `assigned` (a designer's own queue)."""
	return _queue_of(sort) and given.get("assigned") == "me"


# The rows the grid view reads in one answer when it asks for no more, and the most it may ask for.
GRID_PAGE = 100
GRID_MAX = 500
# The most rows a sorted, grouped or added-up read of the grid takes into memory. Past it the answer says `truncated`: its
# order, its groups and its sums are of the first rows by deadline, while `total` stays the true count.
GRID_LEAN_MAX = 5000
# The grid's own order, the order of the rows it reads to sort, group and add up, and the list's default order: the
# board's tasks first, then the tasks taken over from Lark, each part by deadline (MariaDB puts a task with none first).
# A sort the person picks ("deadline asc" too) orders every row by that alone.
GRID_ORDER = "is_legacy asc, deadline asc, name asc"
# What the grid reads of every row it sorts, groups or adds up: no cover, no brief, no names until a column needs them.
GRID_LEAN = [
	"name",
	"sku",
	"theme",
	"product",
	"quantity",
	"status",
	"designer",
	"deadline",
	"priority",
	"design_store",
	"work_type",
	"category",
	"requested_by",
	"requested_at",
	"done_day",
	"rounds_count",
	"points",
	"is_legacy",
	"fix_requested",
	"first_designer",
]


def _by_designer(given: dict) -> bool:
	"""Whether the filters narrow the tasks to a designer's own (`designer`, `assigned`): then a task listed under its
	current designer whose points are another's (`board_grid.credited`) adds none to the sums."""
	return bool(given.get("designer") or given.get("assigned"))


# A read, but the pages are sent as a POST like `column` (`useMutation`); the totals are a GET.
@frappe.whitelist(methods=["GET", "POST"])
def grid(
	filters: dict | str | None = None,
	sort: str | None = None,
	group: str | None = None,
	key: str | None = None,
	start: int = 0,
	page_length: int = GRID_PAGE,
) -> dict:
	"""The grid view, which sorts, groups and adds up in the server so no row of it is out of reach. Under the same
	filters and store scope as `rows`: `page_length` rows from `start`, by `sort` ("points desc"; a column of the grid)
	or by deadline, with `total` the rows there are, and the `editable` flags of each. With `group` (a field the grid
	groups by) and its `key`, the rows of that group; a group of tasks with none of the field has the key "". With no
	`page_length`, no rows but what the bar and the group headers show: `total`, `sums` of the rounds, the points of the
	done tasks and the orders (for a person who may read them), and `groups` with each one's tasks and points. At most
	`GRID_MAX` rows in one answer."""
	access.require(READ)
	given = _parse(filters)
	where, either = _where(given)
	if group not in (None, "") and group not in board_grid.GROUPS:
		frappe.throw(_("Bộ lọc không hợp lệ."))
	group = group or None
	order = board_grid.parse_sort(sort)
	if _queue_of(sort) and not _queue_asked(sort, given):
		order = None
	length = min(max(cint(page_length), 0), GRID_MAX)
	if not length:
		lean, truncated = _grid_lean(where, either, group, order)
		sold = None if access.is_partner(frappe.session.user) else _sales(row["sku"] for row in lean)
		found = board_grid.totals(lean, group, sold, _by_designer(given))
		if truncated:
			# The rounds and the points are of every task the filters match; the orders stay those of the rows read.
			found["sums"].update(_grid_sums(where, either, _by_designer(given)))
		return {
			**found,
			"total": _count(where, either) if truncated else found["total"],
			"truncated": truncated,
		}
	start = max(cint(start), 0)
	if order is None and group is None:
		# The plain grid: the database orders and cuts the page.
		found = frappe.get_list(
			TASK,
			filters=_flat(where),
			or_filters=either,
			fields=ROW_FIELDS,
			order_by=GRID_ORDER,
			limit_start=start,
			limit_page_length=length,
		)
		total = _count(where, either)
	else:
		lean, truncated = _grid_lean(where, either, group, order)
		if group:
			lean = [row for row in lean if board_grid.group_key(group, row) == (key or "")]
		names = [row.name for row in board_grid.ordered(lean, order)]
		total = len(names)
		found = _grid_rows(names[start : start + length])
		if truncated and not group:
			total = _count(where, either)
	# The flags are worked out before `_cards` hides a requester from a design partner, on the names the moves compare.
	cards = _cards(_editable(found))
	_show_mockups(given, cards)
	return {"rows": cards, "total": total}


# A read, light: the toolbar's total of the filters in force, in whichever view.
@frappe.whitelist(methods=["GET"])
def filter_totals(filters: dict | str | None = None, by_column: int = 0) -> dict:
	"""How many tasks the filters match and how many points their done tasks hold, the board's own tasks (`erp`) and the
	rows taken over from Lark (`lark`) apart: the two are paid by different books, so they are never added up. The source
	the filters leave out is None. The same filters and store scope as `grid`. A task is listed under its current designer, and
	its points go to the designer they are paid to (`board_grid.credited`): under a filter on a designer, the points of an
	order task whose fix was given to him are not his. With `by_column` the tasks are those the
	board's columns hold (no void task, the done ones as `_in_column` cuts them), so the total agrees with the board; else
	every task the filters match, as the list and the grid do. `lark_unmapped`, only when there are any, is the part of
	`lark` whose task has no ERP designer."""
	access.require(READ)
	if access.is_partner(frappe.session.user):
		# A design partner reads no total of the board: not of Lark, and not of the other partners' work.
		return {"erp": None, "lark": None}
	given = _parse(filters)
	where, either = _where(given)
	narrowed = _by_designer(given)
	legacy = given.get("legacy")
	lark_read = legacy in (None, "") or cint(legacy) == 1
	parts = (
		[[flow.or_fix_pending(["status", "not in", [flow.DONE, flow.VOID]])], _in_column(flow.DONE, given)]
		if cint(by_column)
		else [[]]
	)
	found = {0: {"tasks": 0, "points": 0}, 1: {"tasks": 0, "points": 0}}
	# The Lark rows with no ERP designer, whom the points of no designer's book pay: counted again apart, never subtracted.
	unmapped = {"tasks": 0, "points": 0}
	for part in parts:
		reads = ((False, []), (True, [["is_legacy", "=", 1], ["designer", "is", "not set"]]))
		for only_unmapped, extra in reads if lark_read else reads[:1]:
			for row in frappe.get_list(
				TASK,
				filters=_flat(where + part + extra),
				or_filters=either,
				fields=[
					"is_legacy",
					"status",
					"work_type",
					"designer",
					"first_designer",
					{"COUNT": "*", "as": "total"},
					{"SUM": "points", "as": "points"},
				],
				group_by="is_legacy, status, work_type, designer, first_designer",
				limit_page_length=0,
			):
				source = unmapped if only_unmapped else found[cint(row.is_legacy)]
				source["tasks"] += int(row.total)
				# A Lark row has no first designer and is no order task: `credited` leaves its points as they are.
				if row.status == flow.DONE and board_grid.credited(row, narrowed):
					source["points"] += flt(row.points)
	totals = {
		key: found[flag] if legacy in (None, "") or cint(legacy) == flag else None
		for key, flag in (("erp", 0), ("lark", 1))
	}
	# Told apart only when it says something: some of the Lark rows, not all of them.
	if totals["lark"] and unmapped["tasks"] and unmapped != totals["lark"]:
		totals["lark_unmapped"] = unmapped
	return totals


def _grid_sums(where: list, either: list, narrowed: bool = False) -> dict:
	"""The rounds and the points of the done tasks of every task the filters match, added up by the database: what the
	grid's bar says when there are more tasks than `_grid_lean` reads."""
	rows = frappe.get_list(
		TASK,
		filters=_flat(where),
		or_filters=either,
		fields=[
			"status",
			"work_type",
			"designer",
			"first_designer",
			{"SUM": "rounds_count", "as": "rounds"},
			{"SUM": "points", "as": "points"},
		],
		group_by="status, work_type, designer, first_designer",
		limit_page_length=0,
	)
	return {
		"rounds_count": sum(cint(row.rounds) for row in rows),
		"points": sum(
			flt(row.points) for row in rows if row.status == flow.DONE and board_grid.credited(row, narrowed)
		),
	}


def _grid_lean(
	where: list, either: list, group: str | None, order: tuple[str, bool] | None
) -> tuple[list[dict], bool]:
	"""The rows the filters match as the grid sorts, groups and adds up (`GRID_LEAN`), in `GRID_ORDER`, with beside each the
	names its group or sort column reads; at most `GRID_LEAN_MAX` of them, and whether there were more."""
	rows = frappe.get_list(
		TASK,
		filters=_flat(where),
		or_filters=either,
		fields=GRID_LEAN,
		order_by=GRID_ORDER,
		limit_page_length=GRID_LEAN_MAX + 1,
	)
	truncated = len(rows) > GRID_LEAN_MAX
	rows = rows[:GRID_LEAN_MAX]
	column = order[0] if order else None
	if group == "designer" or column in ("designer", "requested_by"):
		_people(rows)
	if "category" in (group, column):
		names = _category_names(rows)
		for row in rows:
			row["category_name"] = names.get(row.category)
	if column == "design_store":
		labels = {
			s.name: s.label for s in frappe.get_list(STORE, fields=["name", "label"], limit_page_length=0)
		}
		for row in rows:
			row["store_label"] = labels.get(row.design_store)
	if column == "sales":
		_with_sales(rows)
	if column == "status_since":
		since = _status_since([row.name for row in rows if not row.get("is_legacy")])
		for row in rows:
			row["status_since"] = since.get(row.name)
	return rows, truncated


def _grid_rows(names: list[str]) -> list[dict]:
	"""The rows of the grid for `names`, in their order."""
	if not names:
		return []
	found = {
		row.name: row
		for row in frappe.get_list(
			TASK, filters=[["name", "in", names]], fields=ROW_FIELDS, limit_page_length=0
		)
	}
	return [found[name] for name in names if name in found]


# The fields of the brief (`design_task.update`) that are a column of the grid; the request text, the links and the
# reference images are long or files, and change in the sheet.
GRID_BRIEF = ("category", "theme", "quantity", "deadline")


def _lock(row, move: str, may: bool) -> str | None:
	"""Why the person may not take `move` on a grid row, as a code the grid explains, the first that holds: a Lark row
	(`legacy`), a task done or voided (`closed`), a status the move does not start from (`status`), or a person the move
	is not for (`role`; `_editable` says `store` for one who takes it on the tasks of other stores); None when they may."""
	if row.is_legacy:
		return "legacy"
	if row.status in (flow.DONE, flow.VOID):
		return "closed"
	if row.status not in flow.MOVES[move][0]:
		return "status"
	return None if may else "role"


def _editable(rows: list[dict]) -> list[dict]:
	"""Adds to each row of the grid `editable`: whether the person may change its priority, give it to a designer
	(`assign`), change its brief (`update`) and each field of the brief the grid shows (`GRID_BRIEF`), or its category
	(`rescore`, in more statuses than the brief), by the rules the
	sheet's `_actions` and the moves enforce, so the grid offers an edit only where the server takes it; and `locked`,
	the reason code of each of them it may not (`_lock`). Roles and internal stores are read once."""
	user = frappe.session.user
	manage = access.allows(FEATURE_OF["assign"], user) and access.allows(FEATURE_OF["update"], user)
	# `assign` and `update` share one feature (`design.task.manage`), so one refuser answers for both.
	refused = design_requester.refuser(FEATURE_OF["assign"], user) if manage else None
	score = access.allows(FEATURE_OF["change_category"], user)
	score_refused = design_requester.refuser(FEATURE_OF["change_category"], user) if score else None
	for row in rows:
		own = bool(refused) and not refused(row.design_store, row.requested_by)
		# One who manages tasks somewhere is refused this one for its store (`store`); one who does nowhere, for their role.
		theirs = lambda lock: "store" if lock == "role" and manage else lock  # noqa: E731
		locks = {
			"priority": _lock(row, "priority", design_task.may_set_priority(row, user)),
			"assign": theirs(_lock(row, "assign", own)),
			"update": theirs(_lock(row, "update", own)),
		}
		locks.update(dict.fromkeys(GRID_BRIEF, locks["update"]))
		# `rescore`: the Creative Lead's change of the category, in every status but a done or voided task's (the sheet
		# changes a done one, with a reason).
		own_points = bool(score_refused) and not score_refused(row.design_store, row.requested_by)
		held = _lock(row, "change_category", own_points)
		# A done task is changed in its sheet, with a reason: the cell says so instead of "closed".
		if (
			held == "closed"
			and row.status == flow.DONE
			and own_points
			and row.done_day
			and not design_points.fence(design_points.month_of(row.done_day))
		):
			held = "sheet"
		locks["rescore"] = "store" if held == "role" and score else held
		row["editable"] = {key: lock is None for key, lock in locks.items()}
		row["locked"] = {key: lock for key, lock in locks.items() if lock}
	return rows


@frappe.whitelist(methods=["GET"])
def palette(q: str | None = None) -> list[dict]:
	"""The Ctrl+K rows for the text `q`, as the Workspace draws them (`space.json` names this method): the board's
	tasks whose SKU starts with `q`, the tasks taken over from Lark, and the task whose whole id `q` is, each a row
	`{id, label, group, target, badge, detail}` that opens the task on the board. Every task is read as `rows` reads
	it (`_where` and `frappe.get_list`), so a person is offered only the tasks of their stores, and the id of a task
	of another store answers as one that does not exist."""
	access.require(READ)
	# A text of any other type is refused by the type hint, before this body runs.
	text = (q or "").strip()
	# No SKU is longer than the cap, so a longer text finds nothing: it is not read as a pattern.
	if not text or len(text) > PALETTE_TEXT_MAX:
		return []
	found = []
	for group, legacy in (("tasks", 0), ("lark", 1)):
		where, either = _where({"q": text, "legacy": legacy})
		found += [
			(group, task)
			for task in frappe.get_list(
				TASK,
				filters=where,
				or_filters=either,
				fields=PALETTE_FIELDS,
				order_by="sku asc, name asc",
				limit_page_length=PALETTE_LIMIT,
			)
		]
	if TASK_ID.fullmatch(text):
		found += [
			("id", task)
			for task in frappe.get_list(
				TASK, filters={"name": text}, fields=PALETTE_FIELDS, limit_page_length=1
			)
		]
	return _palette_rows(found)


@frappe.whitelist(methods=["GET"])
def suggest(field: str, filters: dict | str | None = None) -> list[dict]:
	"""What a search box of the board offers while a person types, under every other filter of the board: for `theme`,
	the themes that hold the typed text with how many tasks carry each, the most used first; for `q`, the newest tasks
	whose SKU starts with it. At most `SUGGEST` rows, none for an empty text."""
	access.require(READ)
	if field not in ("theme", "q"):
		frappe.throw(_("Bộ lọc không hợp lệ."))
	given = _parse(filters)
	text = given.get(field)
	if not isinstance(text, str) or not text.strip():
		return []
	where, either = _where(given)
	# A void task is on no column; the rest as the board (or, with `all_done`, the list) shows them.
	where.append(["status", "!=", flow.VOID])
	if field == "q":
		found = frappe.get_list(
			TASK,
			filters=_flat(where),
			or_filters=either,
			# `fix_requested`: a done order task with a fix asked reads "Cần sửa" (`flow.column_of`).
			fields=["name", "sku", "theme", "status", "fix_requested", "is_legacy"],
			order_by="creation desc, name desc",
			limit_page_length=SUGGEST,
		)
		return [dict(row) for row in found]
	# The count is what a pick shows: the open columns, and done ones as the done column holds them.
	totals: dict[str, int] = {}
	for part in ([flow.or_fix_pending(["status", "!=", flow.DONE])], _in_column(flow.DONE, given)):
		for row in frappe.get_list(
			TASK,
			filters=_flat(where + part),
			or_filters=either,
			fields=["theme", {"COUNT": "*", "as": "total"}],
			group_by="theme",
			limit_page_length=SUGGEST_THEMES_READ,
		):
			if row.theme:
				totals[row.theme] = totals.get(row.theme, 0) + int(row.total)
	ranked = sorted(totals.items(), key=lambda item: (-item[1], item[0]))
	return [{"theme": theme, "count": count} for theme, count in ranked[:SUGGEST]]


def _palette_rows(found: list[tuple[str, dict]]) -> list[dict]:
	"""The rows of `palette` for the tasks `found`, each with the group it was found in: the label of its store and
	the name of its category beside the id, and the way to open it."""
	stores, categories = {}, {}
	if found:
		stores = {
			s.name: s.label
			for s in frappe.get_list(
				STORE,
				filters={
					"name": ["in", sorted({task.design_store for _, task in found if task.design_store})]
				},
				fields=["name", "label"],
				limit_page_length=0,
			)
		}
		categories = {
			c.name: c.category_name
			for c in frappe.get_list(
				CATEGORY,
				filters={"name": ["in", sorted({task.category for _, task in found if task.category})]},
				fields=["name", "category_name"],
				limit_page_length=0,
			)
		}
	rows = []
	for group, task in found:
		status, tone = PALETTE_STATUS.get(task.status, (task.status, "neutral"))
		detail = " · ".join(
			part
			for part in (
				stores.get(task.design_store) or task.design_store,
				PALETTE_WORK_TYPES.get(task.work_type, task.work_type),
				categories.get(task.category),
			)
			if part
		)
		sku = task.sku or "Chưa có SKU"
		row = {
			"id": task.name,
			"label": sku,
			"group": PALETTE_GROUPS[group],
			"target": {"to": f"/design/board?task={quote(task.name, safe='')}"},
			"badge": {"text": status, "tone": tone},
			"detail": detail,
		}
		if group == "id":
			# Not the id of the row of the same task found by its SKU: the palette tells its rows apart by it.
			row |= {
				"id": f"id:{task.name}",
				"label": f"Mở task mã {task.name}",
				"detail": f"{sku} · {detail}",
			}
		rows.append(row)
	return rows


RELATED = ("parent", "revisions", "siblings", "replaces", "replaced_by")


def _related(doc) -> dict:
	"""The tasks around this one that the person sees: its parent and revisions, the tasks of the SKUs that share its
	design code, the task it replaces and the one that replaced it."""

	def tasks(filters) -> list:
		return frappe.get_list(
			TASK,
			filters=filters,
			fields=["name", "sku", "status"],
			order_by="creation asc",
			limit_page_length=50,
		)

	siblings: list = []
	if doc.sku_ref:
		root = frappe.db.get_value(SKU, doc.sku_ref, "sibling_of") or doc.sku_ref
		codes = frappe.get_list(
			SKU,
			filters=[["name", "!=", doc.sku_ref]],
			or_filters=[["name", "=", root], ["sibling_of", "=", root]],
			pluck="name",
			limit_page_length=50,
		)
		siblings = tasks([["sku_ref", "in", codes]]) if codes else []
	return {
		"parent": tasks([["name", "=", doc.revision_of]]) if doc.revision_of else [],
		"revisions": tasks([["revision_of", "=", doc.name]]),
		"siblings": siblings,
		"replaces": tasks([["name", "=", doc.replaces]]) if doc.replaces else [],
		"replaced_by": tasks([["replaces", "=", doc.name]]),
	}


def _points_problem(doc) -> str | None:
	"""Why the points of this done task may not be re-scored or locked, as `design_points` refuses it."""
	if not doc.done_day:
		return NOT_NOW
	if doc.points_status != "open":
		return POINTS_LOCKED
	# A closed month has locked every task of it, so the points status already says so.
	return design_points.fence(design_points.month_of(doc.done_day))


def _withdrawal_problem(doc, sku_active: bool) -> str | None:
	"""Why the approval of this done task may not be taken back, as `design_task.withdraw_approval` refuses it."""
	if doc.work_type not in design_task.WORK_TYPES or not doc.done_day:
		return NOT_NOW
	if not sku_active:
		return SKU_VOID
	month = design_points.month_of(doc.done_day)
	# A month Lark paid has no ERP points (`design_task.withdraw_approval`); an ERP month refuses once closed.
	if not design_points.fence(month) and frappe.db.get_value(MONTH, month, "status") == "closed":
		return design_task.MONTH_CLOSED.format(month)
	if doc.points_status == "locked" and not access.allows("design.points.manage"):
		return design_task.POINTS_LOCKED
	return None


def _sibling_problem(doc, sku) -> str | None:
	"""Why no task of another product may take the design code of this one, as `design_task.create` refuses it."""
	if doc.status == flow.VOID or not sku:
		return NOT_NOW
	if sku.status != "active":
		return SKU_VOID
	if not sku.design_code:
		return "SKU này không có mã design."
	if frappe.db.get_value(STORE, doc.design_store, "status") != "live":
		return "Store này chưa dùng bảng thiết kế trên ERP."
	return None


def _actions(doc, facts: dict | None = None) -> dict:
	"""Each move with whether the person may take it now, and the reason when not. `facts` are the order item of an
	order task (`design_order.line_facts`): a Fulfillment person who reads its line may void it, whatever the board's
	features say."""
	user = frappe.session.user
	order = doc.work_type == "order" and not doc.is_legacy
	fulfillment = order and design_order.holds(facts)

	def not_now(action: str) -> bool:
		if action == "cancel_fix" or (action == "assign" and doc.status == flow.DONE):
			# A done order task is given to another designer only while a fix is asked of it, as it is taken back.
			return not (order and doc.status == flow.DONE and cint(doc.fix_requested))
		if action in ("edit_submission", "recall_submission"):
			return doc.status != flow.SUBMITTED or not doc.rounds or bool(doc.rounds[-1].decision)
		if order and action == "submit":
			# The designer of an order task submits from in progress, and again from done while a fix is asked.
			return doc.status not in flow.MOVES["submit_order"][0] or (doc.status == flow.DONE) != bool(
				cint(doc.fix_requested)
			)
		return action in flow.MOVES and not flow.may_move(action, doc.status, doc.paused_from)

	last = doc.rounds[-1].designer if doc.rounds else None
	sku = (
		frappe.db.get_value(SKU, doc.sku_ref, ["status", "design_code"], as_dict=True)
		if doc.sku_ref
		else None
	)
	sku_active = bool(sku) and sku.status == "active"
	pause_right = design_task._pause_right(doc, user)
	found = {}
	for action, feature in FEATURE_OF.items():
		reason = None
		if action == "withdraw_approval":
			feature = design_task.withdraw_feature(doc, user) or feature
		via_fulfillment = (
			fulfillment and action in ("void", "cancel_fix") and not access.allows(feature, user)
		)
		if order and action in design_order.REFUSED:
			reason = design_order.NOT_FOR_ORDER
		elif action in ("pause", "resume") and pause_right == "holder":
			# The designer who holds the task, without the right to manage it.
			if not_now(action):
				reason = NOT_NOW
			elif action == "resume" and design_task.paused_by(doc) != user:
				reason = design_task.PAUSED_BY_ANOTHER
		elif not via_fulfillment and not access.allows(feature, user):
			reason = NO_RIGHT
		elif not via_fulfillment and design_requester.not_theirs(feature, doc, user):
			reason = "Chỉ người yêu cầu task này làm được."
		elif action == "assign" and doc.status == flow.DONE and not design_requester.is_creative_lead(user):
			reason = NO_RIGHT
		elif doc.is_legacy and not (action == "annotate" and doc.status == flow.DONE):
			reason = READ_ONLY
		elif not_now(action):
			reason = NOT_NOW
		elif action == "claim" and (problem := flow.claim_problem(doc.work_type, doc.designer, user)):
			reason = problem
		elif action == "unclaim" and doc.designer != user:
			reason = "Chỉ designer đang giữ task mới trả lại được."
		elif action == "unclaim" and cint(doc.rounds_count):
			reason = "Đã gửi kết quả, không trả lại việc được."
		elif action == "submit" and doc.designer != user:
			reason = "Chỉ designer của task mới gửi kết quả được."
		elif action == "edit_submission" and doc.designer != user:
			reason = "Chỉ designer của task mới sửa kết quả được."
		elif action == "recall_submission" and doc.designer != user:
			reason = RECALL_NOT_DESIGNER
		elif action in ("approve", "return") and last == user:
			reason = "Không tự duyệt kết quả mình gửi."
		elif action == "priority" and not design_task.may_set_priority(doc, user):
			reason = NOT_REQUESTER
		elif action == "withdraw_approval":
			reason = _withdrawal_problem(doc, sku_active)
		elif action == "revise" and (doc.status != flow.DONE or not sku_active):
			reason = NOT_NOW if doc.status != flow.DONE else SKU_VOID
		elif action == "lock_points" or (action == "change_category" and doc.status == flow.DONE):
			reason = _points_problem(doc)
		elif action == "sibling":
			reason = _sibling_problem(doc, sku)
		found[action] = {"allowed": reason is None, "reason": _(reason) if reason else None}
	return found


# What a person who reads an order task only as a Fulfillment person is not told (`task`): the points and the sales of a task
# are the board's.
LEAN_FIELDS = {
	"points": None,
	"points_status": None,
	"has_sales": 0,
	"has_sales_at": None,
	"has_sales_by": None,
	"note": None,
}


def _reads(doc) -> bool:
	"""Whether the board lets the person read the task."""
	return access.allows(READ) and frappe.has_permission(TASK, "read", doc=doc)


def _reader(doc) -> tuple[bool, dict | None]:
	"""How the person reads the sheet of `doc`: whether only as Fulfillment (`lean`), and the order item of an order task,
	read live from vet_erp for who may see it (the brief is the customer's and is never stored on the task). A person the
	board does not let read the task, with the Fulfillment feature and the line of an order task, is shown that task and
	no other, with no more of it than they asked the board for; anyone else is refused."""
	lean = not _reads(doc)
	facts = design_order.line_facts(doc)
	if lean and not design_order.holds(facts):
		raise frappe.PermissionError
	return lean, facts


def _may_see_mockup(doc) -> bool:
	"""Whether `_reader` would let the person in, asked without its lock: vet_erp locks the tasks of a design to show the
	item of a line (`order_line_sheet`), and a page of an order opens one picture per line. `order_numbers_of_tasks`
	answers for a line exactly when that sheet would, and locks nothing."""
	if _reads(doc):
		return True
	if doc.work_type != design_order.ORDER or not doc.order_line or not access.allows(FULFILLMENT):
		return False
	pair = (doc.order_line, doc.placement)
	return pair in erp_design.order_numbers_of_tasks([pair])


@frappe.whitelist(methods=["GET"])
def mockup(task: str) -> Response:
	"""The first mockup of the newest round of `task` as a picture: its thumbnail, or the file itself while there is none.
	The page of an order shows it by this address, so who may see it is asked at every opening, an unchanged picture
	(304) included. Whatever is missing, the task, the right, the mockup or its bytes, is the same refusal; an older
	round is never looked at."""
	if not isinstance(task, str) or not frappe.db.exists(TASK, task):
		raise frappe.PermissionError
	doc = frappe.get_doc(TASK, task)
	if not _may_see_mockup(doc):
		raise frappe.PermissionError
	files = frappe.db.get_value(
		ROUND,
		{"parent": doc.name, "parenttype": TASK, "round_no": cint(doc.rounds_count)},
		design_task.MOCKUP,
	)
	url = (files or "").split("\n")[0]
	# The File of the mockup itself: another File may share its URL, being an upload of the same bytes.
	name = url.startswith(design_task.PRIVATE_FILES) and frappe.db.get_value(
		"File",
		{
			"attached_to_doctype": TASK,
			"attached_to_name": doc.name,
			"attached_to_field": design_task.MOCKUP,
			"file_url": url,
			"is_private": 1,
			"is_folder": 0,
		},
	)
	if not name:
		raise frappe.PermissionError
	file = frappe.get_doc("File", name)
	base = thumbs.public_base()
	# The last read of the database is above: what follows may wait for the bucket.
	digest = file.content_hash
	tags = {kind: f"{digest}-{kind}" for kind in (task_cover.THUMB, "file")} if digest else {}
	request = getattr(frappe.local, "request", None)
	for tag in tags.values():
		if request and request.if_none_match.contains_weak(tag):
			return _picture(tag, status=304)
	if (
		base
		and digest
		and (small := task_cover.read_thumb(thumbs.url_for(base, task_cover.thumb_key(digest))))
	):
		return _picture(tags[task_cover.THUMB], small, task_cover.CONTENT_TYPE)
	try:
		content = file.get_content(encodings=[])
		with Image.open(io.BytesIO(content), formats=design_task.MOCKUP_FORMATS) as image:
			kind = design_task.MOCKUP_TYPES.get(image.format)
	except (*task_cover.UNREADABLE, StorageUnavailable):
		kind = None
	if not kind:
		raise frappe.PermissionError
	return _picture(tags.get("file"), content, kind)


@frappe.whitelist(methods=["GET"])
def brief_picture(task: str, v: str | None = None) -> Response:
	"""The small copy of the reference picture the card of `task` shows (`brief_image`), for who may read the task: asked at
	every opening, an unchanged picture (304) included, for which the content is not read. Whatever is missing is the same
	refusal. The task alone decides what is answered: `v`, the version, only makes the card load again when it changes."""
	if not isinstance(task, str) or not frappe.db.exists(TASK, task):
		raise frappe.PermissionError
	doc = frappe.get_doc(TASK, task)
	copy = brief_image.copy_of(doc) if _reads(doc) else None
	if not copy:
		raise frappe.PermissionError
	tag = f"{copy.content_hash}-brief" if copy.content_hash else None
	request = getattr(frappe.local, "request", None)
	if tag and request and request.if_none_match.contains_weak(tag):
		return _picture(tag, status=304)
	content = brief_image.content_of(task)
	if not content:
		raise frappe.PermissionError
	return _picture(tag, content, task_cover.CONTENT_TYPE)


def _picture(
	tag: str | None, content: bytes | None = None, kind: str | None = None, status: int = 200
) -> Response:
	"""The answer of `mockup` and `brief_picture`: kept by the browser of the person only, which asks again before it shows it."""
	answer = Response(content, status=status, content_type=kind)
	if not kind:
		answer.headers.pop("Content-Type", None)
	answer.headers["Cache-Control"] = "private, no-cache"
	answer.headers["X-Content-Type-Options"] = "nosniff"
	answer.headers["Content-Disposition"] = "inline"
	if tag:
		answer.set_etag(tag)
	return answer


# A read, but the drag of a card reads it as a POST (`useMutation`), like `changed`.
@frappe.whitelist(methods=["GET", "POST"])
def task(name: str) -> dict:
	if not isinstance(name, str) or not frappe.db.exists(TASK, name):
		raise frappe.PermissionError
	doc = frappe.get_doc(TASK, name)
	lean, facts = _reader(doc)
	doc.apply_fieldlevel_read_permissions()
	# The cover is the board card's (`_cards`): never its object key here.
	hidden = (
		"rounds",
		"events",
		"cover_thumb",
		"cover_source",
		"brief_picture_version",
		"brief_picture_withheld",
		"order_key",
		"original_deadline",
		"has_mockup",
	)
	fields = {k: v for k, v in doc.as_dict(no_default_fields=True).items() if k not in hidden}
	fields["name"] = doc.name
	fields["brief_shape"] = brief_shape(fields.get("brief_shape"))
	# An order task's category the designer's submit no longer overrides (`design_order.category_locked`).
	fields["category_locked"] = doc.work_type == design_order.ORDER and design_order.category_locked(doc)
	fields["due_soon"] = due_soon(doc, get_datetime(doc.deadline) if doc.deadline else None, now_datetime())
	if lean:
		fields.update(LEAN_FIELDS)
	else:
		_with_sales([fields])
	# Files on the task are the brief's images, the rounds' results and mockups, and the files copied from Lark (by
	# column); the brief's are the rest.
	results = {url for r in doc.rounds for url in (r.result_files or "").split("\n")}
	attached = frappe.get_all(
		"File",
		filters={"attached_to_doctype": TASK, "attached_to_name": doc.name},
		fields=["file_url", "file_name", "attached_to_field"],
		order_by="creation asc",
	)
	lark = {
		field: [{"url": f.file_url, "name": f.file_name} for f in attached if f.attached_to_field == field]
		for field in LARK_LABELS
	}
	return {
		"task": _people([fields])[0],
		"reference_files": [
			f.file_url
			for f in attached
			if f.file_url
			and f.file_url not in results
			and f.attached_to_field not in (*LARK_LABELS, design_task.REMOVED_RESULT, design_task.MOCKUP)
		],
		"lark_files": [
			{"field": field, "label": label, "files": lark[field]}
			for field, label in LARK_LABELS.items()
			if lark[field]
		],
		# `file_check` stays None until the job of `file_check` has read the round's images.
		"rounds": _lean_rounds(doc) if lean else _rounds(doc),
		"comments": [] if lean else _comments(doc),
		"events": _people(
			[
				{
					"idx": e.idx,
					"event": e.event,
					"at": e.at,
					# A person who sees only the file of the task sees no one else's name or words in its history.
					"by_user": e.by_user if not lean or e.by_user == doc.designer else None,
					"note": None if lean else e.note,
				}
				for e in doc.events
			]
		),
		"related": {key: [] for key in RELATED} if lean else _related(doc),
		"actions": _actions(doc, facts),
		"order": facts,
	}


def _mockups(row) -> list[str]:
	"""The private URLs of the mockups of a round, in the order they were sent."""
	return (row.mockup_files or "").splitlines()


def _lean_rounds(doc) -> list[dict]:
	"""The rounds of the task as its file: who handed it in, when, the files and the mockups; no decision, check or pin."""
	return _people(
		[
			{
				**dict.fromkeys(ROUND_FIELDS),
				**{
					k: r.get(k)
					for k in ("round_no", "designer", "submitted_at", "result_files", "edits", "edited_at")
				},
				"mockups": _mockups(r),
				"pins": [],
				"thumbs": {},
			}
			for r in doc.rounds
		]
	)


def _rounds(doc) -> list[dict]:
	"""The rounds of the task, each with its pins (`design_pins`) in the order they were added; `mine` is a pin of the
	person. The task's read was checked, which is what the store register asks of a pin."""
	rounds = [
		{
			**{k: r.get(k) for k in ROUND_FIELDS},
			"file_check": _file_check(r.file_check),
			"mockups": _mockups(r),
		}
		for r in doc.rounds
	]
	pins = frappe.get_all(
		PIN,
		filters={"task": doc.name},
		fields=["name", "round_no", "file_url", "x", "y", "note", "author", "creation", "resolved_at"],
		order_by="creation asc, name asc",
	)
	partner = access.is_partner(frappe.session.user)
	for pin in pins:
		pin["mine"] = int(pin.author == frappe.session.user)
		# A note is free text: to a partner a user id in it names nobody, rather than being looked up by `_people`,
		# which would tell them whether that user exists and their name.
		if partner:
			pin["note"] = USER_ID.sub("?", pin.note)
	_people([*rounds, *pins])
	thumb_urls = _thumbs(doc)
	for row in rounds:
		row["pins"] = [pin for pin in pins if pin.round_no == row["round_no"]]
		# The images before the latest edit too: the sheet shows them on "Xem bản trước khi sửa".
		shown = f"{row['result_files'] or ''}\n{row['previous_files'] or ''}".split("\n")
		row["thumbs"] = {url: thumb_urls[url] for url in shown if url in thumb_urls}
	return rounds


def _comments(doc) -> list[dict]:
	"""The comments of the task, newest last, each with the round it was written in and its author's name: never the
	author's user id (their e-mail) or a part of it. The task's read was checked, which is what the store register asks
	of a comment. To a partner a user id in the text names nobody."""
	rows = frappe.get_all(
		COMMENT,
		filters={"task": doc.name},
		fields=["name", "round_no", "author", "body", "creation"],
		order_by="creation asc, name asc",
	)
	if not rows:
		return []
	people = {
		u.name: name_of(u)
		for u in frappe.get_all(
			"User",
			filters={"name": ["in", sorted({row.author for row in rows})]},
			fields=["name", "full_name", "email"],
		)
	}
	partner = access.is_partner(frappe.session.user)
	return [
		{
			"name": row.name,
			"round_no": row.round_no,
			"author_name": people.get(row.author, NO_NAME),
			"body": USER_ID.sub("?", row.body) if partner else row.body,
			"creation": row.creation,
		}
		for row in rows
	]


def _thumbs(doc) -> dict[str, str]:
	"""Result image URL (of a round now, or before its latest edit) -> the public URL of its thumbnail
	(`task_cover.make_thumbs`), named from the File's digest. One not made yet answers 404 and the sheet shows the
	original; none on a site without the preview bucket."""
	base = thumbs.public_base()
	urls = [
		url
		for r in doc.rounds
		for url in f"{r.result_files or ''}\n{r.previous_files or ''}".split("\n")
		if task_cover._is_image(url)
	]
	if not base or not urls:
		return {}
	files = frappe.get_all(
		"File",
		filters={"attached_to_doctype": TASK, "attached_to_name": doc.name, "file_url": ["in", urls]},
		fields=["file_url", "content_hash", "attached_to_field"],
	)
	return {
		f.file_url: thumbs.url_for(base, task_cover.thumb_key(f.content_hash))
		for f in files
		if f.content_hash and f.attached_to_field != design_task.MOCKUP
	}


def _file_check(value: str | None) -> list | None:
	"""The check of a round's images (`file_check`); None before it ran, and for a value that is not JSON, so one bad row
	does not break the sheet."""
	try:
		return json.loads(value) if value else None
	except json.JSONDecodeError:
		return None


def _fold(text: str) -> str:
	"""A text as a person typing without Vietnamese marks would write it: no marks, `đ` as `d`, lower case."""
	plain = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
	return " ".join(plain.replace("đ", "d").replace("Đ", "D").lower().split())


def _alike(typed: str, theme: str) -> bool:
	"""Two folded themes that may name the same work: one holds the other, or they share at least two words and more
	than half the words of the shorter one."""
	if typed in theme or theme in typed:
		return True
	a, b = set(re.findall(r"\w+", typed)), set(re.findall(r"\w+", theme))
	shared = len(a & b)
	return shared >= 2 and shared * 2 > min(len(a), len(b))


@frappe.whitelist(methods=["GET"])
def duplicates(design_store: str, category: str, theme: str | None = None) -> list[dict]:
	"""Up to `DUPLICATE_LIMIT` tasks of the store and category made in the last `DUPLICATE_DAYS` days that are not
	voided, newest first, that may be the same work as a brief about to be created. With a theme, only tasks whose theme
	is alike (`_alike`), ignoring case and Vietnamese marks. Tasks taken over from Lark are left out: their
	creation day is the day of the import. A store the person may not see answers as one that does not exist."""
	access.require("design.task.create")
	if not frappe.db.exists(STORE, design_store) or not frappe.has_permission(STORE, "read", design_store):
		raise frappe.PermissionError
	key = _fold((theme or "")[: design_task.THEME_LENGTH])
	found = frappe.get_list(
		TASK,
		filters=[
			["design_store", "=", design_store],
			["category", "=", category],
			["is_legacy", "=", 0],
			["status", "!=", flow.VOID],
			["creation", ">=", now_datetime() - timedelta(days=DUPLICATE_DAYS)],
		],
		fields=["name", "sku", "theme", "status", "designer", "creation"],
		order_by="creation desc, name desc",
		limit_page_length=DUPLICATE_SCAN if key else DUPLICATE_LIMIT,
	)
	if key:
		found = [row for row in found if (own := _fold(row.theme or "")) and _alike(key, own)]
	return [
		{field: row[field] for field in ("name", "sku", "theme", "status", "designer_name", "creation")}
		for row in _people(found[:DUPLICATE_LIMIT])
	]
