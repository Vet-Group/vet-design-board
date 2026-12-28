"""The design tasks of order items: Fulfillment gives the missing print file of a placement of an order item to the board,
a designer submits one file, and vet_erp puts it in use in the same transaction.

- The three functions registered in `vet_contract.py` (`ORDER_DESIGN_OPEN`, `ORDER_DESIGN_TASKS`, `ORDER_DESIGN_FIX`) are
  the only way vet_erp reaches these tasks. None is whitelisted: vet_erp checked the feature and the line of the person
  before it calls, as the session user.
- A task is one per design and placement (`order_key`, unique, kept while the task waits for its file or for a fix), shared
  by every order line that prints it, of work type `order` ("Trả đơn"), with no SKU of its own. It holds the line it
  was made from, the design, the placement and the reason and note of the ask. The customer's brief is never copied: the
  sheet reads it live from vet_erp (`line_facts`); the task keeps only its shape (`brief_shape`: the names of the fields
  shown, never a value) for a designer who has not claimed it yet.
- The designer picks the category as they claim the task (`order_category`, of the kind `ORDER_KIND`) and may change it
  until the first submit, which scores the task by it; a category the Creative Lead chose (`category_locked`) is kept
  by the claim and the submit, and a different pick is refused.
- The file is handed in one of two ways: the one print file, which vet_erp takes in, or a preview image with one link to
  the print file on the NAS, which leaves the order as it is (`of_designs` gives the link, `result_link`). A placement
  whose latest done task was handed in as a link gets no new task (`open_for_line` answers that one): Fulfillment asks
  for a fix of it instead.
- `submit_order` is the designer's submit: `take_in_board_file` of vet_erp runs first, since vet_erp asks `of_designs`
  for an open task of the session user, and the task is made done after it, in one savepoint, so a refusal of vet_erp
  rolls the whole submit back. The points are written once, by the first submit that is taken in; a fix round
  (`request_fix`, which keeps the task done with `fix_requested`, puts its key back and gives it a new 24 h deadline, keeping the old one in `original_deadline` for the stats)
  changes no points; `cancel_fix` takes a pending fix back, again with no change of points; `design_task.assign` gives
  a pending fix to another designer (a Creative Lead does), who then answers it: the points stay with the designer who
  first handed the task in (`first_designer`, `core.design_points.points_owner`) and the deadline is not reset. A task with a pending fix
  is open work: the board puts it in "Cần sửa" (`flow.column_of`) and the reminder counts it.
- `of_designs` only reads, with `for update` (as `_held`), so what vet_erp decides under the lock of the design row sees
  every committed task; a page that decides nothing asks with `lock=False` and waits for nobody. Nobody approves an order task: there is no `submitted` state.
"""

import json
import mimetypes
from urllib.parse import quote, urlsplit

import frappe
from frappe import _
from frappe.utils import cint, now_datetime
from vet_erp.contract import access
from vet_erp.contract import design as erp_design
from vet_erp.contract.ops import log_error_without_locals, traceback_without_message

from vet_design_board import design_board_hooks, design_task, design_task_notice
from vet_design_board.core import design_order as rules
from vet_design_board.core import design_points
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import CATEGORY, EVENT, FULFILLMENT, ORDER_LINE, ROUND, STORE, TASK

