"""Tổng quan thiết kế (`/design/overview`), for a person with `design.board.read`: how many design tasks each designer
has in each store, by status. It replaces the Lark dashboards of design and of video work.

`overview(month, work_type, design_store, legacy, scope)` counts, per designer and store, the tasks in each column of the board
now (to do, in progress, waiting for approval, to revise, paused), the tasks done in `month` (by their approval day) and
the tasks overdue as the board's `due = overdue` filter finds them (an order task done with a fix asked of it is overdue
like an open one, while the columns count it by its status, done). `fixing` counts those done tasks apart, for who holds
them now: with `returned` it is the board's column "Cần sửa". Each count is a grouped `frappe.get_list`, so the
DocPerms and the store register decide what is counted, as on the board; a void task counts nowhere. `legacy` is the
source: 0 (the default) counts the board's own tasks, 1 only the rows taken over from Lark, `all` both. People come as on
the board (`design_board._people`): a partner reads their names, never a user id.

`designer_stats(month, work_type, design_store, legacy, scope)` is the performance of each designer in `month`, for a person
with `design.points.read` (Creative Lead, HR, System Manager): it judges people, so the overview's own gate is not
enough. Nothing here writes.

`lead_stats(month, work_type, design_store, scope)` is the Creative Lead's dashboard, for the same people as `designer_stats`:
the waiting time for approval and the share of returned rounds in `month`, the tasks waiting for approval now, and the
tasks done per day and per week. It reads the board's own tasks only (the Lark rows have no rounds) and, unlike
`designer_stats`, under the board's store scope, so a count here is the number of rows the board lists for it.

Each of the three takes the board's `scope` (one of `design_board.SCOPES`, empty for every task): the tasks of one screen
of the board, read through `design_board._scope_where`, so a figure is that screen's own.
"""

import frappe
from frappe import _
from frappe.utils import cint, getdate, now_datetime
from vet_erp.contract import access

from vet_design_board import design_points
from vet_design_board.core import board_free_filter as free_filter
from vet_design_board.core import design_lead_stats
from vet_design_board.core import design_points as core_points
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import ROUND, TASK
from vet_design_board.screens import design_board

OPEN = (flow.TODO, flow.IN_PROGRESS, flow.SUBMITTED, flow.RETURNED, flow.PAUSED)
COUNTS = (*OPEN, flow.DONE, "overdue")
# Beside the counts: the done tasks with a fix asked of who holds them now, whenever they were done.
FIXING = "fixing"
WORK_TYPES = ("design", "video")
INVALID = "Bộ lọc không hợp lệ."
STATS = "design.points.read"
ALL = "all"


def _grouped(where: list, by_status: bool = False, owned: bool = False) -> list:
	"""The tasks counted by designer and store (and status); with `owned`, also by what names who their points are paid to
	(`design_points.owner_sql`), which `add` reads."""
	keys = [
		"designer",
		"design_store",
		*(["status"] if by_status else []),
		*(["work_type", "first_designer"] if owned else []),
	]
	return frappe.get_list(
		TASK,
		filters=where,
		fields=[*keys, {"COUNT": "*", "as": "n"}],
		group_by=", ".join(keys),
		limit_page_length=0,
	)


def _source(legacy) -> int | None:
	"""The `is_legacy` to count under `legacy`, None for both sources; any other value is refused."""
	if legacy == ALL:
		return None
	if legacy not in (0, 1, "0", "1"):
		frappe.throw(_(INVALID))
	return cint(legacy)


def _narrow(work_type, design_store) -> list:
	"""The filters `work_type` and `design_store` that were given, as `[field, "=", value]`; a malformed one is refused."""
	where = []
	if work_type not in (None, ""):
		if work_type not in WORK_TYPES:
			frappe.throw(_(INVALID))
		where.append(["work_type", "=", work_type])
	if design_store not in (None, ""):
		if not isinstance(design_store, str):
			frappe.throw(_(INVALID))
		where.append(["design_store", "=", design_store])
	return where


def _scope(scope, every_store: bool = False) -> list:
	"""The filters of the board screen `scope`, none for an empty one; one that is not a screen is refused."""
	return [] if scope in (None, "") else design_board._scope_where(scope, every_store)


