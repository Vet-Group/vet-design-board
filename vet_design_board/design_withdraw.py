"""Withdrawing a design task: the person who asked for it takes the brief back, for a reason, while no round has been
handed in.

- It is the void of `design_task` (status `void`, the SKU it first held voided, the reason kept in `void_reason`), asked
  by the same people who may change the priority (`design_task.may_set_priority`) and refused once a round exists, for a
  task that is done or voided already, and for a row taken over from Lark. The history says `withdrawn`.
- The designer, when one is given, is told in the bell (`design_task_notice.TOLD`). Nobody else is.
- A task of another store answers like one that does not exist (`design_task._task`).
"""

import frappe
from frappe import _
from frappe.utils import cint

from vet_design_board import design_task


@frappe.whitelist(methods=["POST"])
def withdraw(task: str, seen_status: str, reason: str) -> str:
	"""Take back task `task` before any round was handed in; its status, `void`."""
	doc = design_task._task(task, "design.board.read")
	if not design_task.may_set_priority(doc):
		raise frappe.PermissionError
	reason = design_task._reason("withdraw", reason)
	if cint(doc.rounds_count):
		frappe.throw(_("Task đã có kết quả gửi duyệt, không rút yêu cầu được."))
	to = design_task._move(doc, "withdraw", seen_status, where={"rounds_count": (0,)}, void_reason=reason)
	design_task._finish_void(doc, reason)
	return to