ORDER = "order"
SAVEPOINT = "order_task_submit"
# What no order task does: nobody decides it, it has no SKU of its own and is not a base for a sibling.
REFUSED = (
	"approve",
	"return",
	"edit_submission",
	"recall_submission",
	"withdraw_approval",
	"revise",
	"void_sku",
	"sibling",
)
NOT_FOR_ORDER = "Task trả đơn không dùng thao tác này."
NO_FILE = "Task trả đơn nhận đúng một file in (PNG, JPG hoặc PDF), hoặc một ảnh xem trước (PNG, JPG, WEBP) kèm một link NAS."
NOT_PREVIEW = "Ảnh xem trước phải là PNG, JPG hoặc WEBP."
ORDER_KIND = rules.ORDER_KIND
MOCKUP_PATH = "/api/method/vet_design_board.screens.design_board.mockup"
LINK_ON_FILE = "Task này đã có file trong đơn, hãy gửi file in đã sửa."
NO_CATEGORY = "Chọn loại thiết kế trước khi nhận."
NO_CATEGORY_SUBMIT = "Chọn loại thiết kế trước khi gửi kết quả."
NOT_ORDER_CATEGORY = "Loại thiết kế này không dùng cho task trả đơn."
CATEGORY_CHOSEN = "Creative Lead đã chọn loại thiết kế cho task này, tải lại để xem."
PREVIEW_TYPES = frozenset({"image/png", "image/jpeg", "image/webp"})
# The event of the history for what became of the file of a submit.
EVENT_OF = {"taken_in": "file_taken_in", "waits": "file_waits", "link": "file_linked"}
SAME_FILE = "File này giống hệt file đang dùng trong đơn, hãy gửi file đã sửa."
# What the bell of the requester says for each answer of `take_in_board_file` (`design_task_notice.TOLD`). A file that waits
# for approval rings nobody here: vet_erp tells the person who approves it.
BELL_OF = {
	"taken_in": "submit_order",
	"duplicate": "submit_order_same",
	"kept_existing": "submit_order_kept",
	"link": "submit_order_link",
}


def _route(name: str) -> str:
	return design_board_hooks.task_link(name)


def _held(key: str):
	"""The task that holds `key`, read with a lock: a task another connection committed is seen, which the snapshot of
	this one does not show."""
	rows = frappe.db.sql(
		"select name, status from `tabVET Design Task` where order_key = %s for update", key, as_dict=True
	)
	return rows[0] if rows else None


def line_route(line: str) -> str:
	"""Where the bell opens an order item (`NOTICE_SUBJECTS`): the page of its order in Fulfillment."""
	order = frappe.db.get_value(ORDER_LINE, line, "order")
	return f"/fulfillment/orders/{quote(order, safe='')}" if order else "/fulfillment/orders"


def order_category(name) -> frappe._dict:
	"""The active category of the order kind (`rules.is_order_kind`) named `name`, with its points; refused otherwise."""
	if not name:
		frappe.throw(_(NO_CATEGORY))
	cat = (
		frappe.db.get_value(
			CATEGORY, name, ["name", "category_name", "points", "active", "design_kind"], as_dict=True
		)
		if isinstance(name, str)
		else None
	)
	if not cat or not cat.active or not rules.is_order_kind(cat.design_kind):
		frappe.throw(_(NOT_ORDER_CATEGORY))
	return cat


def categories(reader: bool = True) -> list[dict]:
	"""The active categories of the order kind, the easiest first: what a designer picks when they claim an order task.
	`reader` reads them as the person (`frappe.get_list`); False reads them all, to know whether there are any."""
	rows = (frappe.get_list if reader else frappe.get_all)(
		CATEGORY,
		filters={"active": 1},
		fields=["name", "category_name", "points", "difficulty", "design_kind"],
		order_by="points asc, category_name asc",
	)
	return [
		{key: row[key] for key in ("name", "category_name", "points", "difficulty")}
		for row in rows
		if rules.is_order_kind(row.design_kind)
	]


def category_needed(category) -> frappe._dict | None:
	"""The order category of a claim or a first hand-in: the one named, checked; None when none is named and there is
	none to pick (the task is scored 0 until one is chosen). Refused when there are some and none is named."""
	if category or categories(reader=False):
		return order_category(category)
	return None


def _order_kind(category: str | None) -> bool:
	"""Whether `category` is an active category of the order kind."""
	row = (
		frappe.db.get_value(CATEGORY, category, ["active", "design_kind"], as_dict=True) if category else None
	)
	return bool(row and row.active and rules.is_order_kind(row.design_kind))


def category_locked(doc) -> bool:
	"""Whether the Creative Lead chose the category of order task `doc`: a `category_changed` event exists (that move
	needs `design.points.manage`), whatever the claims since. The designer then keeps it, at the claim and at the
	hand-in. A category no longer active in the order kind lifts the lock: the designer picks again."""
	return any(e.event == "category_changed" for e in doc.events) and _order_kind(doc.category)


