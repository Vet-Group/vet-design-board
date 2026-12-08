# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""A product code that starts a SKU of the design board (`core.design_sku`): upper-case letters and digits joined by
single hyphens, and never the `VIDEO` prefix of a video SKU. Turned off, never deleted: SKUs carry it. A code turned off
is turned back on only by a System Manager in the Desk or by a script (which runs as Administrator), never through the
REST API by the people who keep the codes."""

import frappe
from frappe import _
from frappe.model.document import Document

from vet_design_board.core import design_sku as core_sku
from vet_design_board.design_board_setup import refuse_delete

TURNED_OFF = "Mã sản phẩm {0} đã tắt và không bật lại được."


class VETDesignProduct(Document):
	def validate(self):
		if self.is_new() and (problem := core_sku.code_problem(self.product_code)):
			frappe.throw(problem)
		if (
			not self.is_new()
			and self.active
			and self.has_value_changed("active")
			and "System Manager" not in frappe.get_roles()
		):
			frappe.throw(_(TURNED_OFF).format(self.name))

	def on_trash(self):
		refuse_delete()

	def before_rename(self, old, new, merge=False):
		refuse_delete()
