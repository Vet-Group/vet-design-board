"""The designers' points and monthly bonus read from the board (the Lark formulas of `core.design_points`), and the
writes of a month: its hand inputs, its close and reopening, a category changed (a done task is scored again), and points locked
before the close. Every write needs `design.points.manage`; reopening a month is a System Manager's. A month covers
every store, so only a person who sees every store changes it (`require_every_store`).

- The points of an order task belong to its first designer (`first_designer`, `owner_sql`), whoever answers a later fix;
  those of any other task, to its designer.
- Points count on the approval day of a done task (rows taken over from Lark included, order rows too) and on the
  acceptance day of a scored order-bound request (`request_points`), site time. Every number read from the database
  enters as `Decimal(str(value))`, so no float reaches the formulas.
- Every write takes the month row first (`lock_month`, which makes the month on first use) and only then a task or
  request row, so a close and an edit of the same month run one after the other. The close locks the month's tasks
  with one UPDATE and reads tasks and requests with locking reads, which see the rows as last committed: its snapshot
  holds every row committed before it, whenever its transaction first read.
- ERP writes no month Lark paid: none up to `last_lark_month` of the settings, none the import made (`source = lark`),
  and while `last_lark_month` is empty, no month at all.
- This file never UPDATEs a task: it goes through `design_task.write` and `design_task.set_month_points_status`.
"""

import calendar
import json
import math
from dataclasses import asdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal

import frappe
from frappe import _
from frappe.model.document import Document
from frappe.utils import cint, flt, getdate, now_datetime
from vet_erp.contract import access
from vet_erp.contract.access import UNSCOPED, log_sensitive_action, store_scope

from vet_design_board import design_task, design_task_notice
from vet_design_board.core import design_points as core
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import MONTH, MONTH_WRITE, SETTINGS, TASK, YEAR_MONTH, writing

MANAGE = "design.points.manage"
CLOSED = "Tháng {0} đã chốt."
LARK_MONTH = "Tháng {0} là tháng của Lark, ERP không sửa."
NO_FENCE = "Chưa đặt tháng cuối của Lark trong cài đặt bảng thiết kế."
MOVED = "Task đã đổi trạng thái, tải lại để xem."
MAX_TASKS = 500
# The columns of a designer's row of a month, by the kind of value they hold.
DECIMALS = ("workdays", "leave_days", "required_points", "points", "excess", "ratio", "bonus_points")
INTS = ("override_workdays", "override_required", "bonus_amount", "outsourced")


def require_every_store() -> None:
	"""A month holds the work of every store: a person limited to some stores reads it whole or changes it no more than
	`design_board_setup.readiness` lets them."""
	if store_scope() is not UNSCOPED:
		raise frappe.PermissionError


def _dec(value) -> Decimal:
	"""A number read from the database, by its text: a Float column's 0.1 stays 0.1."""
	return Decimal(str(value or 0))


def bounds(year_month) -> tuple[date, date]:
	"""The first and the last day of `year_month` (`YYYY-MM`)."""
	if not isinstance(year_month, str) or not YEAR_MONTH.fullmatch(year_month):
		frappe.throw(_("Tháng phải có dạng YYYY-MM."))
	year, month = int(year_month[:4]), int(year_month[5:])
	return date(year, month, 1), date(year, month, calendar.monthrange(year, month)[1])


def month_of(day) -> str:
	return getdate(day).strftime("%Y-%m")


def times(year_month: str) -> tuple[datetime, datetime]:
	"""The month as [start, end) in site time, for a Datetime column."""
	first, last = bounds(year_month)
	return datetime.combine(first, time.min), datetime.combine(last + timedelta(days=1), time.min)


def params(settings: Document | None = None) -> core.Params:
	s = settings or frappe.get_single(SETTINGS)
	return core.Params(
		points_per_workday=_dec(s.points_per_workday),
		points_per_saturday=_dec(s.points_per_saturday),
		max_leave_days=_dec(s.max_leave_days),
		tier_min=_dec(s.tier_min),
		tier1_max=_dec(s.tier1_max),
		tier2_max=_dec(s.tier2_max),
		rates=tuple((cint(s.get(f"tier{n}_rate")), _dec(s.get(f"tier{n}_multiplier"))) for n in (1, 2, 3)),
		leader_threshold=_dec(s.leader_threshold),
		leader_rates=(cint(s.leader_rate_low), cint(s.leader_rate_high)),
	)