def locked_among(rows: list) -> set[str]:
	"""The names of the unclaimed order tasks among `rows` whose category the Creative Lead chose (`category_locked`),
	read for a page of cards with one query."""
	todo = {r.name: r.category for r in rows if r.work_type == ORDER and r.status == flow.TODO and r.category}
	if not todo:
		return set()
	changed = frappe.get_all(
		EVENT,
		filters={"parenttype": TASK, "parent": ["in", sorted(todo)], "event": "category_changed"},
		pluck="parent",
	)
	return {name for name in set(changed) if _order_kind(todo[name])}


def keeps_category(doc, category) -> bool:
	"""Whether the claim or hand-in of order task `doc` keeps the category the Creative Lead chose; refused when the
	designer names another (a sheet that was open before the change)."""
	if not category_locked(doc):
		return False
	if category and category != doc.category:
		frappe.throw(_(CATEGORY_CHOSEN))
	return True


def category_note(before: str | None, cat) -> str | None:
	"""The history note of a change of an order task's category, by the categories' names; None when it stays."""
	if cat.name == before:
		return None
	was = frappe.db.get_value(CATEGORY, before, "category_name") if before else ""
	return f"category: {was or ''} → {cat.category_name or cat.name}"


def _last_links(names: list[str]) -> dict[str, str | None]:
	"""The links of the last round of each task of `names`."""
	if not names:
		return {}
	rows = frappe.db.sql(
		f"select parent, idx, result_links from `tab{ROUND}` where parenttype = %s and parent in %s order by idx",
		(TASK, tuple(names)),
		as_dict=True,
	)
	return {row.parent: (row.result_links or None) for row in rows}


def _answer(row, created: bool) -> dict:
	return {"task": row.name, "route": _route(row.name), "status": row.status, "created": created}


# ---------------------------------------------------------------- the registrations of vet_erp

# Until the company's design stores go live on the ERP, the task of an order whose channel store no live store takes goes
# to the internal store VET, an open queue (owner, 2026-12-17).
# shortcut: a fixed store code; drop it once every channel store with orders maps to a live store. Tasks already made in
# VET stay there (and count under VET) after it is dropped. In an internal store only the person who asked manages the
# task; designers still claim and hand in, and Fulfillment still asks for fixes through the order line.
ORDER_FALLBACK_STORE = "VET"


def open_for_line(
	line, design, placement, channel_store, reason, note, reference_files, deadline, design_store=None
) -> dict:
	"""The open task of `design` at `placement`, or a new one in the design store of the item's channel store. See
	`ORDER_DESIGN_OPEN` in vet_erp: `{"task", "route", "status", "created"}`, `{"stores": [...]}` or `{"no_store": ...}`."""
	access.require(FULFILLMENT)
	key = rules.order_key(design, placement)
	if held := _held(key):
		return _answer(held, False)
	if linked := _linked(design, placement):
		# The print file of this placement was handed in as a link (on the NAS): it is not in the order, and a new task would
		# make it twice. Fulfillment asks for a fix of that task to have it done again.
		return _answer(linked, False)
	stores = frappe.get_all(
		STORE,
		filters={"channel_store": channel_store},
		fields=["name", "label", "status", "partner", "internal", "channel_store"],
	)
	fallback = frappe.db.get_value(
		STORE, {"store_code": ORDER_FALLBACK_STORE, "status": "live", "internal": 1, "partner": 0}, "name"
	)
	store, asked = rules.pick_store(stores, channel_store, design_store, fallback)
	if asked:
		return asked
	# The brief of the sheet is the customer's: only the SKU of the item and the shape of the brief are kept.
	sheet = erp_design.order_line_sheet(line, placement)
	sku = sheet["sku"] or design
	logged = len(frappe.local.message_log)
	try:
		doc = design_task._insert(
			{
				"work_type": ORDER,
				"design_store": store,
				"sku": sku,
				"quantity": 1,
				"deadline": deadline,
				"request_text": design_task._text(rules.request_text(reason, note)),
				"order_line": line,
				"order_design": design,
				"placement": placement,
				"order_key": key,
				"brief_shape": json.dumps(rules.brief_shape(sheet.get("brief") or []), ensure_ascii=False),
			},
			"created",
		)
	except (frappe.UniqueValidationError, frappe.DuplicateEntryError):
		# Another connection made the task of the key first: the open one is the answer.
		del frappe.local.message_log[logged:]
		if held := _held(key):
			return _answer(held, False)
		raise
	design_task._attach(doc.name, [tuple(file) for file in reference_files or []])
	design_task_notice.after_move(doc.name, "create")
	return _answer(doc, True)


