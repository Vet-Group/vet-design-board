# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""The registry of design board SKUs: one row per SKU string the ERP gave (`minted`, `sibling`) or took over from Lark
(`legacy`). The unique `sku` keeps a string from being given twice; the row of a store's number, void ones included,
keeps the number from being given again. Written only by `vet_design.design_sku`; never deleted or renamed."""

import frappe
from frappe.model.document import Document

from vet_erp.vet_design.design_board_setup import SKU, SKU_WRITE, refuse_delete, refuse_unless


class VETDesignSKU(Document):
	def validate(self):
		refuse_unless(SKU_WRITE)

	def on_trash(self):
		refuse_delete()

	def before_rename(self, old, new, merge=False):
		refuse_delete()


def on_doctype_update():
	# Not unique: a sibling shares its source's number.
	frappe.db.add_index(SKU, ["design_store", "seq"])