# ---------------------------------------------------------------- reading


def owner_sql(alias: str = "") -> str:
	"""`core.points_owner` as SQL for the task table (aliased `alias`), to select, group or compare by."""
	a = f"{alias}." if alias else ""
	return f"if({a}work_type = 'order', coalesce(nullif({a}first_designer, ''), {a}designer), {a}designer)"


def points_by_day(
	year_month: str, designer: str | None = None, *, lock: bool = False
) -> list[tuple[str, date, Decimal]]:
	"""(designer, day, points) of the month, sorted: a day's points are those of its done tasks and accepted requests,
	summed and rounded to 0.01. `lock` (the close) reads them with locking reads."""
	first, last = bounds(year_month)
	start, end = times(year_month)
	values = {"first": first, "last": last, "start": start, "end": end, "designer": designer}
	mine = f" and {owner_sql()} = %(designer)s" if designer else ""
	request_mine = " and designer = %(designer)s" if designer else ""
	locking = " for update" if lock else ""
	items: dict[tuple[str, date], list[Decimal]] = {}
	for query, owned in (
		(
			f"select {owner_sql()}, done_day, points from `tabVET Design Task` where status = 'done' "
			f"and done_day between %(first)s and %(last)s and ifnull({owner_sql()}, '') != ''",
			mine,
		),
		(
			"select designer, decided_at, points from `tabVET Design Request` where status = 'Accepted' "
			"and decided_at >= %(start)s and decided_at < %(end)s and points > 0 and ifnull(designer, '') != ''",
			request_mine,
		),
	):
		# nosemgrep: frappe-sql-format-injection  # only the fixed clauses above are joined in
		for who, day, points in frappe.db.sql(query + owned + locking, values):
			items.setdefault((who, getdate(day)), []).append(_dec(points))
	return [(who, day, core.day_points(points)) for (who, day), points in sorted(items.items())]


def _snapshot(doc: Document) -> dict:
	"""A closed month as it was paid: the rows and the leader's bonus kept at the close."""
	rows = []
	for row in doc.designers:
		out = {"designer": row.designer, "tier": row.tier or core.NONE}
		out.update({field: _dec(row.get(field)) for field in DECIMALS})
		out.update({field: cint(row.get(field)) for field in INTS})
		rows.append(out)
	return {
		"year_month": doc.year_month,
		"status": doc.status,
		"source": doc.source,
		"closed_by": doc.closed_by,
		"closed_at": doc.closed_at,
		"rows": rows,
		"team_excess": _dec(doc.team_excess),
		"leader": doc.leader,
		"leader_rate": cint(doc.leader_rate),
		"leader_bonus": cint(doc.leader_bonus),
	}