def _linked(design: str, placement: str):
	"""The latest done order task of `design` at `placement` when its last round handed the file in as a link."""
	rows = frappe.db.sql(
		"select name, status from `tabVET Design Task` where work_type = %s and is_legacy = 0 and order_design = %s "
		"and placement = %s and status = %s order by done_at desc limit 1 for update",
		(ORDER, design, placement, flow.DONE),
		as_dict=True,
	)
	return rows[0] if rows and _last_links([rows[0].name]).get(rows[0].name) else None


def _designer_told(row) -> str | None:
	"""The designer of an order task as vet_erp is told. It takes whoever holds an open task that is past `todo` for one
	who claimed it, and opens the customer's request to them: a task paused before it was claimed names nobody."""
	return None if row.status == flow.PAUSED and row.paused_from == flow.TODO else row.designer


def of_designs(pairs, lock: bool = True) -> list[dict]:
	"""The open order task and the latest done one of each `(design, placement)`, with no free text but `result_link`:
	the link (on the NAS) of the last round, when the designer handed the file in as a link, and `mockup`, only on a task
	whose newest round has one: the address of this site that shows it. Only reads, with a
	lock: vet_erp calls it under the lock of the design row, and a plain read would miss a task another connection
	committed after the snapshot of this one began (as `_held` does for its key), so a design request and a task never
	both open for one design and placement. With `lock=False` the same rows are read plainly: for a page that only shows
	them and decides nothing, so it does not wait for a designer's hand-in."""
	wanted = {(design, placement) for design, placement in pairs}
	if not wanted:
		return []
	rows = frappe.db.sql(
		"select name, status, paused_from, fix_requested, has_mockup, designer, rounds_count, order_line, order_design, placement, order_key, "
		"done_at from `tabVET Design Task` where work_type = %s and is_legacy = 0 and status != %s "
		"and order_design in %s order by done_at desc, creation desc" + (" for update" if lock else ""),
		(ORDER, flow.VOID, sorted({design for design, _placement in wanted})),
		as_dict=True,
	)
	links = _last_links([row.name for row in rows])
	seen_done, found = set(), []
	for row in rows:
		pair = (row.order_design, row.placement)
		if pair not in wanted:
			continue
		# An open task holds its key; of the done ones, the first listed is the latest.
		latest = row.status == flow.DONE and pair not in seen_done
		if row.status == flow.DONE:
			seen_done.add(pair)
		if row.order_key or latest:
			found.append(
				{
					"task": row.name,
					"design": row.order_design,
					"placement": row.placement,
					"line": row.order_line,
					"status": row.status,
					"fix_requested": bool(cint(row.fix_requested)),
					"designer": _designer_told(row),
					"rounds": cint(row.rounds_count),
					"route": _route(row.name),
					"result_link": links.get(row.name),
					# Where the picture is read, never the picture: `design_board.mockup` asks who opens it, each time.
					**(
						{"mockup": f"{MOCKUP_PATH}?task={quote(row.name, safe='')}"}
						if cint(row.has_mockup)
						else {}
					),
				}
			)
	return found


