# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""A design task of the design board. Its moves are conditional UPDATEs in `vet_design.design_task`, which also
inserts its rounds and events one row at a time; a whole document is saved only when the service creates a task and
when the Lark import takes one over. Desk, REST and scripts are refused, and a task is never deleted or renamed."""

import frappe
from frappe.model.document import Document

from vet_design_board.design_board_setup import IMPORT_FLAG, TASK, TASK_WRITE, refuse_delete, refuse_unless


class VETDesignTask(Document):
	def validate(self):
		refuse_unless(TASK_WRITE)
		if self.is_legacy:
			refuse_unless(IMPORT_FLAG)

	def add_comment(self, comment_type="Comment", text=None, comment_email=None, comment_by=None):
		"""Frappe tells the task here of each File attached to it, once the File is there, and of each taken off, while it is
		still there: when one is marked as the customer's photo, the task keeps that (`brief_image`)."""
		if comment_type in ("Attachment", "Attachment Removed"):
			from vet_design_board import brief_image

			brief_image.withhold_if_marked(self.name)
		return super().add_comment(comment_type, text, comment_email, comment_by)

	def on_trash(self):
		refuse_delete()

	def before_rename(self, old, new, merge=False):
		refuse_delete()


def on_doctype_update():
	# The board's column reads filter `status` and order `is_legacy, deadline`; a scoped screen filters `work_type`.
	frappe.db.add_index(TASK, ["status", "is_legacy", "deadline"])
	frappe.db.add_index(TASK, ["work_type", "status"])
