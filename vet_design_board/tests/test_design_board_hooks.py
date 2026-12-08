"""What the design board registers with vet_erp through its hooks (`design_board_hooks`), as the site reads them."""

import frappe
from frappe.tests import IntegrationTestCase
from vet_erp.vet_governance import store_bound
from vet_erp.vet_governance.store_bound_register import HAS_PERMISSION, QUERY_CONDITIONS

from vet_design_board import design_board_hooks as board
from vet_design_board import design_task
from vet_design_board.design_board_setup import CATEGORY, TASK
from vet_design_board.tests.design_board_testing import CATEGORY_NAME, DRAWER, SELLER_A, DesignBoardCase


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


class TestAHeldFileStays(DesignBoardCase):
	"""Registering the DocTypes is not the rule. The person who uploaded the file is the one Frappe would let delete
	it, so a refusal, with the bytes still there, is the keep rule of vet_erp."""

	def test_the_uploader_cannot_delete_a_file_a_task_holds_and_can_delete_one_nothing_holds(self):
		self.store("ABC")
		category = frappe.db.get_value(CATEGORY, {"category_name": CATEGORY_NAME})
		task = self.as_user(
			SELLER_A,
			design_task.create,
			work_type="design",
			design_store="ABC",
			category=category,
		)["task"]
		held = self.file(DRAWER, TASK, task)
		loose = self.file(DRAWER, None, None)

		with self.assertRaises(frappe.PermissionError):
			self.as_user(DRAWER, frappe.delete_doc, "File", held.name)
		self.assertEqual(frappe.db.get_value("File", held.name, "attached_to_name"), task)
		self.assertEqual(frappe.get_doc("File", held.name).get_content(encodings=[]), b"kept")

		self.as_user(DRAWER, frappe.delete_doc, "File", loose.name)
		self.assertFalse(frappe.db.exists("File", loose.name))

	def file(self, user: str, doctype: str | None, name: str | None):
		def upload():
			values = {"attached_to_doctype": doctype, "attached_to_name": name} if doctype else {}
			return frappe.get_doc(
				{"doctype": "File", "file_name": "kept.png", "content": b"kept", "is_private": 1, **values}
			).insert(ignore_permissions=True)

		return self.as_user(user, upload)