def of_lines(lines) -> list[dict]:
	"""Every order task made from one of the order items `lines`, the void ones left out: what vet_erp tells by who may know
	the order of a task on a list (`order_facts`, `of_order_number`). One plain read, unlike `of_designs`: a list does
	not wait for a task someone is working on, and nothing is decided here that a stale row could make wrong."""
	wanted = sorted(set(lines))
	if not wanted:
		return []
	return [
		{
			"line": row.order_line,
			"design": row.order_design,
			"placement": row.placement,
			"status": row.status,
			"fix_requested": bool(cint(row.fix_requested)),
			"designer": _designer_told(row),
		}
		for row in frappe.db.sql(
			"select order_line, order_design, placement, status, paused_from, fix_requested, designer "
			"from `tabVET Design Task` where order_line in %s and work_type = %s and is_legacy = 0 and status != %s",
			(wanted, ORDER, flow.VOID),
			as_dict=True,
		)
	]


def order_facts(rows: list) -> dict[str, dict]:
	"""What the card of each order task among `rows` (with `name`, `work_type`, `order_line`, `placement`) shows of its order,
	by the name of the task: `order`, the number, and `picture`, the store's picture of the listing the item was sold from
	(`{"url", "scope"}`), never one a customer uploaded; None for an item without. vet_erp answers for the whole page in one
	call, by the rule it shows the item itself by (`line_facts`): a task whose order the session user may not know is left
	out. When vet_erp fails, every task is left out and the lists still open, with one Error Log a request; a refusal
	(`PermissionError`) stays one."""
	pairs = {
		row["name"]: (row["order_line"], row["placement"])
		for row in rows
		if row.get("work_type") == ORDER and row.get("order_line") and row.get("placement")
	}
	if not pairs:
		return {}
	said = len(frappe.local.message_log)
	try:
		facts = erp_design.order_facts_of_tasks(sorted(set(pairs.values())))
		return {name: facts[pair] for name, pair in pairs.items() if pair in facts}
	except frappe.PermissionError:
		raise
	except Exception as error:  # the number and the picture are extras of a card: no list is lost for them
		del frappe.local.message_log[said:]  # nor does the person read what vet_erp said of it
		if not frappe.flags.design_order_facts_failed:
			frappe.flags.design_order_facts_failed = True
			# Deferred: a list is read by a GET, whose transaction is rolled back.
			log_error_without_locals(
				"Design board: order facts not read",
				trace=traceback_without_message(error),
				defer_insert=True,
			)
		return {}


def of_order_number(number: str) -> list[str]:
	"""The order tasks of the order `number` (its whole code, or its number on the sales channel) that the session user may
	know the order of. A task is of the order by its item and its placement together: another placement of the same item
	may be somebody else's to know."""
	pairs = set(erp_design.tasks_of_order_number(number))
	if not pairs:
		return []
	return [
		row.name
		for row in frappe.get_all(
			TASK,
			filters={"work_type": ORDER, "order_line": ["in", sorted({line for line, _placement in pairs})]},
			fields=["name", "order_line", "placement"],
			limit_page_length=0,
		)
		if (row.order_line, row.placement) in pairs
	]


def request_fix(design, placement, note) -> dict:
	"""Send the latest done order task of `design` at `placement` back to its designer with `note`; its points stay. The
	task stays done but is open work (`flow.column_of`): it gets a fresh deadline of `flow.FIX_WITHIN` from now."""
	access.require(FULFILLMENT)
	rows = frappe.db.sql(
		"select name, events_count, fix_requested, deadline, original_deadline from `tabVET Design Task` "
		"where work_type = %s and is_legacy = 0 "
		"and order_design = %s and placement = %s and status = %s order by done_at desc limit 1 for update",
		(ORDER, design, placement, flow.DONE),
		as_dict=True,
	)
	if not rows:
		frappe.throw(_("Chưa có file nào từ bảng thiết kế để yêu cầu sửa."))
	row = rows[0]
	if cint(row.fix_requested):
		frappe.throw(_("Task này đang chờ designer sửa file."))
	key = rules.order_key(design, placement)
	if _held(key):
		frappe.throw(_("Vị trí này đã có task mới, mở task đó để làm tiếp."))
	note = design_task._text(note)
	moved = design_task.write(
		row.name,
		(flow.DONE,),
		flow.DONE,
		event={"event": "fix_requested", "note": note},
		where={"events_count": (row.events_count,), "fix_requested": (0,)},
		fix_requested=1,
		fix_note=note,
		order_key=key,
		deadline=now_datetime() + flow.FIX_WITHIN,
		# The first hand-in stays judged against the deadline it was made for, whatever the fixes after it.
		original_deadline=row.original_deadline or row.deadline,
	)
	if not moved:
		design_task._refuse_moved(row.name)
	design_task_notice.after_move(row.name, "request_fix")
	return {"task": row.name, "status": flow.DONE}


