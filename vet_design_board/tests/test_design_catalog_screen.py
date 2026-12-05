"""The design catalog screen: the board's readers read it and only the Creative Lead and the System Manager write it; a
write refuses what the form may not hold; a new value of a category's points counts for work approved after it and
leaves done work as it was; a category is turned off, not deleted."""

import frappe

from vet_erp.vet_design.design_board_setup import CATEGORY, PRODUCT, TASK
from vet_erp.vet_design.tests.design_board_testing import CATEGORY_NAME, DRAWER, LEAD, OUTSIDER, SELLER_A
from vet_erp.vet_design.tests.test_design_task_flow import TaskCase
from vet_erp.vet_governance.sensitive import LOG_DOCTYPE
from vet_erp.vet_workspace.screens import design_board, design_catalog


class CatalogCase(TaskCase):
	def save(self, values: dict, name: str | None = None, user: str = LEAD, **kwargs) -> str:
		return self.as_user(user, design_catalog.save_category, values, name, **kwargs)["name"]

	def listed(self, q: str, user: str = LEAD, **kwargs) -> dict[str, frappe._dict]:
		"""The categories whose name holds `q`: the site may hold more categories than a page."""
		return {row.name: row for row in self.as_user(user, design_catalog.categories, q=q, **kwargs)["rows"]}


class TestWhoReadsAndWrites(CatalogCase):
	def test_the_board_readers_read_the_catalog_and_only_the_lead_writes_it(self):
		for user in (SELLER_A, DRAWER, LEAD):
			with self.subTest(user=user):
				self.assertIn(self.mug, self.listed(CATEGORY_NAME, user))
				self.assertIn("MUG", {p.name for p in self.as_user(user, design_catalog.options)["products"]})
		self.assertRaises(frappe.PermissionError, self.as_user, OUTSIDER, design_catalog.categories)
		for user in (SELLER_A, DRAWER, OUTSIDER):
			with self.subTest(user=user):
				self.assertRaises(frappe.PermissionError, self.save, {"points": 9}, self.mug, user=user)
				self.assertRaises(
					frappe.PermissionError,
					self.as_user,
					user,
					design_catalog.save_product,
					{"product_code": "CUP"},
				)
		self.assertEqual(frappe.db.get_value(CATEGORY, self.mug, "points"), 2)
		self.assertFalse(frappe.db.exists(PRODUCT, "CUP"))


