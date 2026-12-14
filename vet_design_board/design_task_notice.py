"""What a move of a design task tells people (`design_task` calls `after_move` once the move is written).

- A ToDo for the person the task waits on, written as `design_request._task_for_requester` writes one: the designer
  while it is to do or in progress ("Task thiết kế mới") or returned ("Sửa thiết kế"), the person who asked while it
  is submitted ("Duyệt thiết kế"). Every other open ToDo of the task is closed, so a paused, done or void task has
  none. My Work lists them (`vet_contract.MY_WORK_KINDS`); they follow the task's store through the store register.
- A notice in the bell (`notices.notify_record`) and a Web Push, per move (`TOLD`), to a person who may
  read the task and did not make the move; a submission also reaches the bell of every Creative Lead who may read the
  task. A push that cannot be queued goes to the Error Log and never fails the move.
- A comment tells the other party in the bell only (`TOLD`): the designer when anyone but the designer writes, the person
  who asked when the designer does.
- `vet_design_task` with the task's name only, after the commit (`tell_board`; also from `task_cover` when a hand-in
  changed the card's cover), to each person who holds the board's feature and
  may read the task (`_readers`), never to the whole site, whose room every System User joins (design partners and
  people of other stores too). Each board reads again through the read rules.
- A card to the store's Lark groups (`design_lark`): to the designers group when a task is made (a sibling, a revision
  and a replacement too), to the store group at every submission with that round's number, and for a comment to the
  designers group again, at most one a task in 15 minutes. No other move sends one.
"""

import frappe
from frappe import _
from frappe.utils import cint, getdate
from frappe.utils.user import get_users_with_role
from vet_erp.contract import access, notices
from vet_erp.contract.notices import push as push_to

from vet_design_board import design_board_hooks, design_lark
from vet_design_board.core import design_lark_card
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import CREATIVE_LEAD, TASK

REALTIME = "vet_design_task"
NEW, FIX, CHECK = "Task thiết kế mới", "Sửa thiết kế", "Duyệt thiết kế"
# The moves that can change whom the task waits on; `update`, `annotate` and `void_sku` only refresh the boards.
WAITS_CHANGE = frozenset(
	{
		"create",
		"revise",
		"assign",
		"claim",
		"unclaim",
		"submit",
		"approve",
		"return",
		"pause",
		"resume",
		"void",
		"withdraw",
	}
)
# What a comment tells: the party the commenter is not (`_tell`).
OTHER_PARTY = "other_party"
# action -> (the task's field naming who is told, words of the bell or None, title of the push or None)
TOLD = {
	"create": ("designer", "Được giao việc", NEW),
	"revise": ("designer", "Được giao việc", NEW),
	"assign": ("designer", "Được giao việc", NEW),
	"claim": ("requested_by", "Đã nhận việc", None),
	"unclaim": ("requested_by", "Đã trả lại việc", None),
	"submit": ("requested_by", "Chờ duyệt", CHECK),
	"approve": ("designer", "Đã duyệt", "Đã duyệt"),
	"return": ("designer", "Trả sửa", FIX),
	"pause": ("designer", "Task tạm ngưng", None),
	"void": ("designer", "Task đã huỷ", None),
	"withdraw": ("designer", "Yêu cầu đã được rút", None),
	"comment": (OTHER_PARTY, "Bình luận mới", None),
}


def after_move(name: str, action: str) -> None:
	task = frappe.db.get_value(
		TASK,
		name,
		["name", "status", "sku", "designer", "requested_by", "deadline", "rounds_count"],
		as_dict=True,
	)
	if action in WAITS_CHANGE:
		_todo(task)
	if action in TOLD:
		_tell(task, action, *TOLD[action])
	if action == "submit":
		# The Creative Lead runs the board: every submission waits for a decision, so their bell hears of it too.
		for lead in sorted(set(get_users_with_role(CREATIVE_LEAD)) - {task.requested_by}):
			notices.notify_record(TASK, lead, task.name, f"{_(TOLD['submit'][1])}: {task.sku}")
	if action in ("create", "revise"):
		design_lark.queue(name, "created")
	elif action == "submit":
		design_lark.queue(name, "submitted", task.rounds_count)
	elif action == "comment":
		design_lark.queue_comment(name, frappe.session.user)
	if action in ("create", "revise", "assign"):
		design_lark.queue_designer(name, design_lark_card.ASSIGNED, cint(task.rounds_count))
	elif action == "return":
		design_lark.queue_designer(name, design_lark_card.FIX, cint(task.rounds_count))
	tell_board(name)


