# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""A kind of design work and the points it is worth. Tasks keep the category they were scored with, so a category is
turned off, never deleted."""

from frappe.model.document import Document

from vet_erp.vet_design.design_board_setup import refuse_delete


class VETDesignCategory(Document):
	def on_trash(self):
		refuse_delete()