def _scope_conditions(scope, values: dict, every_store: bool = False) -> list[str]:
	"""`_scope(scope)` as SQL conditions on the tasks (alias `t`), with the values of the placeholders added to `values`.
	The operators and fields come from `_scope_where`, never from the caller."""
	conditions = []
	for i, (field, op, value) in enumerate(_scope(scope, every_store)):
		values[f"scope_{i}"] = tuple(value) if isinstance(value, list) else value
		# As `get_list` reads it for the board: a task with no store is "not in" any list of stores.
		column = f"ifnull(t.`{field}`, '')" if op == "not in" else f"t.`{field}`"
		conditions.append(f"{column} {op} %(scope_{i})s")
	return conditions


@frappe.whitelist(methods=["GET"])
def overview(
	month: str | None = None,
	work_type: str | None = None,
	design_store: str | None = None,
	legacy: int | str = 0,
	scope: str | None = None,
) -> dict:
	access.require(design_board.READ)
	month = month or now_datetime().strftime("%Y-%m")
	first, last = design_points.bounds(month)
	source = _source(legacy)
	where = [
		*([] if source is None else [["is_legacy", "=", source]]),
		*_narrow(work_type, design_store),
		*_scope(scope),
	]
	cells: dict[tuple, dict] = {}

	def add(rows: list, count: str | None = None) -> None:
		for row in rows:
			# A done task counts for the designer its points are paid to; the open ones, for who holds the work.
			who = (
				core_points.points_owner(row.work_type, row.designer, row.first_designer)
				if count == flow.DONE
				else row.designer
			)
			cell = cells.setdefault((who, row.design_store), dict.fromkeys((*COUNTS, FIXING), 0))
			cell[count or row.status] += int(row.n)

	add(_grouped([*where, ["status", "in", list(OPEN)]], by_status=True))
	add(
		_grouped([*where, ["status", "=", flow.DONE], ["done_day", "between", [first, last]]], owned=True),
		flow.DONE,
	)
	add(_grouped([*where, ["status", "=", flow.DONE], ["fix_requested", "=", 1]]), FIXING)
	late = [*where, *design_board.overdue_filters(now_datetime(), fixes=True)]
	add(_grouped(free_filter.joined(late, "and")), "overdue")
	rows = [
		{"designer": designer, "design_store": store, **counts}
		for (designer, store), counts in sorted(
			cells.items(), key=lambda item: (item[0][0] or "", item[0][1] or "")
		)
	]
	return {"month": month, "cells": design_board._people(rows)}


def _rate(part, whole) -> float | None:
	return round(part / whole, 4) if whole else None