def compute_month(year_month: str, *, lock: bool = False) -> dict:
	"""The month as the formulas give it now: a row per active designer of the settings and per other designer with
	points who is not switched off there, and the leader's bonus on the excess of the team's own designers. A closed
	month gives its snapshot. Every number is a `Decimal` or an int."""
	first, _last = bounds(year_month)
	# A locking read: the close's first read may predate a month row another write committed since.
	present = _locked(year_month) if lock else frappe.db.exists(MONTH, year_month)
	doc = frappe.get_doc(MONTH, year_month, for_update=lock) if present else None
	if doc and doc.status == "closed":
		return _snapshot(doc)
	settings = frappe.get_single(SETTINGS)
	p = params(settings)
	totals: dict[str, Decimal] = {}
	for who, _day, points in points_by_day(year_month, lock=lock):
		totals[who] = totals.get(who, Decimal(0)) + points
	listed = {row.user: row for row in settings.designers}
	inputs = {row.designer: row for row in doc.designers} if doc else {}
	base = core.workdays(first.year, first.month)
	half_saturdays = core.half_saturdays(first.year, first.month)
	rows, team_excess = [], Decimal(0)
	# A designer switched off in the settings is not scored even with points, like the team leader's own tasks.
	off = {user for user, row in listed.items() if not row.active}
	for who in sorted({user for user, row in listed.items() if row.active} | (set(totals) - off)):
		given = inputs.get(who) or frappe._dict()
		# A check box beside a value: the value counts only while the box is ticked.
		workdays = _dec(given.workdays) if given.override_workdays else None
		owed_by_hand = _dec(given.required_points) if given.override_required else None
		leave = _dec(given.leave_days)
		owed = core.required(
			p,
			base,
			leave,
			half_saturdays=half_saturdays,
			override_workdays=workdays,
			override_required=owed_by_hand,
		)
		points = totals.get(who, Decimal(0))
		bonus = core.bonus(p, points, owed)
		outsourced = cint(listed[who].outsourced) if who in listed else 0
		if not outsourced:
			team_excess += bonus.excess
		rows.append(
			{
				"designer": who,
				"override_workdays": cint(given.override_workdays),
				"workdays": Decimal(base) if workdays is None else workdays,
				"leave_days": leave,
				"override_required": cint(given.override_required),
				"required_points": owed,
				"points": points,
				"excess": bonus.excess,
				"ratio": bonus.ratio,
				"tier": bonus.tier,
				"bonus_points": bonus.bonus_points,
				"bonus_amount": bonus.amount,
				"outsourced": outsourced,
			}
		)
	leader = settings.team_leader or None
	rate, amount = core.leader_bonus(p, team_excess) if leader else (0, 0)
	return {
		"year_month": year_month,
		"status": doc.status if doc else "open",
		"source": doc.source if doc else "erp",
		"closed_by": None,
		"closed_at": None,
		"rows": rows,
		"team_excess": team_excess,
		"leader": leader,
		"leader_rate": rate,
		"leader_bonus": amount,
	}


# ---------------------------------------------------------------- the month row


def fence(year_month: str) -> str | None:
	"""Why ERP may not write `year_month` whatever its row says: Lark paid it, or no Lark month is set yet."""
	last = frappe.db.get_single_value(SETTINGS, "last_lark_month")
	if not last:
		return _(NO_FENCE)
	if year_month <= last:
		return _(LARK_MONTH).format(year_month)
	return None


def _locked(year_month: str) -> frappe._dict | None:
	rows = frappe.db.sql(
		"select name, status, source from `tabVET Design Month` where name = %s for update",
		(year_month,),
		as_dict=True,
	)
	return rows[0] if rows else None


def lock_month(year_month: str) -> frappe._dict:
	"""Lock the row of `year_month` for a write of the month, making the month on first use; refused for a month Lark
	paid. Every write of a month starts here, before it reads or writes a task or a request of it."""
	bounds(year_month)
	if problem := fence(year_month):
		frappe.throw(problem)
	if not frappe.db.exists(MONTH, year_month):
		with writing(MONTH_WRITE):
			# Inserting before any locking read takes no gap lock: of two requests making the month, the second waits
			# for the first's row instead of deadlocking with it, then finds it and locks it.
			frappe.get_doc({"doctype": MONTH, "year_month": year_month}).insert(
				ignore_permissions=True, ignore_if_duplicate=True
			)
	row = _locked(year_month)
	if row.source == "lark":
		frappe.throw(_(LARK_MONTH).format(year_month))
	return row


def open_month(year_month: str) -> frappe._dict:
	"""`lock_month`, refused once the month is closed."""
	row = lock_month(year_month)
	if row.status == "closed":
		frappe.throw(_(CLOSED).format(year_month))
	return row


def _save(doc: Document) -> None:
	with writing(MONTH_WRITE):
		doc.save(ignore_permissions=True)


# ---------------------------------------------------------------- the writes