# ---------------------------------------------------------------- the designer's submit


def submit_order(
	doc, seen_status: str, links, files: list[tuple[str, str]], note, category=None, mockups=None
) -> dict:
	"""The designer of order task `doc` hands in the print file, in one of two ways: the one file, which vet_erp takes
	in, or a preview image with one link to the file on the NAS, which leaves the order as it is. Then the task is done
	(and paid by its category, the first time; `category` may change it until then). `mockups` is at most one image of the
	work on the product: it stays on the round, vet_erp never takes it in. Any refusal rolls every write of
	the submit back. Answers the status and what became of the file (`taken_in`, `waits` for the approval
	of Fulfillment on a Customize item, `duplicate`, `kept_existing` or `link`)."""
	from vet_design_board import design_comment, file_check, task_cover

	user = frappe.session.user
	fix = bool(cint(doc.fix_requested))
	by_link = bool(links)
	if len(files) != 1 or (by_link and not rules.is_nas_link(links)):
		frappe.throw(_(NO_FILE))
	file, url = files[0]
	# As `design_task._own_files`, by the URL and the name both: a File with the bytes of another keeps that one's URL.
	names = (urlsplit(url).path, frappe.db.get_value("File", file, "file_name") if file else url)
	if by_link and any(mimetypes.guess_type(n or "")[0] not in PREVIEW_TYPES for n in names):
		frappe.throw(_(NOT_PREVIEW))
	shown = design_task.with_mockups(files, mockups, 1)
	if seen_status != doc.status or (doc.status == flow.DONE) != fix:
		design_task._refuse_moved(doc.name, "submit")
	try:
		flow.move("submit_order", seen_status)
	except flow.FlowError:
		design_task._refuse_moved(doc.name, "submit")
	if fix and by_link and not _last_links([doc.name]).get(doc.name):
		# The order holds the file of this task: only a print file answers the fix, a link would leave the old one.
		frappe.throw(_(LINK_ON_FILE))
	cat = None
	if not fix:
		# The designer's pick overrides the task's category, unless the Creative Lead chose it.
		pick = doc.category if keeps_category(doc, category) else category or doc.category
		if not pick and categories(reader=False):
			frappe.throw(_(NO_CATEGORY_SUBMIT))
		cat = category_needed(pick)
	note = design_comment.note_of(note)
	now = now_datetime()
	values = {
		"last_submitted_at": now,
		"first_designer": doc.first_designer or user,
		"fix_requested": 0,
		"fix_note": None,
		"order_key": None,
		"has_mockup": int(bool(shown)),
	}
	event_note = None
	if not fix:
		# Paid the first time, by the category (0 while there is none to pick).
		points = design_points.task_points(str(cat.points or 0), 1) if cat else 0
		values.update(done_at=now, done_day=now.date(), points=float(points))
	if cat:
		values["category"] = cat.name
		event_note = category_note(doc.category, cat)
	frappe.db.savepoint(SAVEPOINT)
	try:
		design_task._attach(doc.name, files)
		design_task._attach(doc.name, shown, design_task.MOCKUP)
		if by_link:
			state = "link"
		else:
			taken = erp_design.take_in_board_file(
				doc.order_line, doc.order_design, doc.placement, file, doc.name
			)
			state = taken.get("state")
			# A vet_erp that does not say whether the file is in use puts it in use.
			if state == "taken_in" and taken.get("in_use") is False:
				state = "waits"
		if fix and state == "duplicate":
			frappe.throw(_(SAME_FILE))  # the same bytes do not answer the fix that was asked
		moved = design_task.write(
			doc.name,
			(seen_status,),
			flow.DONE,
			event={"event": EVENT_OF.get(state, "file_kept"), "note": event_note},
			where={"designer": (user,), "fix_requested": (int(fix),), "events_count": (doc.events_count,)},
			new_round={
				"result_links": links if by_link else None,
				"result_files": url,
				design_task.MOCKUP: design_task._lines(shown),
			},
			**values,
		)
		if not moved:
			design_task._refuse_moved(doc.name, "submit")
	except Exception:
		frappe.db.rollback(save_point=SAVEPOINT)
		raise
	if note:
		design_comment.write(doc.name, note)
	task_cover.queue(doc.name, tell=True)  # the UPDATE of `_attach` runs no File event
	task_cover.queue_thumbs(doc.name, [url, *(mockup for _name, mockup in shown)])
	file_check.queue(doc.name)
	if state != "waits":
		design_task_notice.after_move(doc.name, BELL_OF.get(state, "submit_order_kept"))
	return {"status": flow.DONE, "state": state}


