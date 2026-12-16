"""Pins on the images of a design task's round: a reviewer marks a point of an image and writes a short note there.

- Whoever may decide the latest round of the task, while it waits for the decision, may pin its images and delete
  their own pins; the designer who handed the round in may not, as they may not decide it (`design_task`).
- Once a round is approved or returned, or a newer round is handed in, its pins stay as they are.
- Anyone who reads the task reads every pin of every round, through `design_board.task`.
- Both writes read the task row with a lock first: a decision UPDATEs that row, so a pin and a decision never cross.
  The round rows are read without a lock (a locking read through the `parent` index takes a gap lock). The pins of
  the round are counted with a locking read: a plain one reads the snapshot from before the wait on the task row, and
  misses a pin that a request which held that lock just added.
"""

import os

import frappe
from frappe import _
from frappe.utils import cint

from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import PIN, PIN_WRITE, ROUND, TASK, writing
from vet_design_board.design_task import READ_ONLY, _task, _text
from vet_design_board.task_cover import IMAGE_EXTENSIONS

DECIDE = "design.task.decide"
MAX_NOTE, MAX_PINS = 500, 30
CLOSED = "Lần gửi này đã được duyệt hoặc trả, ghim không đổi được nữa."


def _fraction(value: float) -> float:
	"""A point's place across or down the image, from 0 to 1. Frappe has already made it a float from the type hints of
	`add_pin` (or refused it); NaN and infinity fail the range check too."""
	if not 0 <= value <= 1:
		frappe.throw(_("Vị trí ghim không hợp lệ."))
	return round(value, 4)


def _open_round(doc, round_no) -> frappe._dict:
	"""The round `round_no` of the task, refused unless it is the latest, still waits for a decision and was not handed
	in by the person. Locks the task row until the end of the request."""
	now = frappe.db.get_value(
		TASK, doc.name, ["status", "rounds_count", "is_legacy"], as_dict=True, for_update=True
	)
	if now.is_legacy:
		frappe.throw(_(READ_ONLY))
	if now.status != flow.SUBMITTED or cint(round_no) != now.rounds_count:
		frappe.throw(_(CLOSED))
	row = frappe.db.get_value(
		ROUND,
		{"parent": doc.name, "parenttype": TASK, "round_no": now.rounds_count},
		["designer", "result_files", "decision"],
		as_dict=True,
	)
	if not row or row.decision:
		frappe.throw(_(CLOSED))
	if row.designer == frappe.session.user:
		frappe.throw(_("Không tự ghim kết quả mình gửi."))
	return row


@frappe.whitelist(methods=["POST"])
def add_pin(task: str, round_no: int, file_url: str, x: float, y: float, note: str) -> str:
	"""Pin `note` on the point (`x`, `y`) of image `file_url` of the latest round; the name of the pin."""
	doc = _task(task, DECIDE)
	row = _open_round(doc, round_no)
	if (
		not isinstance(file_url, str)
		or file_url not in (row.result_files or "").split("\n")
		or os.path.splitext(file_url)[1].lower() not in IMAGE_EXTENSIONS
	):
		frappe.throw(_("Chỉ ghim được trên ảnh của lần gửi này."))
	x, y = _fraction(x), _fraction(y)
	# The length as typed (what the page limits): sanitizing makes a note with HTML in it longer.
	if len(note.strip()) > MAX_NOTE:
		frappe.throw(_("Ghi chú ghim tối đa {0} ký tự.").format(MAX_NOTE))
	note = _text(note)
	if not note:
		frappe.throw(_("Cần ghi chú cho ghim."))
	pinned = frappe.db.sql(
		"select count(*) from `tabVET Design Pin` where task = %s and round_no = %s lock in share mode",
		(doc.name, cint(round_no)),
	)[0][0]
	if pinned >= MAX_PINS:
		frappe.throw(_("Mỗi lần gửi ghim tối đa {0} điểm.").format(MAX_PINS))
	with writing(PIN_WRITE):
		pin = frappe.get_doc(
			{
				"doctype": PIN,
				"task": doc.name,
				"round_no": cint(round_no),
				"file_url": file_url,
				"x": x,
				"y": y,
				"note": note,
				"author": frappe.session.user,
			}
		).insert(ignore_permissions=True)
	return pin.name


@frappe.whitelist(methods=["POST"])
def remove_pin(task: str, pin: str) -> None:
	"""Delete one's own pin of the latest round while it waits for a decision."""
	doc = _task(task, DECIDE)
	if not isinstance(pin, str):
		raise frappe.PermissionError
	found = frappe.db.get_value(PIN, {"name": pin, "task": doc.name}, ["round_no", "author"], as_dict=True)
	if not found:
		raise frappe.PermissionError
	if found.author != frappe.session.user:
		frappe.throw(_("Chỉ xoá được ghim của mình."), frappe.PermissionError)
	_open_round(doc, found.round_no)
	frappe.db.delete(PIN, {"name": pin})