@frappe.whitelist(methods=["POST"])
def set_inputs(
	year_month: str,
	designer: str,
	override_workdays: int = 0,
	workdays: float | None = None,
	leave_days: float = 0,
	override_required: int = 0,
	required_points: float | None = None,
) -> None:
	"""A designer's hand inputs of an open month: leave days, and the workdays or required points set by hand, each
	counting only while its box is ticked."""
	access.require(MANAGE)
	require_every_store()
	if not isinstance(designer, str) or not frappe.db.exists("User", designer):
		frappe.throw(_("Không tìm thấy designer này."))
	numbers = {}
	for field, value in (
		("workdays", workdays),
		("leave_days", leave_days),
		("required_points", required_points),
	):
		number = None if value in (None, "") else flt(value)
		if number is not None and (number < 0 or not math.isfinite(number)):
			frappe.throw(_("Số ngày và số điểm không được âm."))
		numbers[field] = number
	if cint(override_workdays) and numbers["workdays"] is None:
		frappe.throw(_("Cần ghi số ngày công."))
	if cint(override_required) and numbers["required_points"] is None:
		frappe.throw(_("Cần ghi số điểm phải đạt."))
	# Fewer workdays than leave days would owe negative points and pay the leader on points nobody made.
	if cint(override_workdays) and numbers["workdays"] < (numbers["leave_days"] or 0):
		frappe.throw(_("Số ngày công đặt tay không được nhỏ hơn số ngày nghỉ."))
	open_month(year_month)
	doc = frappe.get_doc(MONTH, year_month, for_update=True)
	row = next((r for r in doc.designers if r.designer == designer), None) or doc.append(
		"designers", {"designer": designer}
	)
	row.update(
		{
			"override_workdays": cint(override_workdays),
			"workdays": numbers["workdays"],
			"leave_days": numbers["leave_days"] or 0,
			"override_required": cint(override_required),
			"required_points": numbers["required_points"],
		}
	)
	_save(doc)
	log_sensitive_action(
		"design_month_inputs_set",
		f"{MONTH}/{year_month}",
		f"{designer}: workdays {numbers['workdays'] if cint(override_workdays) else '-'}, "
		f"leave {numbers['leave_days'] or 0}, required {numbers['required_points'] if cint(override_required) else '-'}",
	)


@frappe.whitelist(methods=["POST"])
def close_month(year_month: str) -> dict:
	"""Close a past month: lock its tasks' points, compute it with locking reads, and keep the rows, the leader's
	bonus and the parameters used. A closed month never changes until a System Manager reopens it."""
	access.require(MANAGE)
	require_every_store()
	first, last = bounds(year_month)
	if last >= getdate():
		frappe.throw(_("Chỉ chốt tháng đã qua."))
	open_month(year_month)
	locked = design_task.set_month_points_status(first, last, "locked")
	result = compute_month(year_month, lock=True)
	doc = frappe.get_doc(MONTH, year_month, for_update=True)
	doc.set(
		"designers",
		[{k: float(v) if isinstance(v, Decimal) else v for k, v in row.items()} for row in result["rows"]],
	)
	doc.update(
		{
			"status": "closed",
			"closed_by": frappe.session.user,
			"closed_at": now_datetime(),
			"params_json": json.dumps(asdict(params()), default=str),
			"team_excess": float(result["team_excess"]),
			"leader": result["leader"],
			"leader_rate": result["leader_rate"],
			"leader_bonus": result["leader_bonus"],
		}
	)
	_save(doc)
	log_sensitive_action(
		"design_month_closed",
		f"{MONTH}/{year_month}",
		f"{len(result['rows'])} designers, {locked} tasks locked",
	)
	return compute_month(year_month)


@frappe.whitelist(methods=["POST"])
def reopen_month(year_month: str, reason: str) -> None:
	"""Open a closed month again, with a reason; its tasks' points unlock. A System Manager's only: HR paid from it."""
	access.require(MANAGE)
	require_every_store()
	frappe.only_for("System Manager")
	text = reason.strip() if isinstance(reason, str) else ""
	if not text:
		frappe.throw(_(flow.REASON_MISSING))
	if problem := flow.reason_problem("reopen", text):
		frappe.throw(_(problem))
	row = lock_month(year_month)
	if row.status != "closed":
		frappe.throw(_("Tháng {0} chưa chốt.").format(year_month))
	first, last = bounds(year_month)
	doc = frappe.get_doc(MONTH, year_month, for_update=True)
	doc.update({"status": "open", "closed_by": None, "closed_at": None, "reopen_reason": text})
	_save(doc)
	design_task.set_month_points_status(first, last, "open")
	log_sensitive_action("design_month_reopened", f"{MONTH}/{year_month}", text)