class TestCategoryWrites(CatalogCase):
	def test_a_lead_creates_a_category_with_its_supplier_codes_and_finds_it_by_the_filters(self):
		name = self.save(
			{
				"category_name": "Mug hai mặt",
				"product": "MUG",
				"points": 1.5,
				"group_name": "Mug",
				"difficulty": "Dễ",
				"rules": "Chữ to",
				"supplier_refs": [{"supplier": "THG", "ref": "M-2"}, {"supplier": " ", "ref": ""}],
			}
		)
		row = self.listed("hai mặt", filters={"group_name": "Mug", "product": "MUG"})[name]
		self.assertEqual((row.points, row.active, row.rules), (1.5, 1, "Chữ to"))
		self.assertEqual(row.supplier_refs, [{"supplier": "THG", "ref": "M-2"}])
		self.assertIn("Mug", self.as_user(LEAD, design_catalog.options)["groups"])
		self.assertNotIn(name, self.listed("hai mặt", filters={"group_name": "Áo"}))

	def test_a_write_refuses_what_the_form_may_not_hold(self):
		for values in (
			{"points": 1},
			{"category_name": "Không điểm"},
			{"category_name": "Âm", "points": -1},
			{"category_name": "Chữ", "points": "2"},
			{"category_name": "Lạ", "points": 1, "owner": "x"},
			{"category_name": CATEGORY_NAME.upper(), "points": 1},
			{"category_name": "Không sản phẩm", "points": 1, "product": "NOPE"},
			{"category_name": "Dài", "points": 1, "group_name": "x" * 141},
			{"category_name": "Mã", "points": 1, "supplier_refs": [{"supplier": "A", "price": 1}]},
		):
			with self.subTest(values=values):
				self.assertRaises(frappe.ValidationError, self.save, values)
		frappe.db.set_value(PRODUCT, "TEE", "active", 0)
		self.assertRaises(
			frappe.ValidationError, self.save, {"category_name": "Áo tắt", "points": 1, "product": "TEE"}
		)
		# A category keeps the product it has, even once that product is turned off.
		self.save({"points": 4, "product": "TEE"}, self.tee)

	def test_new_points_count_for_work_approved_after_the_save_and_done_work_keeps_its_points(self):
		before = self.done_task()
		self.save({"points": 5}, self.mug)
		after = self.done_task()
		self.assertEqual(frappe.db.get_value(TASK, before, "points"), 2)
		self.assertEqual(frappe.db.get_value(TASK, after, "points"), 5)
		self.assertTrue(
			frappe.db.exists(
				LOG_DOCTYPE, {"action": "design_category_points_changed", "target": f"{CATEGORY}/{self.mug}"}
			)
		)
		self.assertTrue(
			frappe.db.exists("Version", {"ref_doctype": CATEGORY, "docname": self.mug, "owner": LEAD})
		)

	def test_a_category_turned_off_stays_in_the_catalog_and_leaves_the_board(self):
		self.save({"active": 0}, self.mug)
		self.assertIn(self.mug, self.listed(CATEGORY_NAME, filters={"active": 0}))
		self.assertNotIn(self.mug, self.listed(CATEGORY_NAME, filters={"active": 1}))
		offered = {c.name for c in self.as_user(SELLER_A, design_board.options)["categories"]}
		self.assertNotIn(self.mug, offered)
		self.assertRaises(frappe.ValidationError, self.new)

	def test_the_picture_is_the_persons_own_upload_and_gets_attached(self):
		mine = self.as_user(LEAD, self.private_file)
		self.save({}, self.mug, image_file=mine.name)
		self.assertEqual(frappe.db.get_value(CATEGORY, self.mug, "image"), mine.file_url)
		self.assertEqual(frappe.db.get_value("File", mine.name, "attached_to_name"), self.mug)
		theirs = self.as_user(SELLER_A, self.private_file, b"other")
		self.assertRaises(frappe.ValidationError, self.save, {}, self.tee, image_file=theirs.name)
		self.assertRaises(frappe.ValidationError, self.save, {"image": "/files/elsewhere.png"}, self.tee)
		self.save({"image": ""}, self.mug)
		self.assertIsNone(frappe.db.get_value(CATEGORY, self.mug, "image"))


class TestProductWrites(CatalogCase):
	def test_a_lead_creates_and_changes_a_product_but_never_its_code(self):
		save = design_catalog.save_product
		self.assertEqual(
			self.as_user(LEAD, save, {"product_code": "CUP", "label": "Cốc", "for_video": 0})["name"], "CUP"
		)
		self.as_user(LEAD, save, {"label": "Cốc sứ", "active": 0}, "CUP")
		self.assertEqual(frappe.db.get_value(PRODUCT, "CUP", ["label", "active"]), ("Cốc sứ", 0))
		self.assertTrue(
			frappe.db.exists("Version", {"ref_doctype": PRODUCT, "docname": "CUP", "owner": LEAD})
		)
		for values, name in (
			({"product_code": "CUP"}, None),
			({"product_code": "cup x"}, None),
			({"product_code": "VIDEO-X"}, None),
			({"label": "Không mã"}, None),
			({"product_code": "MUG2"}, "CUP"),
			({"active": 2}, "CUP"),
		):
			with self.subTest(values=values):
				self.assertRaises(frappe.ValidationError, self.as_user, LEAD, save, values, name)