@frappe.whitelist(methods=["GET"])
def designer_stats(
	month: str | None = None,
	work_type: str | None = None,
	design_store: str | None = None,
	legacy: int | str = 0,
	scope: str | None = None,
) -> dict:
	"""One row per designer for the tasks done in `month` (by their approval day, as `overview` counts them): `done`,
	`on_time_rate` (done at or before the deadline, of the done tasks that had one), `avg_revisions` (returns before
	the approval) and `avg_lead_days` (claim to approval, one decimal). A metric nobody can compute is None.

	One grouped read. It is raw SQL, not `get_list`, because the conditional averages need it and the board's DocPerms
	would narrow HR to the stores it asks designs for; the store scope is the one outside the board
	(`access.store_condition(outside_audience=True)`), as for the points, so HR judges every designer.

	An order task belongs to the designer who first handed it in, even when another answered a later fix
	(`design_points.owner_sql`), so its on-time is judged on that hand-in.

	The fields used: `done_day` (the month), `original_deadline` or else `deadline` (an order task that was sent back for a fix
	got a new deadline, but its first hand-in is judged against the one it was made for), `done_at` (the approval moment), `started_at` (the claim
	moment) and `rounds_count` (submissions; revisions = submissions - 1). A recalled round counts as a submission, as
	a withdrawn one does, on purpose: recalling a round to dodge a return must not pay. A task taken over from Lark has no
	submissions counted and may lack `started_at`, `done_at` or `deadline`: it drops out of the metric that needs the
	missing field, never into a wrong number. `modified` is never used."""
	access.require(STATS)
	month = month or now_datetime().strftime("%Y-%m")
	first, last = design_points.bounds(month)
	narrow = _narrow(work_type, design_store)
	source = _source(legacy)
	values = {"first": first, "last": last, "legacy": source}
	values.update({field: value for field, _op, value in narrow})
	conditions = [f"t.`{field}` = %({field})s" for field, _op, _value in narrow]
	if source is not None:
		conditions.append("t.is_legacy = %(legacy)s")
	conditions += _scope_conditions(scope, values, every_store=True)
	if store_scope := access.store_condition(TASK, alias="t", outside_audience=True):
		conditions.append(store_scope)
	extra = "".join(f" and {condition}" for condition in conditions)
	# nosemgrep: frappe-sql-format-injection  # constants, %(name)s placeholders and the store condition (escaped) are formatted in
	owner = design_points.owner_sql("t")
	query = f"""select {owner} as designer, count(*) as done,
			sum(coalesce(t.original_deadline, t.deadline) is not null and t.done_at is not null) as with_deadline,
			sum(coalesce(t.original_deadline, t.deadline) is not null and t.done_at is not null
				and t.done_at <= coalesce(t.original_deadline, t.deadline)) as on_time,
			avg(case when t.rounds_count >= 1 then t.rounds_count - 1 end) as avg_revisions,
			avg(case when t.started_at is not null and t.done_at >= t.started_at
				then timestampdiff(second, t.started_at, t.done_at) end) / 86400 as avg_lead_days
		from `tab{TASK}` t
		where t.status = 'done' and t.done_day between %(first)s and %(last)s
			and ifnull({owner}, '') != ''{extra}
		group by {owner}"""
	rows = [
		{
			"designer": row.designer,
			"done": int(row.done),
			"with_deadline": int(row.with_deadline),
			"on_time": int(row.on_time),
			"on_time_rate": _rate(int(row.on_time), int(row.with_deadline)),
			"avg_revisions": None if row.avg_revisions is None else round(float(row.avg_revisions), 2),
			"avg_lead_days": None if row.avg_lead_days is None else round(float(row.avg_lead_days), 1),
		}
		for row in frappe.db.sql(query, values, as_dict=True)
	]
	rows.sort(key=lambda row: (-row["done"], row["designer"]))
	return {"month": month, "rows": design_board._people(rows)}


# A round's wait for the decision, in seconds, and the limits of the three groups the dashboard shows.
WAIT = "timestampdiff(second, r.submitted_at, r.decided_at)"
FOUR_HOURS, ONE_DAY = 4 * 3600, 24 * 3600


def _scoped(narrow: list, values: dict, scope=None) -> str:
	"""The `and ...` conditions of the board's own tasks (alias `t`) under the `work_type` / `design_store` that were
	given, the screen `scope` and the board's store scope (not `outside_audience`), with the values of the placeholders
	added to `values`."""
	values.update({field: value for field, _op, value in narrow})
	conditions = ["t.is_legacy = 0", *(f"t.`{field}` = %({field})s" for field, _op, _value in narrow)]
	conditions += _scope_conditions(scope, values)
	if store_scope := access.store_condition(TASK, alias="t"):
		conditions.append(store_scope)
	return "".join(f" and {condition}" for condition in conditions)


def _rates(rows: list, key: str) -> list:
	"""`rows` (decided, returned) grouped by `key`: each with its returned share, the highest first."""
	grouped: dict = {}
	for row in rows:
		group = grouped.setdefault(row[key], {key: row[key], "decided": 0, "returned": 0})
		group["decided"] += row["decided"]
		group["returned"] += row["returned"]
	out = [{**group, "rate": _rate(group["returned"], group["decided"])} for group in grouped.values()]
	return sorted(out, key=lambda row: (-(row["rate"] or 0), -row["decided"], row[key] or ""))