@frappe.whitelist(methods=["POST"])
def change_category(
	task: str, category: str, reason: str | None = None, seen_status: str | None = None
) -> dict:
	"""Score a task with another category, in any status but `void`: an order task with one of the order kind, a design
	task with one of its product. Before the approval only the category is written (the approval, and the first
	hand-in of an order task, score by the category then current). A done task is scored again, with a reason, while
	its month is open and its points are not locked. The designer is told. The same category changes nothing. With
	`seen_status` the task must still be in it. Answers the status and, for a done task, its points after and before."""
	doc = design_task._task(task, "design.points.manage")
	done = doc.status == flow.DONE
	cat = design_task.task_category(doc, category)
	if doc.work_type == "design" and cat.product != doc.product:
		frappe.throw(_(design_task.OTHER_PRODUCT))
	try:
		flow.move("change_category", doc.status)
	except flow.FlowError:
		frappe.throw(_(MOVED))
	if seen_status is not None and seen_status != doc.status:
		design_task._refuse_moved(doc.name, "change_category")
	if done:
		if not doc.done_day:
			frappe.throw(_(MOVED))
		open_month(month_of(doc.done_day))
		if doc.points_status != "open":
			frappe.throw(_(MOVED))
	if cat.name == doc.category:
		return {"status": doc.status, "points": None, "was_points": None}
	reason = design_task._reason("change_category" if done else "", reason)
	where, values, points = {"events_count": (doc.events_count,)}, {}, None
	if done:
		# Lark paid the points of a task whose approval was withdrawn in a Lark month (`design_task.withdraw_approval`).
		# An order task is scored for one, as at its first hand-in.
		quantity = 1 if doc.work_type == "order" else cint(doc.quantity)
		points = float(
			0 if cint(doc.points_paid_elsewhere) else core.task_points(str(cat.points or 0), quantity)
		)
		where["points_status"], values["points"] = ("open",), points
	moved = design_task.write(
		doc.name,
		(doc.status,),
		doc.status,
		event={"event": "category_changed", "note": f"{doc.category or ''} → {cat.name}"},
		where=where,
		category=cat.name,
		**values,
	)
	if not moved:
		design_task._refuse_moved(doc.name, "change_category")
	design_task_notice.after_move(doc.name, "change_category")
	log_sensitive_action(
		"design_category_changed", f"{TASK}/{doc.name}", f"{doc.category or ''} -> {cat.name}: {reason}"
	)
	return {"status": doc.status, "points": points, "was_points": flt(doc.points) if done else None}


@frappe.whitelist(methods=["POST"])
def lock_points(tasks: list | str) -> dict:
	"""Lock the points of done tasks before their month closes, so that their category no longer changes. A task not
	done, already locked or changed meanwhile is skipped."""
	access.require(MANAGE)
	if isinstance(tasks, str):
		try:
			tasks = json.loads(tasks)
		except ValueError:
			tasks = None
	if not isinstance(tasks, list) or not all(isinstance(t, str) for t in tasks) or len(tasks) > MAX_TASKS:
		frappe.throw(_("Danh sách task không hợp lệ."))
	names = list(dict.fromkeys(tasks))
	days = {
		name: frappe.db.get_value(TASK, name, "done_day")
		for name in names
		if frappe.db.exists(TASK, name) and frappe.has_permission(TASK, "read", name)
	}
	# Month rows first, in one order, as every write of a month takes them.
	for year_month in sorted({month_of(day) for day in days.values() if day}):
		open_month(year_month)
	out: dict[str, list[str]] = {"locked": [], "skipped": []}
	for name in names:
		moved = name in days and design_task.write(
			name,
			(flow.DONE,),
			flow.DONE,
			event={"event": "points_locked"},
			where={"points_status": ("open",)},
			points_status="locked",
		)
		out["locked" if moved else "skipped"].append(name)
	return out
