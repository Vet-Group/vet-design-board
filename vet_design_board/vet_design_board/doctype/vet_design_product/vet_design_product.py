# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""A product code that starts a SKU of the design board (`core.design_sku`): upper-case letters and digits joined by
single hyphens, and never the `VIDEO` prefix of a video SKU. Turned off, never deleted: SKUs carry it."""

import frappe
from frappe.model.document import Document

from vet_design_board.core import design_sku as core_sku
from vet_design_board.design_board_setup import refuse_delete


class VETDesignProduct(Document):
	def validate(self):
		if self.is_new() and (problem := core_sku.code_problem(self.product_code)):
			frappe.throw(problem)

	def on_trash(self):
		refuse_delete()

	def before_rename(self, old, new, merge=False):
		refuse_delete()
