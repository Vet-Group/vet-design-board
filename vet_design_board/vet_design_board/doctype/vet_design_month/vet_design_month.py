# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""A month of the designers' points. `vet_design.design_points` writes it under the month row lock (inputs while
open, the snapshot at the close) and the Lark import writes the months Lark paid; Desk, REST and scripts are refused,
and a month is never deleted or renamed: HR paid from it."""

from frappe.model.document import Document

from vet_erp.vet_design.design_board_setup import MONTH_WRITE, refuse_delete, refuse_unless


class VETDesignMonth(Document):
	def validate(self):
		refuse_unless(MONTH_WRITE)

	def on_trash(self):
		refuse_delete()

	def before_rename(self, old, new, merge=False):
		refuse_delete()
