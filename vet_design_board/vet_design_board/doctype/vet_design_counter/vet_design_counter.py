# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""The number of a design store. Only the mint (`vet_design.design_sku`) and the Lark import move it, under the row
lock; it never goes down, so a number is never given twice."""

from frappe.model.document import Document

from vet_erp.vet_design.design_board_setup import COUNTER_WRITE, refuse_delete, refuse_unless


class VETDesignCounter(Document):
	def validate(self):
		refuse_unless(COUNTER_WRITE)

	def on_trash(self):
		refuse_delete()

	def before_rename(self, old, new, merge=False):
		refuse_delete()
