"""A designer's queue ("Việc thiết kế", `/design/queue`), for a person with `design.task.work`: what is given to them and what
nobody holds yet and they may claim, on the board's own tasks that are still open (`QUEUE`).

`summary(find)` is what stands around the list: how many tasks each tab holds, how many are late and due today, and the
task to do next. The list itself is `design_board.rows` under the same filters, so each count is the total of its tab. Every
read is `frappe.get_list` through `design_board._where`, so the DocPerms and the store register decide what is counted.
`menu_count()` is the total alone, for the menu. Nothing here writes.
"""

import frappe
from vet_erp.contract import access

from vet_design_board.core import design_task_flow as flow
from vet_design_board.screens import design_board

WORK = "design.task.work"
QUEUE = {"assigned": "me_or_claimable", "open": 1, "legacy": 0}
# The columns an open task stands in (`flow.column_of`): each task of the queue is in exactly one.
COLUMNS = (flow.TODO, flow.RETURNED, flow.IN_PROGRESS, flow.SUBMITTED, flow.PAUSED)


@frappe.whitelist(methods=["GET"])
def summary(find: str | None = None) -> dict:
	"""`counts`: the tasks of each column, of all of them (`all`) and of the two the designer works on now (`active`), under the
	text of the search box too, so a tab says how many rows it lists. `overdue`, `due_today` and `next` are of the whole
	queue, whatever is searched."""
	access.require(WORK)
	where, either = design_board._where({**QUEUE, "find": find})
	held = design_board._counts(where, either, QUEUE)
	counts = {column: held.get(column, 0) for column in COLUMNS}
	return {
		"counts": {
			"all": sum(counts.values()),
			design_board.ACTIVE: counts[flow.RETURNED] + counts[flow.IN_PROGRESS],
			**counts,
		},
		"overdue": _count(due="overdue"),
		"due_today": _count(due="today"),
		"next": _next(),
	}


@frappe.whitelist(methods=["GET"])
def menu_count() -> int:
	"""The number beside "Việc thiết kế" in the menu: the tasks of the tab that shows them all."""
	access.require(WORK)
	return _count()


def _count(**more) -> int:
	return design_board._count(*design_board._where({**QUEUE, **more}))


def _next() -> dict | None:
	"""The card of the task to do next: the reader's own work under way first, even with no deadline, then what is waiting to be
	claimed; in each, the earliest deadline."""
	for more in ({"assigned": "me", "status": design_board.ACTIVE}, {"status": flow.TODO}):
		where, either = design_board._where({**QUEUE, **more})
		if found := design_board._first_card(where, either, "due asc"):
			return found
	return None