@frappe.whitelist(methods=["GET"])
def lead_stats(
	month: str | None = None,
	work_type: str | None = None,
	design_store: str | None = None,
	scope: str | None = None,
) -> dict:
	"""The figures of `month` for the Creative Lead.

	`review`: the rounds decided in the month (approved or returned) with the mean wait from submission to decision in
	clock hours, and how many waited up to 4 hours, up to 24 and longer. `pending`: the tasks waiting for approval now,
	whatever the month, and how long the oldest has waited. `returns`: the share of decided rounds that were returned,
	in all, by the design kind of the task's category (None: no kind) and by the designer who handed the round in (not
	the task's current designer). `throughput`: the tasks done per day and per ISO week, by their approval day.

	Raw SQL grouped in the database, one month at most: three reads. A void task counts nowhere; a round without a
	submission moment, or decided before it, has no wait and is left out of `review` and `returns`."""
	access.require(STATS)
	month = month or now_datetime().strftime("%Y-%m")
	first, last = design_points.bounds(month)
	start, end = design_points.times(month)
	now = now_datetime()
	values = {"start": start, "end": end, "first": first, "last": last}
	extra = _scoped(_narrow(work_type, design_store), values, scope)
	# nosemgrep: frappe-sql-format-injection  # constants, %(name)s placeholders and the store condition (escaped) are formatted in
	decided_query = f"""select r.designer, nullif(trim(c.design_kind), '') as kind, count(*) as decided,
			sum(r.decision = 'returned') as returned, sum({WAIT}) as wait_sum,
			sum({WAIT} <= {FOUR_HOURS}) as le4h,
			sum({WAIT} > {FOUR_HOURS} and {WAIT} <= {ONE_DAY}) as h4_24,
			sum({WAIT} > {ONE_DAY}) as over24h
		from `tab{ROUND}` r
		join `tab{TASK}` t on t.name = r.parent and r.parenttype = '{TASK}'
		left join `tabVET Design Category` c on c.name = t.category
		where r.decided_at >= %(start)s and r.decided_at < %(end)s
			and r.submitted_at is not null and r.submitted_at <= r.decided_at
			and ifnull(r.decision, '') not in ('withdrawn', 'recalled') and t.status != 'void'{extra}
		group by r.designer, kind"""
	decided = [
		{
			"designer": row.designer,
			"kind": row.kind,
			**{key: int(row[key]) for key in ("decided", "returned", "le4h", "h4_24", "over24h")},
			"wait_sum": int(row.wait_sum),
		}
		for row in frappe.db.sql(decided_query, values, as_dict=True)
	]
	total = sum(row["decided"] for row in decided)
	returned = sum(row["returned"] for row in decided)
	wait_sum = sum(row["wait_sum"] for row in decided)

	# nosemgrep: frappe-sql-format-injection  # constants and the store condition (escaped) are formatted in
	[waiting] = frappe.db.sql(
		f"""select count(*) as n, min(t.last_submitted_at) as oldest from `tab{TASK}` t
		where t.status = 'submitted'{extra}""",
		values,
		as_dict=True,
	)
	oldest = waiting.oldest
	# nosemgrep: frappe-sql-format-injection  # constants and the store condition (escaped) are formatted in
	done = frappe.db.sql(
		f"""select t.done_day, count(*) as n from `tab{TASK}` t
		where t.status = 'done' and t.done_day between %(first)s and %(last)s{extra} group by t.done_day""",
		values,
		as_dict=True,
	)
	shown = design_lead_stats.throughput(
		{getdate(row.done_day): int(row.n) for row in done}, first, last, getdate(now)
	)

	return {
		"month": month,
		"review": {
			"decided": total,
			"avg_hours": round(wait_sum / total / 3600, 1) if total else None,
			"buckets": {key: sum(row[key] for row in decided) for key in ("le4h", "h4_24", "over24h")},
		},
		"pending": {
			"count": int(waiting.n),
			"oldest_at": oldest,
			"oldest_hours": round(max((now - oldest).total_seconds(), 0) / 3600, 1) if oldest else None,
		},
		"returns": {
			"total": {"decided": total, "returned": returned, "rate": _rate(returned, total)},
			"by_kind": _rates(decided, "kind"),
			"by_designer": design_board._people(
				[row for row in _rates(decided, "designer") if row["designer"]]
			),
		},
		"throughput": {**shown, "total": sum(row["n"] for row in shown["days"])},
	}
