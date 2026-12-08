"""The Module Def of this app's module, before its DocTypes sync.

Frappe finds a DocType's controller through its module's `app_name`. `install-app` makes this row, and a 16.63
migrate syncs Module Defs before the patches; this covers a site where neither happened (a 16.35 migrate, a row deleted
by hand), so the board's DocTypes never sync under a module Frappe cannot place. Running it again changes nothing.
"""

import frappe

MODULE, APP = "VET Design Board", "vet_design_board"


def execute():
	if frappe.db.exists("Module Def", MODULE):
		return
	frappe.get_doc({"doctype": "Module Def", "module_name": MODULE, "app_name": APP}).insert(
		ignore_permissions=True
	)
