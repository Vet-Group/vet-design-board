import frappe
from frappe.tests import IntegrationTestCase


class TestInstall(IntegrationTestCase):
	def test_the_app_is_installed_with_its_module(self):
		self.assertIn("vet_design_board", frappe.get_installed_apps())
		self.assertEqual(
			frappe.db.get_value("Module Def", "VET Design Board", "app_name"), "vet_design_board"
		)

	def test_it_requires_erpnext_and_vet_erp(self):
		self.assertEqual(
			frappe.get_hooks("required_apps", app_name="vet_design_board"), ["erpnext", "vet_erp"]
		)
