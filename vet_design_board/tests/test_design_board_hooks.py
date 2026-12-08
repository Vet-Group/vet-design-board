"""What the design board registers with vet_erp through its hooks (`design_board_hooks`), as the site reads them."""

import frappe
from frappe.tests import IntegrationTestCase
from vet_erp.vet_governance import store_bound
from vet_erp.vet_governance.store_bound_register import HAS_PERMISSION, QUERY_CONDITIONS

from vet_design_board import design_board_hooks as board


class TestDesignBoardHooks(IntegrationTestCase):
	def test_every_hook_of_the_board_reaches_the_site(self):
		for hook, path in board.HOOKS.items():
			self.assertIn(path, frappe.get_hooks(hook), hook)
			self.assertIsNotNone(frappe.get_attr(path), hook)

	def test_its_records_follow_the_store_register(self):
		conditions, permissions = (
			frappe.get_hooks("permission_query_conditions"),
			frappe.get_hooks("has_permission"),
		)
		self.assertLessEqual(set(board.STORE_BOUND), store_bound.registered())
		for doctype in board.STORE_BOUND:
			self.assertIn(QUERY_CONDITIONS, conditions.get(doctype, []), doctype)
			self.assertIn(HAS_PERMISSION, permissions.get(doctype, []), doctype)

	def test_the_files_of_a_task_are_kept(self):
		# vet_erp lets no one but an admin delete a File attached to a record of these: a round, its pins and the
		# task's cover hold the File by its URL, as the picture of a category does.
		kept = {
			doctype
			for path in frappe.get_hooks("vet_kept_file_doctypes")
			for doctype in frappe.get_attr(path)
		}
		self.assertTrue({"VET Design Task", "VET Design Category"} <= kept)
