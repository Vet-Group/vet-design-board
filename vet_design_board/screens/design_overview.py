"""Tổng quan thiết kế (`/design/overview`), for a person with `design.board.read`: how many design tasks each designer
has in each store, by status. It replaces the Lark dashboards of design and of video work.

`overview(month, work_type, design_store, legacy)` counts, per designer and store, the tasks in each column of the board
now (to do, in progress, waiting for approval, to revise, paused), the tasks done in `month` (by their approval day) and
the tasks overdue as the board's `due = overdue` filter finds them. Each count is a grouped `frappe.get_list`, so the
DocPerms and the store register decide what is counted, as on the board; a void task counts nowhere. `legacy` means
what it means on the board: off counts the board's own tasks, on only the rows taken over from Lark. People come as on
the board (`design_board._people`): a partner reads their names, never a user id. Nothing here writes.
"""

import frappe
from frappe import _
from frappe.utils import cint, now_datetime

from vet_erp.core import design_task_flow as flow
from vet_erp.vet_design import design_points
from vet_erp.vet_design.design_board_setup import TASK
from vet_erp.vet_governance import feature_access
from vet_erp.vet_workspace.screens import design_board

OPEN = (flow.TODO, flow.IN_PROGRESS, flow.SUBMITTED, flow.RETURNED, flow.PAUSED)
COUNTS = (*OPEN, flow.DONE, "overdue")
WORK_TYPES = ("design", "video")
INVALID = "Bộ lọc không hợp lệ."


def _grouped(where: list, by_status: bool = False) -> list:
	keys = ["designer", "design_store", *(["status"] if by_status else [])]
	return frappe.get_list(
		TASK,
		filters=where,
		fields=[*keys, {"COUNT": "*", "as": "n"}],
		group_by=", ".join(keys),
		limit_page_length=0,
	)


@frappe.whitelist()
def overview(
	month: str | None = None,
	work_type: str | None = None,
	design_store: str | None = None,
	legacy: int = 0,
) -> dict:
	feature_access.require(design_board.READ)
	month = month or now_datetime().strftime("%Y-%m")
	first, last = design_points.bounds(month)
	where = [["is_legacy", "=", 1 if cint(legacy) else 0]]
	if work_type not in (None, ""):
		if work_type not in WORK_TYPES:
			frappe.throw(_(INVALID))
		where.append(["work_type", "=", work_type])
	if design_store not in (None, ""):
		if not isinstance(design_store, str):
			frappe.throw(_(INVALID))
		where.append(["design_store", "=", design_store])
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
