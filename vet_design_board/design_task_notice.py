"""What a move of a design task tells people (`design_task` calls `after_move` once the move is written).

- A notice in the bell (`notices.notify_record`) and a Web Push, per move (`TOLD`), to a person who may
  read the task and did not make the move; a general design task made with no designer (it waits for the Creative Lead
  to give it out) also reaches the bell of every Creative Lead who may read the task. A submission rings only the person
  who asked (a Creative Lead who asked decides it); other leads find it on the approval screen. A push that
  cannot be queued goes to the Error Log and never fails the move.
- A comment and a pause tell the other party in the bell only (`TOLD`): the designer when anyone but the designer makes
  them, the person who asked when the designer does.
- `vet_design_task` with the task's name only, after the commit (`tell_board`; also from `task_cover` when a hand-in
  changed the card's cover), to each person who holds the board's feature and
  may read the task (`_readers`), never to the whole site, whose room every System User joins (design partners and
  people of other stores too). Each board reads again through the read rules.
- A card to the store's Lark groups (`design_lark`): to the designers group when a task any designer may take is made
  (a sibling, a revision and a replacement too; not a general design task with no designer), to the store group at
  every submission with that round's number, and for a comment to the designers group again, at most one a task in
  15 minutes. A fix asked of an order task sends the designer the card of a task sent back. An order task has no
  submission to decide, so no card goes to the store group. No other move sends one.
- The bell of an order task opens the order item, not the board, for a person who asked for its file and does not read
  the board (`_tell`).
"""

import frappe
from frappe import _
from frappe.utils import cint
from frappe.utils.user import get_users_with_role
from vet_erp.contract import access, notices
from vet_erp.contract.notices import push as push_to

from vet_design_board import design_board_hooks, design_lark
from vet_design_board.core import design_lark_card
from vet_design_board.core.design_points import points_owner
from vet_design_board.design_board_setup import CREATIVE_LEAD, FULFILLMENT, ORDER_LINE, TASK

REALTIME = "vet_design_task"
NEW, FIX, CHECK = "Task thiết kế mới", "Sửa thiết kế", "Duyệt thiết kế"
# The bell of the Creative Leads for a general design task made with no designer.
WAITS_FOR_LEAD = "Chờ giao việc"
# What a comment and a pause tell: the party who did not make it (`_tell`).
OTHER_PARTY = "other_party"
# action -> (the task's field naming who is told, words of the bell or None, title of the push or None)
TOLD = {
	"create": ("designer", "Được giao việc", NEW),
	"revise": ("designer", "Được giao việc", NEW),
	"assign": ("designer", "Được giao việc", NEW),
	"claim": ("requested_by", "Đã nhận việc", None),
	"unclaim": ("requested_by", "Đã trả lại việc", None),
	"submit": ("requested_by", "Chờ duyệt", CHECK),
	# The round waiting for a decision changed: whoever asked looks again before deciding.
	"edit_submission": ("requested_by", "Kết quả đã sửa", None),
	# The designer took that round back to keep working: nothing waits for a decision until the next submit.
	"recall_submission": ("requested_by", "Kết quả đã rút về làm", None),
	"approve": ("designer", "Đã duyệt", "Đã duyệt"),
	"return": ("designer", "Trả sửa", FIX),
	"withdraw_approval": ("designer", "Rút duyệt", None),
	# The Creative Lead scored the task by another category, so its points change.
	"change_category": ("designer", "Đổi loại thiết kế", None),
	# The reason stays in the history of the task: the bell never says it.
	"pause": (OTHER_PARTY, "Task tạm ngưng", None),
	"void": ("designer", "Task đã huỷ", None),
	"withdraw": ("designer", "Yêu cầu đã được rút", None),
	# An order task (`design_order`): the file the designer submitted is in the order; Fulfillment asks for a fix.
	"submit_order": ("requested_by", "File đã vào đơn", None),
	"request_fix": ("designer", "Trả sửa", FIX),
	"cancel_fix": ("designer", "Yêu cầu sửa đã huỷ", None),
	# The file was in use at the item already, or another file is: the task is done, the order is as it was.
	"submit_order_same": ("requested_by", "File giống file đang dùng trong đơn", None),
	"submit_order_kept": ("requested_by", "Đơn đang dùng một file khác", None),
	# The designer handed the print file in as a link on the NAS: the order is as it was, the link is on the task.
	"submit_order_link": ("requested_by", "Đã có link file in", None),
	"comment": (OTHER_PARTY, "Bình luận mới", None),
}


