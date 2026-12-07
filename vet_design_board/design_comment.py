"""Comments on a design task: a short plain text any person who may read the task writes on it, shown in the sheet of the
task (`design_board.task`) with the round the task was in, oldest first.

- Whoever may read the task may comment: `design_task._task` checks the feature `design.board.read` and the store, so a
  task of another store answers like one that does not exist. A task taken over from Lark is read-only; a done or a
  voided one still takes comments.
- `add_comment` is the one writer, under the flag of the DocType. A person may write `PER_MINUTE` comments a minute. The
  comment is a row of its own, so writing one never rewrites the task. There is no edit and no delete.
- A comment tells the other party in the bell and queues one Lark card of the designers group (`design_task_notice`). A
  note handed in with a submission (`design_task.submit`) is the first comment of that round and tells nobody more than
  the submission does.
- The text is a person's: it is never logged, put in a history note, a notice or a card.
"""

import frappe
from frappe import _
from frappe.utils import add_to_date, cint, now_datetime

from vet_erp.vet_design import design_task_notice
from vet_erp.vet_design.design_board_setup import COMMENT, COMMENT_WRITE, TASK, writing
from vet_erp.vet_design.design_task import READ_ONLY, _clean, _task

MAX_BODY = 2000
PER_MINUTE = 10


def body_of(value) -> str:
	"""The text of a comment as it will be stored: trimmed, not empty and at most `MAX_BODY` characters long (as typed)."""
	if not isinstance(value, str):
		frappe.throw(_("Bình luận phải là chữ."))
	text = value.strip()
	if len(text) > MAX_BODY:
		frappe.throw(_("Bình luận tối đa {0} ký tự.").format(MAX_BODY))
	text = _clean(text).strip()
	if not text:
		frappe.throw(_("Cần nội dung bình luận."))
	return text


def note_of(value) -> str | None:
	"""The note of a submission: nothing when left empty, otherwise a comment's text."""
	return None if value is None or (isinstance(value, str) and not value.strip()) else body_of(value)


def write(task: str, body: str) -> str:
	"""Add the comment `body` (already checked) of the session user to `task`, in the round the task is in."""
	with writing(COMMENT_WRITE):
		return (
			frappe.get_doc(
				{
					"doctype": COMMENT,
					"task": task,
					"round_no": cint(frappe.db.get_value(TASK, task, "rounds_count")),
					"author": frappe.session.user,
					"body": body,
				}
			)
			.insert(ignore_permissions=True)
			.name
		)


@frappe.whitelist(methods=["POST"])
def add_comment(name: str, body: str) -> str:
	"""Comment on task `name`; the name of the comment."""
	doc = _task(name, "design.board.read")
	if doc.is_legacy:
		frappe.throw(_(READ_ONLY))
	text = body_of(body)
	recent = frappe.db.count(
		COMMENT, {"author": frappe.session.user, "creation": [">", add_to_date(now_datetime(), minutes=-1)]}
	)
	if recent >= PER_MINUTE:
		frappe.throw(_("Bạn bình luận quá nhanh, thử lại sau ít phút."))
	comment = write(doc.name, text)
	design_task_notice.after_move(doc.name, "comment")
	return comment
