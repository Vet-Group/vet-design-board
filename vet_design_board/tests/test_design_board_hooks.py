"""What the design board registers with vet_erp, through its hooks (`hooks.py`) and its registration file
(`vet_contract.py`), as the site reads them."""

import io

import frappe
from frappe.tests import IntegrationTestCase
from PIL import Image, PngImagePlugin
from vet_erp.contract import registration, testing

from vet_design_board import design_task, vet_contract
from vet_design_board.design_board_setup import CATEGORY, TASK
from vet_design_board.tests.design_board_testing import CATEGORY_NAME, LEAD, SELLER_A, DesignBoardCase


class TestDesignBoardHooks(IntegrationTestCase):
	def test_the_two_design_hooks_reach_the_site(self):
		for hook, path in (
			("vet_design_scope_doctypes", "vet_design_board.design_board_hooks.DESIGN_SCOPE"),
			("vet_design_store_doctype", "vet_design_board.design_board_hooks.DESIGN_STORE"),
		):
			self.assertIn(path, frappe.get_hooks(hook), hook)
			self.assertIsNotNone(frappe.get_attr(path), hook)

	def test_its_records_follow_the_store_register(self):
		conditions, permissions = (
			frappe.get_hooks("permission_query_conditions"),
			frappe.get_hooks("has_permission"),
		)
		self.assertLessEqual(set(vet_contract.STORE_BOUND), testing.store_bound_registered())
		for doctype in vet_contract.STORE_BOUND:
			self.assertIn(registration.QUERY_CONDITIONS, conditions.get(doctype, []), doctype)
			self.assertIn(registration.HAS_PERMISSION, permissions.get(doctype, []), doctype)

	def test_the_files_of_a_task_are_kept(self):
		# vet_erp lets no one but an admin delete a File attached to a record of these: a round, its pins and the
		# task's cover hold the File by its URL, as the picture of a category does.
		self.assertTrue({"VET Design Task", "VET Design Category"} <= vet_contract.KEPT_FILES)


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
		held, content = self.file(SELLER_A, TASK, task)
		loose, _ = self.file(SELLER_A, None, None)

		with self.assertRaises(frappe.PermissionError):
			self.as_user(SELLER_A, frappe.delete_doc, "File", held.name)
		self.assertEqual(frappe.db.get_value("File", held.name, "attached_to_name"), task)
		self.assertEqual(frappe.get_doc("File", held.name).get_content(encodings=[]), content)

		self.as_user(SELLER_A, frappe.delete_doc, "File", loose.name)
		self.assertFalse(frappe.db.exists("File", loose.name))
		self.assertEqual(frappe.get_doc("File", held.name).get_content(encodings=[]), content)

	def test_a_category_keeps_its_uploaded_file_but_an_admin_can_delete_it(self):
		category = frappe.db.get_value(CATEGORY, {"category_name": CATEGORY_NAME})
		held, content = self.file(LEAD, CATEGORY, category)
		with self.assertRaises(frappe.PermissionError):
			self.as_user(LEAD, frappe.delete_doc, "File", held.name)
		self.assertEqual(frappe.get_doc("File", held.name).get_content(encodings=[]), content)
		frappe.delete_doc("File", held.name)
		self.assertFalse(frappe.db.exists("File", held.name))

	def file(self, user: str, doctype: str | None, name: str | None):
		image = io.BytesIO()
		metadata = PngImagePlugin.PngInfo()
		metadata.add_text("test", frappe.generate_hash())
		Image.new("RGB", (8, 8)).save(image, format="PNG", pnginfo=metadata)
		content = image.getvalue()

		def upload():
			values = {"attached_to_doctype": doctype, "attached_to_name": name} if doctype else {}
			return frappe.get_doc(
				{"doctype": "File", "file_name": "kept.png", "content": content, "is_private": 1, **values}
			).insert(ignore_permissions=True)

		return self.as_user(user, upload), content