def tell_board(name: str) -> None:
	"""Tell each open board that may read task `name` that its card changed: the board reads that card again."""
	for user in sorted(_readers(name)):
		frappe.publish_realtime(REALTIME, {"task": name}, user=user, after_commit=True)


def _readers(name: str) -> set[str]:
	"""The enabled people with a role that reads the board who may read task `name` (its store, through the store
	register)."""
	roles = sorted(access.roles_of("design.board.read"))
	holders = frappe.get_all(
		"Has Role", filters={"parenttype": "User", "role": ["in", roles]}, pluck="parent"
	)
	# Administrator holds every role without a row for it.
	users = frappe.get_all(
		"User", filters={"name": ["in", sorted({*holders, "Administrator"})], "enabled": 1}, pluck="name"
	)
	doc = frappe.get_doc(TASK, name)
	return {user for user in users if frappe.has_permission(TASK, "read", doc=doc, user=user)}


def push_link(name: str, decide: bool = False) -> str:
	"""Where a push about a task opens it; a submission opens the decision box too."""
	return f"/workspace{design_board_hooks.task_link(name)}" + ("&decide=1" if decide else "")


def _waits_on(task) -> tuple[str | None, str | None]:
	"""Who the task waits on, and the words of their ToDo."""
	if task.status in (flow.TODO, flow.IN_PROGRESS, flow.RETURNED):
		return task.designer, FIX if task.status == flow.RETURNED else NEW
	if task.status == flow.SUBMITTED:
		return task.requested_by, CHECK
	return None, None


def _todo(task) -> None:
	"""Keep the open ToDo of the person the task waits on, close every other, and open theirs when it is missing."""
	user, words = _waits_on(task)
	text = f"{_(words)}: {task.sku}" if user else None
	kept = False
	for todo in frappe.get_all(
		"ToDo",
		filters={"reference_type": TASK, "reference_name": task.name, "status": "Open"},
		fields=["name", "allocated_to", "description"],
	):
		if not kept and todo.allocated_to == user and todo.description == text:
			kept = True
			continue
		# Through the document: ToDo's controller takes the person off the task's `_assign` and notes the end of
		# the assignment on its timeline, which a write of the status alone skips.
		closed = frappe.get_doc("ToDo", todo.name)
		closed.status = "Closed"
		closed.save(ignore_permissions=True)
	if user and not kept:
		frappe.get_doc(
			{
				"doctype": "ToDo",
				"reference_type": TASK,
				"reference_name": task.name,
				"allocated_to": user,
				"description": text,
				"priority": "Medium",
				"date": getdate(task.deadline) if task.deadline else None,
				"assigned_by": frappe.session.user,
			}
		).insert(ignore_permissions=True)


def _tell(task, action: str, field: str, bell: str | None, push: str | None) -> None:
	if field == OTHER_PARTY:
		# The designer's comment is for the person who asked, anyone else's for the designer; never for its author.
		field = "requested_by" if frappe.session.user == task.designer else "designer"
	user = task.get(field)
	if (
		not user
		or user == frappe.session.user
		or not frappe.has_permission(TASK, "read", task.name, user=user)
	):
		return
	if bell:
		notices.notify_record(TASK, user, task.name, f"{_(bell)}: {task.sku}")
	if push:
		push_to(user, _(push), task.sku, push_link(task.name, decide=action == "submit"))
