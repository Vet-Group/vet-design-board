# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""A note pinned on a point of an image of a design task's round. Only `vet_design.design_pins` adds or deletes one,
under its flag; Desk, REST and scripts are refused, and a pin is never renamed."""

from frappe.model.document import Document

from vet_erp.vet_design.design_board_setup import PIN_WRITE, refuse_delete, refuse_unless


class VETDesignPin(Document):
	def validate(self):
		refuse_unless(PIN_WRITE)

	def on_trash(self):
		refuse_unless(PIN_WRITE)

	def before_rename(self, old, new, merge=False):
		refuse_delete()
