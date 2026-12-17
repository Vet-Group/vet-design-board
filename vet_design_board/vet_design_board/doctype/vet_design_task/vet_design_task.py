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

	def on_trash(self):
		refuse_delete()

	def before_rename(self, old, new, merge=False):
		refuse_delete()


def on_doctype_update():
	# The board's column reads filter `status` and order `is_legacy, deadline`; a scoped screen filters `work_type`.
	frappe.db.add_index(TASK, ["status", "is_legacy", "deadline"])
	frappe.db.add_index(TASK, ["work_type", "status"])
