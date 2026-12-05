# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""A kind of design work and the points it is worth. Tasks keep the category they were scored with, so a category is
turned off, never deleted. Points are pay: whatever path saves them (the catalog screen, the Desk, the REST API), a
change of the value is a Sensitive Action Log row."""

import frappe
from frappe import _
from frappe.model.document import Document

from vet_erp.vet_design.design_board_setup import refuse_delete
from vet_erp.vet_governance.sensitive import log_sensitive_action

# The most a unit of design work is worth; a category's points beyond it are a typing mistake.
MAX_POINTS = 1000


class VETDesignCategory(Document):
	def validate(self):
		if not 0 <= (self.points or 0) <= MAX_POINTS:
			frappe.throw(_("Điểm phải từ 0 đến {0} cho mỗi đơn vị.").format(MAX_POINTS))

	def on_update(self):
		before = self.get_doc_before_save()
		if before and self.has_value_changed("points"):
			log_sensitive_action(
				"design_category_points_changed",
				f"{self.doctype}/{self.name}",
				f"{self.category_name}: {before.points!r} -> {self.points!r}",
			)

	def on_trash(self):
		refuse_delete()