def after_move(name: str, action: str) -> None:
	task = frappe.db.get_value(
		TASK,
		name,
		[
			"name",
			"status",
			"sku",
			"designer",
			"first_designer",
			"requested_by",
			"rounds_count",
			"order_line",
			"work_type",
			"fix_requested",
		],
		as_dict=True,
	)
	# A general design task made with no designer waits for the Creative Lead to give it out (`flow.claim_problem`).
	waits_for_lead = action in ("create", "revise") and task.work_type == "design" and not task.designer
	if action in TOLD:
		_tell(task, action, *TOLD[action])
	if waits_for_lead:
		_tell_leads(task, WAITS_FOR_LEAD, {frappe.session.user})
	if action in ("create", "revise") and not waits_for_lead:
		# The designers group hears of a task any designer may take; one the lead gives out reaches its designer.
		design_lark.queue(name, "created")
	elif action == "submit":
		design_lark.queue(name, "submitted", task.rounds_count)
	elif action == "comment":
		design_lark.queue_comment(name, frappe.session.user)
	if action == "assign" and cint(task.fix_requested):
		# A pending fix given on is a fix to make, with its 24 h, not a new task.
		design_lark.queue_designer(name, design_lark_card.FIX, cint(task.rounds_count))
	elif action in ("create", "revise", "assign"):
		design_lark.queue_designer(name, design_lark_card.ASSIGNED, cint(task.rounds_count))
	elif action in ("return", "request_fix"):
		design_lark.queue_designer(name, design_lark_card.FIX, cint(task.rounds_count))
	tell_board(name)


def _tell_leads(task, words: str, skipped: set) -> None:
	"""The bell of every Creative Lead but those `skipped`; `notify_record` gives it only to a lead who reads the task."""
	for lead in sorted(set(get_users_with_role(CREATIVE_LEAD)) - skipped):
		notices.notify_record(TASK, lead, task.name, f"{_(words)}: {task.sku}")


def fix_given_away(name: str, previous: str) -> None:
	"""The designer who had a pending fix is told it was given to another."""
	task = frappe.db.get_value(TASK, name, ["name", "sku", "order_line"], as_dict=True)
	task.previous = previous
	_tell(task, "assign", "previous", "Việc sửa đã giao cho người khác", None)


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


def _tell(task, action: str, field: str, bell: str | None, push: str | None) -> None:
	if field == OTHER_PARTY:
		# What the designer does is for the person who asked, what anyone else does for the designer; never for its author.
		field = "requested_by" if frappe.session.user == task.designer else "designer"
	# The points of a rescored order task are its first designer's, whoever holds a fix of it now.
	user = (
		points_owner(task.work_type, task.designer, task.first_designer)
		if action == "change_category"
		else task.get(field)
	)
	if not user or user == frappe.session.user:
		return
	if not frappe.has_permission(TASK, "read", task.name, user=user):
		# A Fulfillment person who asked for an order file may not read the board: the bell opens the order item (the
		# line is a subject of the bell, `NOTICE_SUBJECTS`), which `notify_record` gives only to who reads it.
		if bell and task.order_line and access.allows(FULFILLMENT, user):
			notices.notify_record(ORDER_LINE, user, task.order_line, f"{_(bell)}: {task.sku}")
		return
	if bell:
		notices.notify_record(TASK, user, task.name, f"{_(bell)}: {task.sku}")
	if push:
		push_to(user, _(push), task.sku, push_link(task.name, decide=action == "submit"))
