"""A designer's queue ("Việc thiết kế", `/design/queue`), for a person with `design.task.work`: the open tasks of the board's
own that are given to them (`QUEUE`), and beside it how many tasks nobody holds yet and they may claim (`CLAIMABLE`,
"Yêu cầu thiết kế"). A task is in one of the two at a time: claiming it moves it from the second to the first.

`summary(find)` is what stands around the list: how many tasks each group holds, how many of those that wait for the
designer are late and how many are due by the end of today, and the task to do next. The list itself is
`design_board.rows` under the same filters, so each count is the total of its group. Every read is `frappe.get_list`
through `design_board._where`, so the DocPerms and the store register decide what is counted. `menu_count()` and
`claimable_count()` are the numbers of the menu. Nothing here writes.
"""

from datetime import timedelta

import frappe
from frappe.utils import get_datetime, now_datetime
from vet_erp.contract import access

from vet_design_board.core import design_task_flow as flow
from vet_design_board.screens import design_board

WORK = "design.task.work"
QUEUE = {"assigned": "me", "open": 1, "legacy": 0}
CLAIMABLE = {"assigned": "claimable", "legacy": 0}
# The columns an open task stands in (`flow.column_of`): each task of the queue is in exactly one.
COLUMNS = (flow.TODO, flow.RETURNED, flow.IN_PROGRESS, flow.SUBMITTED, flow.PAUSED)
# Those that wait for the designer; a task handed in waits for whoever decides it, a paused one for the work to resume.
WAITING = (flow.TODO, flow.IN_PROGRESS, flow.RETURNED)


@frappe.whitelist(methods=["GET"])
def summary(find: str | None = None) -> dict:
	"""`counts`: the tasks of each column, of all of them (`all`) and of the two the designer works on now (`active`), under the
	text of the search box too, so a tab says how many rows it lists. `overdue`, `due_today` and `next` are of the tasks
	that wait for the designer, whatever is searched: `overdue` is past its deadline now, `due_today` is not yet and will
	be by midnight, so no task is in both."""
	access.require(WORK)
	where, either = design_board._where({**QUEUE, "find": find})
	held = design_board._counts(where, either, QUEUE)
	counts = {column: held.get(column, 0) for column in COLUMNS}
	now = now_datetime()
	midnight = get_datetime(now.date()) + timedelta(days=1)
	return {
		"counts": {
			"all": sum(counts.values()),
			design_board.ACTIVE: counts[flow.RETURNED] + counts[flow.IN_PROGRESS],
			**counts,
		},
		"overdue": _waiting(["deadline", "is", "set"], ["deadline", "<", now]),
		"due_today": _waiting(["deadline", ">=", now], ["deadline", "<", midnight]),
		"next": _next(),
	}


@frappe.whitelist(methods=["GET"])
def menu_count() -> int:
	"""The number beside "Việc thiết kế" in the menu: the tasks that wait for the designer."""
	access.require(WORK)
	return _waiting()


@frappe.whitelist(methods=["GET"])
def claimable_count() -> int:
	"""The number beside "Yêu cầu thiết kế" in the menu: the tasks nobody holds that the reader may claim."""
	access.require(WORK)
	return design_board._count(*design_board._where(CLAIMABLE))


def _waiting(*more: list) -> int:
	"""How many tasks of the queue wait for the designer, under the filters `more` as well."""
	where, either = design_board._where(QUEUE)
	return design_board._count([*where, flow.or_fix_pending(["status", "in", list(WAITING)]), *more], either)


def _next() -> dict | None:
	"""The card of the task to do next: the reader's own work under way first, even with no deadline, then what they have
	not started; in each, the earliest deadline."""
	for more in ({"status": design_board.ACTIVE}, {"status": flow.TODO}):
		where, either = design_board._where({**QUEUE, **more})
		if found := design_board._first_card(where, either, "due asc"):
			return found
	return None
