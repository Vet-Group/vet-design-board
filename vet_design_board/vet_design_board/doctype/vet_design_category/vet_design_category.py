# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""A kind of design work and the points it is worth. Tasks keep the category they were scored with, so a category is
turned off, never deleted. Points are pay: whatever path saves them (the catalog screen, the Desk, the REST API), a
change of the value is a Sensitive Action Log row. A product code that no category uses any more once a category moves
off it is turned off, whatever path moved it."""

import frappe
from frappe import _
from frappe.model.document import Document
from vet_erp.vet_governance.sensitive import log_sensitive_action

from vet_design_board.design_board_setup import PRODUCT, refuse_delete

# The most a unit of design work is worth; a category's points beyond it are a typing mistake.
MAX_POINTS = 1000


class VETDesignCategory(Document):
	def validate(self):
		if not 0 <= (self.points or 0) <= MAX_POINTS:
			frappe.throw(_("Điểm phải từ 0 đến {0} cho mỗi đơn vị.").format(MAX_POINTS))
		# Only Fulfillment's editor confirms a code (`design_catalog.set_product_code`): a code changed any other way
		# goes back to the categories without their new code.
		if not self.is_new() and self.has_value_changed("product") and not self.flags.confirms_product:
			self.product_confirmed = 0

	def on_update(self):
		before = self.get_doc_before_save()
		if before and self.has_value_changed("points"):
			log_sensitive_action(
				"design_category_points_changed",
				f"{self.doctype}/{self.name}",
				f"{self.category_name}: {before.points!r} -> {self.points!r}",
			)
		if before and before.product and self.has_value_changed("product"):
			retire_if_unused(before.product)

	def on_trash(self):
		refuse_delete()


def retire_if_unused(product: str) -> None:
	"""Turn `product` off when no category uses it. A video code stays: video tasks pick it, not a category. Both reads
	lock, so a save moving a category onto the code (which reads it under the same lock) waits and then finds it off."""
	row = frappe.db.get_value(PRODUCT, product, ["active", "for_video"], as_dict=True, for_update=True)
	if not row or not row.active or row.for_video:
		return
	if frappe.db.sql(
		"select name from `tabVET Design Category` where product = %s limit 1 for update", product
	):
		return
	doc = frappe.get_doc(PRODUCT, product)
	doc.active = 0
	doc.save(ignore_permissions=True, ignore_version=False)
