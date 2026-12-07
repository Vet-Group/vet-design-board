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
