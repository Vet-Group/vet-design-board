"""Creates the board's Custom Fields on `VET Design Request` after every migrate (`core.request_fields`)."""

import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_fields

from vet_design_board.core.request_fields import FIELDNAMES, FIELDS, REQUEST


def ensure() -> None:
	"""The Custom Fields, unless vet_erp still ships any of them as a standard field: Frappe refuses a Custom Field with
	the fieldname of a standard one, which would stop the migrate on an erp release that has not dropped them yet."""
	if frappe.db.exists("DocField", {"parent": REQUEST, "fieldname": ["in", FIELDNAMES]}):
		return
	create_custom_fields({REQUEST: [dict(field) for field in FIELDS]}, update=True)
