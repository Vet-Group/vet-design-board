"""Tổng quan thiết kế (`/design/overview`), for a person with `design.board.read`: how many design tasks each designer
has in each store, by status. It replaces the Lark dashboards of design and of video work.

`overview(month, work_type, design_store, legacy)` counts, per designer and store, the tasks in each column of the board
now (to do, in progress, waiting for approval, to revise, paused), the tasks done in `month` (by their approval day) and
the tasks overdue as the board's `due = overdue` filter finds them. Each count is a grouped `frappe.get_list`, so the
DocPerms and the store register decide what is counted, as on the board; a void task counts nowhere. `legacy` is the
source: 0 (the default) counts the board's own tasks, 1 only the rows taken over from Lark, `all` both. People come as on
the board (`design_board._people`): a partner reads their names, never a user id.

`designer_stats(month, work_type, design_store, legacy)` is the performance of each designer in `month`, for a person
with `design.points.read` (Creative Lead, HR, System Manager): it judges people, so the overview's own gate is not
enough. Nothing here writes.
"""

import frappe
from frappe import _
from frappe.utils import cint, now_datetime
from vet_erp.vet_governance import feature_access, store_bound

from vet_design_board import design_points
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import TASK
from vet_design_board.screens import design_board

OPEN = (flow.TODO, flow.IN_PROGRESS, flow.SUBMITTED, flow.RETURNED, flow.PAUSED)
COUNTS = (*OPEN, flow.DONE, "overdue")
WORK_TYPES = ("design", "video")
INVALID = "Bộ lọc không hợp lệ."
STATS = "design.points.read"
ALL = "all"


def _grouped(where: list, by_status: bool = False) -> list:
	keys = ["designer", "design_store", *(["status"] if by_status else [])]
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


@frappe.whitelist(methods=["GET"])
def overview(
	month: str | None = None,
	work_type: str | None = None,
	design_store: str | None = None,
	legacy: int | str = 0,
) -> dict:
	feature_access.require(design_board.READ)
	month = month or now_datetime().strftime("%Y-%m")
	first, last = design_points.bounds(month)
	source = _source(legacy)
	where = [*([] if source is None else [["is_legacy", "=", source]]), *_narrow(work_type, design_store)]
	cells: dict[tuple, dict] = {}

	def add(rows: list, count: str | None = None) -> None:
		for row in rows:
			cell = cells.setdefault((row.designer, row.design_store), dict.fromkeys(COUNTS, 0))
			cell[count or row.status] += int(row.n)

	add(_grouped([*where, ["status", "in", list(OPEN)]], by_status=True))
	add(_grouped([*where, ["status", "=", flow.DONE], ["done_day", "between", [first, last]]]), flow.DONE)
	add(_grouped([*where, *design_board.overdue_filters(now_datetime())]), "overdue")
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
) -> dict:
	"""One row per designer for the tasks done in `month` (by their approval day, as `overview` counts them): `done`,
	`on_time_rate` (done at or before the deadline, of the done tasks that had one), `avg_revisions` (returns before
	the approval) and `avg_lead_days` (claim to approval, one decimal). A metric nobody can compute is None.

	One grouped read. It is raw SQL, not `get_list`, because the conditional averages need it and the board's DocPerms
	would narrow HR to the stores it asks designs for; the store scope is the one outside the board
	(`store_bound.condition(every_board_store=True)`), as for the points, so HR judges every designer.

	The fields used: `done_day` (the month), `deadline`, `done_at` (the approval moment), `started_at` (the claim
	moment) and `rounds_count` (submissions; revisions = submissions - 1). A task taken over from Lark has no
	submissions counted and may lack `started_at`, `done_at` or `deadline`: it drops out of the metric that needs the
	missing field, never into a wrong number. `modified` is never used."""
	feature_access.require(STATS)
	month = month or now_datetime().strftime("%Y-%m")
	first, last = design_points.bounds(month)
	narrow = _narrow(work_type, design_store)
	source = _source(legacy)
	values = {"first": first, "last": last, "legacy": source}
	values.update({field: value for field, _op, value in narrow})
	conditions = [f"t.`{field}` = %({field})s" for field, _op, _value in narrow]
	if source is not None:
		conditions.append("t.is_legacy = %(legacy)s")
	if scope := store_bound.condition(TASK, alias="t", every_board_store=True):
		conditions.append(scope)
	extra = "".join(f" and {condition}" for condition in conditions)
	# nosemgrep: frappe-sql-format-injection  # constants, %(name)s placeholders and the store condition (escaped) are formatted in
	query = f"""select t.designer, count(*) as done,
			sum(t.deadline is not null and t.done_at is not null) as with_deadline,
			sum(t.deadline is not null and t.done_at is not null and t.done_at <= t.deadline) as on_time,
			avg(case when t.rounds_count >= 1 then t.rounds_count - 1 end) as avg_revisions,
			avg(case when t.started_at is not null and t.done_at >= t.started_at
				then timestampdiff(second, t.started_at, t.done_at) end) / 86400 as avg_lead_days
		from `tab{TASK}` t
		where t.status = 'done' and t.done_day between %(first)s and %(last)s
			and ifnull(t.designer, '') != ''{extra}
		group by t.designer"""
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
