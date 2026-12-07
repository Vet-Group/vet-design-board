import frappe
from frappe.tests import IntegrationTestCase

from vet_design_board.patches import module_def
from vet_design_board.rehearsal import DOCTYPES


class TestModuleDefPatch(IntegrationTestCase):
	def test_a_missing_module_def_is_made_for_this_app_and_a_rerun_changes_nothing(self):
		frappe.db.delete("Module Def", {"name": module_def.MODULE})
		module_def.execute()
		self.assertEqual(frappe.db.get_value("Module Def", module_def.MODULE, "app_name"), "vet_design_board")
		modified = frappe.db.get_value("Module Def", module_def.MODULE, "modified")
		module_def.execute()
		self.assertEqual(frappe.db.count("Module Def", {"name": module_def.MODULE}), 1)
		self.assertEqual(frappe.db.get_value("Module Def", module_def.MODULE, "modified"), modified)

	def test_every_board_doctype_is_in_the_module_of_this_app(self):
		modules = {frappe.db.get_value("DocType", doctype, "module") for doctype in DOCTYPES}
		self.assertEqual(modules, {module_def.MODULE})
