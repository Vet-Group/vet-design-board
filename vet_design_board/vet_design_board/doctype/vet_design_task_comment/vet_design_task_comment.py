# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""A comment on a design task. Only `vet_design.design_comment` adds one, under its flag; Desk, REST and scripts are
refused, and a comment is never edited, deleted or renamed."""

from frappe.model.document import Document

from vet_erp.vet_design.design_board_setup import COMMENT_WRITE, refuse_delete, refuse_unless


class VETDesignTaskComment(Document):
	def validate(self):
		refuse_unless(COMMENT_WRITE)

	def on_trash(self):
		refuse_delete()

	def before_rename(self, old, new, merge=False):
		refuse_delete()