# ---------------------------------------------------------------- reading an order task


def line_facts(doc) -> dict | None:
	"""The order item of order task `doc` as vet_erp shows it to the session user (what it is, its picture, the Print
	Specs and, for the designer who claimed the task and for those who read the customer's words, the brief) and the
	name of its order (`order`) with whether the person may open it (`order_open`), read now and never stored; None for
	another kind of task or a person who may not read the line."""
	if doc.work_type != ORDER or not doc.order_line:
		return None
	try:
		sheet = erp_design.order_line_sheet(doc.order_line, doc.placement)
	except (frappe.PermissionError, frappe.DoesNotExistError, frappe.ValidationError):
		return None
	# The order the item belongs to, for the link back to its page: whoever may read the line may name its order, only
	# those with the Fulfillment feature may open it.
	return {
		**sheet,
		"order": frappe.db.get_value(ORDER_LINE, doc.order_line, "order"),
		"order_open": access.allows(FULFILLMENT),
	}


def holds(facts: dict | None) -> bool:
	"""A person with the Fulfillment feature who reads the line of an order task (`facts` of `line_facts`)."""
	return facts is not None and access.allows(FULFILLMENT)


def manage_doc(name):
	"""The task `void` and `cancel_fix` work on: for a person who manages tasks and may read it on the board, as any task;
	otherwise an order task that a Fulfillment person reads the line of."""
	if access.allows("design.task.manage"):
		try:
			return design_task._task(name, "design.task.manage")
		except frappe.PermissionError:
			pass  # the store register or the requester rule: a Fulfillment person may still hold the line
	if not isinstance(name, str) or not frappe.db.exists(TASK, name):
		raise frappe.PermissionError
	doc = frappe.get_doc(TASK, name)
	if not holds(line_facts(doc)):
		raise frappe.PermissionError
	return doc


def cancel_fix(doc, seen_status: str) -> str:
	"""Take back the fix asked of an order task: it stays done as it was, with its file and its points, and no longer
	holds its key."""
	if doc.work_type != ORDER or doc.is_legacy or not cint(doc.fix_requested):
		frappe.throw(_("Task này không chờ sửa file."))
	if seen_status != doc.status:
		design_task._refuse_moved(doc.name, "cancel_fix")
	try:
		flow.move("cancel_fix", seen_status)
	except flow.FlowError:
		design_task._refuse_moved(doc.name, "cancel_fix")
	moved = design_task.write(
		doc.name,
		(flow.DONE,),
		flow.DONE,
		event={"event": "fix_cancelled"},
		where={"events_count": (doc.events_count,), "fix_requested": (1,)},
		fix_requested=0,
		fix_note=None,
		order_key=None,
	)
	if not moved:
		design_task._refuse_moved(doc.name, "cancel_fix")
	design_task_notice.after_move(doc.name, "cancel_fix")
	return flow.DONE
