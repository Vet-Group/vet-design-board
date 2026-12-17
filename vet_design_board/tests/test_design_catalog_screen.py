"""The design catalog screen: the board's readers and Fulfillment's catalog staff read it, a design partner does not;
the Creative Lead writes the categories and their points, Fulfillment the product codes and their product line; a
write refuses what the form may not hold; a new value of a category's points counts for work approved after it and
leaves done work as it was, and the Lead sees beforehand what it reaches; a record is turned off, not deleted."""

from unittest.mock import patch

import frappe
from frappe.utils import get_fullname
from vet_erp.contract import access, testing
from vet_erp.contract.testing import PARTNER_ROLE
from vet_erp.contract.testing import SENSITIVE_LOG as LOG_DOCTYPE

from vet_design_board import design_task
from vet_design_board.core import design_order as rules
from vet_design_board.design_board_setup import CATEGORY, CREATIVE_LEAD, PRODUCT, STORE, TASK
from vet_design_board.screens import design_board, design_catalog
from vet_design_board.tests.design_board_testing import (
	CATEGORY_NAME,
	CHANNEL_A,
	CHANNEL_B,
	DRAWER,
	LEAD,
	OUTSIDER,
	SELLER_A,
	channel_store,
)
from vet_design_board.tests.test_design_task_flow import TaskCase

# Fulfillment's catalog staff, with no role of the design board; a design partner.
CATALOG, PARTNER = testing.email("descat-catalog"), testing.email("descat-partner")
# A Creative Lead limited to the channel store DESBOARD-A.
SCOPED_LEAD = testing.email("descat-scoped-lead")
LINE = "DESCAT-LINE"


class CatalogCase(TaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		testing.make_user(CATALOG, ("VET Catalog",))
		testing.make_user(PARTNER, (PARTNER_ROLE,))
		testing.make_user(SCOPED_LEAD, (CREATIVE_LEAD,))
		if not frappe.db.exists("User Permission", {"user": SCOPED_LEAD, "allow": "VET Channel Store"}):
			frappe.get_doc(
				{
					"doctype": "User Permission",
					"user": SCOPED_LEAD,
					"allow": "VET Channel Store",
					"for_value": CHANNEL_A,
				}
			).insert(ignore_permissions=True)

	def save(self, values: dict, name: str | None = None, user: str = LEAD, **kwargs) -> str:
		return self.as_user(user, design_catalog.save_category, values, name, **kwargs)["name"]

	@staticmethod
	def points_logged(name: str) -> int:
		return frappe.db.count(
			LOG_DOCTYPE, {"action": "design_category_points_changed", "target": f"{CATEGORY}/{name}"}
		)

	def listed(self, q: str, user: str = LEAD, **kwargs) -> dict[str, frappe._dict]:
		"""The categories whose name holds `q`: the site may hold more categories than a page."""
		return {row.name: row for row in self.as_user(user, design_catalog.categories, q=q, **kwargs)["rows"]}


class TestPointsLog(CatalogCase):
	def test_a_change_of_the_points_is_logged_whatever_path_saves_it(self):
		doc = frappe.get_doc(CATEGORY, self.mug)
		doc.rules = "Chữ to"
		doc.save()
		self.assertEqual(self.points_logged(self.mug), 0)
		doc.points = 3
		doc.save()
		self.assertEqual(self.points_logged(self.mug), 1)
		doc.points = 1001
		self.assertRaises(frappe.ValidationError, doc.save)

	def test_codes_and_texts_saved_unchanged_add_no_version(self):
		name = self.save(
			{"category_name": "Mug ba mặt", "points": 1, "supplier_refs": [{"supplier": "THG", "ref": "M-3"}]}
		)
		frappe.db.set_value(CATEGORY, name, "rules", "")  # what the Lark import leaves
		versions = frappe.db.count("Version", {"ref_doctype": CATEGORY, "docname": name})
		self.save({"supplier_refs": [{"supplier": "THG", "ref": "M-3"}], "rules": None, "points": 1}, name)
		self.assertEqual(frappe.db.count("Version", {"ref_doctype": CATEGORY, "docname": name}), versions)


class TestWhoReadsAndWrites(CatalogCase):
	def test_the_board_readers_and_the_catalog_staff_read_the_catalog_and_a_partner_does_not(self):
		for user in (SELLER_A, DRAWER, LEAD, CATALOG):
			with self.subTest(user=user):
				self.assertIn(self.mug, self.listed(CATEGORY_NAME, user))
				self.assertIn("MUG", {p.name for p in self.as_user(user, design_catalog.options)["products"]})
		for user in (OUTSIDER, PARTNER):
			with self.subTest(user=user):
				self.assertRaises(frappe.PermissionError, self.as_user, user, design_catalog.categories)
				self.assertRaises(frappe.PermissionError, self.as_user, user, design_catalog.options)
		# A partner's request for any of them is refused before it runs, too.
		self.assertEqual({m for m in testing.allowed_methods() if ".design_catalog." in m}, set())

	def test_the_feature_without_the_docperm_writes_nothing(self):
		# A role the matrix gave the feature to, but whose DocPerm only reads: the save checks the DocPerm too.
		with patch.object(access, "allows", return_value=True), patch.object(access, "require"):
			self.assertRaises(frappe.PermissionError, self.save, {"points": 9}, self.mug, user=SELLER_A)
			self.assertRaises(
				frappe.PermissionError,
				self.as_user,
				SELLER_A,
				design_catalog.save_product,
				{"label": "x"},
				"MUG",
			)
		self.assertEqual(frappe.db.get_value(CATEGORY, self.mug, "points"), 2)

	def test_the_lead_writes_the_categories_and_fulfillment_the_product_codes(self):
		can = {user: self.as_user(user, design_catalog.options)["can"] for user in (LEAD, CATALOG, SELLER_A)}
		self.assertEqual(can[LEAD], {"categories": True, "products": False})
		self.assertEqual(can[CATALOG], {"categories": False, "products": True})
		self.assertEqual(can[SELLER_A], {"categories": False, "products": False})
		self.assertEqual(self.as_user(LEAD, design_catalog.options)["lines"], [])
		for user in (SELLER_A, DRAWER, OUTSIDER, CATALOG, PARTNER):
			with self.subTest(user=user):
				self.assertRaises(frappe.PermissionError, self.save, {"points": 9}, self.mug, user=user)
				self.assertRaises(
					frappe.PermissionError, self.as_user, user, design_catalog.points_impact, self.mug
				)
		for user in (SELLER_A, DRAWER, OUTSIDER, LEAD, PARTNER):
			with self.subTest(user=user):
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
			{"category_name": "Nhiều", "points": 1000.5},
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
		# One save, one log row.
		self.assertEqual(self.points_logged(self.mug), 1)
		self.assertTrue(
			frappe.db.exists("Version", {"ref_doctype": CATEGORY, "docname": self.mug, "owner": LEAD})
		)

	def test_the_lead_sees_what_a_new_value_of_the_points_reaches_before_saving_it(self):
		cup = self.save({"category_name": "Cốc thử điểm", "product": "MUG", "points": 2})
		self.new(category=cup)
		self.submitted(category=cup)
		self.done_task(category=cup)
		voided = self.new(category=cup)["task"]
		self.as_user(SELLER_A, design_task.void, voided, "todo", "Khách huỷ")
		self.assertEqual(
			self.as_user(LEAD, design_catalog.points_impact, cup), {"waiting": 2, "done": 1, "history": []}
		)
		self.save({"points": 5}, cup)
		self.save({"rules": "Chữ to"}, cup)
		self.save({"points": 7.5}, cup)
		impact = self.as_user(LEAD, design_catalog.points_impact, cup)
		self.assertEqual(impact["waiting"], 2)
		self.assertEqual(
			[(row["old"], row["new"], row["by"]) for row in impact["history"]],
			[(5, 7.5, get_fullname(LEAD)), (2, 5, get_fullname(LEAD))],
		)
		self.assertTrue(all(row["at"] for row in impact["history"]))
		self.assertRaises(frappe.ValidationError, self.as_user, LEAD, design_catalog.points_impact, "nope")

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

	def test_the_picture_is_an_image(self):
		for name in ("cat.svg", "cat.pdf"):
			with self.subTest(name=name):
				page = self.as_user(
					LEAD,
					lambda name=name: frappe.get_doc(
						{"doctype": "File", "file_name": name, "content": b"x", "is_private": 1}
					).insert(ignore_permissions=True),
				)
				self.assertRaisesRegex(
					frappe.ValidationError, "JPG", self.save, {}, self.mug, image_file=page.name
				)
				self.assertIsNone(frappe.db.get_value(CATEGORY, self.mug, "image"))

	def test_a_picture_another_request_attached_first_is_not_taken_over(self):
		mine = self.as_user(LEAD, self.private_file)
		self.save({}, self.mug, image_file=mine.name)
		# Both requests passed the check before either attached the file.
		with patch.object(design_task, "_own_files", return_value=[(mine.name, mine.file_url)]):
			self.assertRaises(frappe.ValidationError, self.save, {}, self.tee, image_file=mine.name)
		attached = frappe.db.get_value("File", mine.name, ["attached_to_name", "attached_to_field"])
		self.assertEqual(attached, (self.mug, "image"))


class TestProductWrites(CatalogCase):
	def test_the_catalog_staff_create_and_change_a_product_but_never_its_code(self):
		save = design_catalog.save_product
		self.assertEqual(
			self.as_user(CATALOG, save, {"product_code": "CUP", "label": "Cốc", "for_video": 0})["name"],
			"CUP",
		)
		self.as_user(CATALOG, save, {"label": "Cốc sứ", "active": 0}, "CUP")
		self.assertEqual(frappe.db.get_value(PRODUCT, "CUP", ["label", "active"]), ("Cốc sứ", 0))
		self.assertTrue(
			frappe.db.exists("Version", {"ref_doctype": PRODUCT, "docname": "CUP", "owner": CATALOG})
		)
		for values, name in (
			({"product_code": "CUP"}, None),
			({"product_code": "cup x"}, None),
			({"product_code": "VIDEO-X"}, None),
			({"label": "Không mã"}, None),
			({"product_code": "A" * 41}, None),
			({"product_code": "MUG2"}, "CUP"),
			({"active": 2}, "CUP"),
			({"product_line": "NO-SUCH-LINE"}, "CUP"),
			({"product_line": 1}, "CUP"),
		):
			with self.subTest(values=values):
				self.assertRaises(frappe.ValidationError, self.as_user, CATALOG, save, values, name)

	def test_a_product_code_belongs_to_a_product_line_or_to_none(self):
		frappe.get_doc({"doctype": "VET Product Line", "line_code": LINE, "title": "Dòng thử"}).insert(
			ignore_permissions=True
		)
		save = design_catalog.save_product
		self.as_user(CATALOG, save, {"product_code": "CUP", "product_line": LINE})
		self.assertEqual(frappe.db.get_value(PRODUCT, "CUP", "product_line"), LINE)
		options = self.as_user(CATALOG, design_catalog.options)
		self.assertIn({"name": LINE, "title": "Dòng thử"}, options["lines"])
		self.assertEqual({p.name: p.product_line for p in options["products"]}["CUP"], LINE)
		# A video or mockup code has no product line.
		self.as_user(CATALOG, save, {"product_line": ""}, "CUP")
		self.assertIsNone(frappe.db.get_value(PRODUCT, "CUP", "product_line"))


class TestProductCodeEditor(CatalogCase):
	"""Fulfillment sets the product code of categories: a code it types that does not exist yet becomes a product, a
	code no category uses any more is turned off, and a code turned off stays off for every whitelisted path."""

	def category(self, name: str, product: str) -> str:
		if not frappe.db.exists(PRODUCT, product):
			frappe.get_doc({"doctype": PRODUCT, "product_code": product, "label": product}).insert(
				ignore_permissions=True
			)
		return (
			frappe.get_doc({"doctype": CATEGORY, "category_name": name, "product": product, "points": 1})
			.insert(ignore_permissions=True)
			.name
		)

	def set_code(self, categories: list[str], code: str, user: str = CATALOG, **kwargs) -> dict:
		return self.as_user(user, design_catalog.set_product_code, categories, code, **kwargs)

	def test_fulfillment_types_a_new_code_that_becomes_a_product_and_the_old_one_turns_off(self):
		frappe.get_doc({"doctype": "VET Product Line", "line_code": LINE, "title": "Dòng thử"}).insert(
			ignore_permissions=True
		)
		cup = self.category("Cốc thử", "DCOLD")
		out = self.set_code([cup], " DCNEW ", label="Cốc mới", product_line=LINE)
		self.assertEqual(out, {"product": "DCNEW", "created": True, "moved": 1, "turned_off": ["DCOLD"]})
		self.assertEqual(
			frappe.db.get_value(PRODUCT, "DCNEW", ["label", "product_line", "for_video", "active"]),
			("Cốc mới", LINE, 0, 1),
		)
		self.assertEqual(frappe.db.get_value(CATEGORY, cup, ["product", "product_confirmed"]), ("DCNEW", 1))
		self.assertEqual(frappe.db.get_value(PRODUCT, "DCOLD", "active"), 0)
		self.assertTrue(
			frappe.db.exists("Version", {"ref_doctype": CATEGORY, "docname": cup, "owner": CATALOG})
		)
		# Its points are the Creative Lead's: the editor never touches them.
		self.assertEqual(frappe.db.get_value(CATEGORY, cup, "points"), 1)

	def test_several_categories_take_one_code_and_a_code_still_in_use_stays_on(self):
		a, b, c = (self.category(f"Cốc {n}", "DCOLD") for n in "ABC")
		self.assertEqual(self.set_code([a], "DCNEW")["turned_off"], [])
		self.assertEqual(frappe.db.get_value(PRODUCT, "DCOLD", "active"), 1)
		# A code typed in another case is the stored one.
		out = self.set_code([b, c], "dcnew")
		self.assertEqual(
			(out["product"], out["created"], out["moved"], out["turned_off"]), ("DCNEW", False, 2, ["DCOLD"])
		)
		self.assertEqual(set(frappe.get_all(CATEGORY, filters={"product": "DCNEW"}, pluck="name")), {a, b, c})

	def test_keeping_the_code_marks_it_confirmed_and_the_filter_finds_what_is_left(self):
		a, b = self.category("Cốc giữ", "DCKEEP"), self.category("Cốc chưa", "DCKEEP")
		self.assertEqual(
			self.set_code([a], "DCKEEP"),
			{"product": "DCKEEP", "created": False, "moved": 1, "turned_off": []},
		)
		self.assertEqual(frappe.db.get_value(CATEGORY, a, ["product", "product_confirmed"]), ("DCKEEP", 1))
		left = self.listed("Cốc", user=CATALOG, filters={"product_confirmed": 0, "product": "DCKEEP"})
		self.assertEqual(set(left), {b})
		self.assertEqual(left[b].product_confirmed, 0)

	def test_the_lead_choosing_another_code_turns_the_unused_one_off_too(self):
		cup = self.category("Cốc của lead", "DCOLD")
		self.category("Cốc khác", "DCNEW")
		self.save({"product": "DCNEW"}, cup)
		self.assertEqual(frappe.db.get_value(PRODUCT, "DCOLD", "active"), 0)

	def test_a_code_changed_outside_the_editor_goes_back_to_the_list_without_a_new_code(self):
		cup = self.category("Cốc đã chốt", "DCKEEP")
		self.category("Cốc khác", "DCNEW")
		self.set_code([cup], "DCKEEP")
		# A change of anything else keeps it.
		self.save({"points": 3}, cup)
		self.assertEqual(frappe.db.get_value(CATEGORY, cup, "product_confirmed"), 1)
		self.save({"product": "DCNEW"}, cup)
		self.assertEqual(frappe.db.get_value(CATEGORY, cup, ["product", "product_confirmed"]), ("DCNEW", 0))

	def test_a_video_code_stays_on_since_video_tasks_pick_it(self):
		frappe.get_doc({"doctype": PRODUCT, "product_code": "DCVID", "for_video": 1}).insert(
			ignore_permissions=True
		)
		cup = self.category("Cốc video", "DCVID")
		self.assertEqual(self.set_code([cup], "DCNEW")["turned_off"], [])
		self.assertEqual(frappe.db.get_value(PRODUCT, "DCVID", "active"), 1)

	def test_only_the_product_owners_set_codes_and_a_bad_request_changes_nothing(self):
		cup = self.category("Cốc cấm", "DCOLD")
		for user in (LEAD, SELLER_A, DRAWER, OUTSIDER, PARTNER):
			with self.subTest(user=user):
				self.assertRaises(frappe.PermissionError, self.set_code, [cup], "DCNEW", user=user)
		self.category("Cốc tắt", "DCOFF")
		frappe.db.set_value(PRODUCT, "DCOFF", "active", 0)
		for categories, code in (
			([cup], ""),
			([cup], "dc new"),
			([cup], "VIDEO-X"),
			([cup], "A" * 41),
			([cup], "DCOFF"),
			([], "DCNEW"),
			([cup, "no-such-category"], "DCNEW"),
			(cup, "DCNEW"),
			([cup] * 201, "DCNEW"),
		):
			with self.subTest(categories=categories, code=code):
				self.assertRaises(frappe.ValidationError, self.set_code, categories, code)
		self.assertRaises(frappe.ValidationError, self.set_code, [cup], "DCNEW", product_line="NO-SUCH-LINE")
		self.assertFalse(frappe.db.exists(PRODUCT, "DCNEW"))
		self.assertEqual(frappe.db.get_value(CATEGORY, cup, ["product", "product_confirmed"]), ("DCOLD", 0))

	def test_a_code_turned_off_is_never_turned_back_on_through_the_api(self):
		cup = self.category("Cốc bật lại", "DCOLD")
		self.set_code([cup], "DCNEW")
		save = design_catalog.save_product
		for user in (CATALOG, "Administrator"):
			with self.subTest(user=user):
				self.assertRaises(frappe.ValidationError, self.as_user, user, save, {"active": 1}, "DCOLD")
		self.assertRaises(
			frappe.ValidationError,
			self.as_user,
			CATALOG,
			frappe.client.set_value,
			PRODUCT,
			"DCOLD",
			"active",
			1,
		)
		self.assertEqual(frappe.db.get_value(PRODUCT, "DCOLD", "active"), 0)
		# The label of a code turned off still changes; it stays off.
		self.as_user(CATALOG, save, {"label": "Cũ", "active": 0}, "DCOLD")
		self.assertEqual(frappe.db.get_value(PRODUCT, "DCOLD", ["label", "active"]), ("Cũ", 0))
		# A System Manager in the Desk, or a script, may.
		doc = frappe.get_doc(PRODUCT, "DCOLD")
		doc.active = 1
		doc.save()
		self.assertEqual(frappe.db.get_value(PRODUCT, "DCOLD", "active"), 1)


class TestStoreChannel(CatalogCase):
	"""The channel store a design store takes the orders of: the Creative Lead links and unlinks it, nothing else of the
	store changes."""

	def link(self, store: str, channel: str | None, user: str = LEAD):
		return self.as_user(user, design_catalog.set_store_channel, store, channel)

	def logged(self, store: str) -> int:
		return frappe.db.count(
			LOG_DOCTYPE, {"action": "design_store_channel_changed", "target": f"{STORE}/{store}"}
		)

	def test_the_lead_links_and_unlinks_the_channel_store_and_nothing_else_changes(self):
		self.store("DCS", None)
		before = frappe.db.get_value(STORE, "DCS", ["status", "partner", "internal", "live_at"])
		self.assertEqual(self.link("DCS", CHANNEL_B), {"name": "DCS", "channel_store": CHANNEL_B})
		self.assertEqual(frappe.db.get_value(STORE, "DCS", "channel_store"), CHANNEL_B)
		# The lookup ignores case, the stored name is kept.
		self.assertEqual(self.link("DCS", CHANNEL_A.lower())["channel_store"], CHANNEL_A)
		self.assertIsNone(self.link("DCS", "")["channel_store"])
		# The same value again changes and logs nothing.
		self.assertIsNone(self.link("DCS", None)["channel_store"])
		self.assertEqual(
			frappe.db.get_value(STORE, "DCS", ["status", "partner", "internal", "live_at"]), before
		)
		self.assertGreaterEqual(frappe.db.count("Version", {"ref_doctype": STORE, "docname": "DCS"}), 3)
		self.assertEqual(self.logged("DCS"), 3)

	def test_only_the_holders_of_the_catalog_feature_link_a_channel_store(self):
		self.store("DCS", CHANNEL_A)
		for user in (SELLER_A, DRAWER, OUTSIDER, CATALOG, PARTNER):
			with self.subTest(user=user):
				self.assertRaises(frappe.PermissionError, self.link, "DCS", CHANNEL_B, user)
		# The feature without the DocPerm, on a store inside the person's scope: the write permission refuses it too.
		with patch.object(access, "allows", return_value=True), patch.object(access, "require"):
			self.assertRaises(frappe.PermissionError, self.link, "DCS", None, SELLER_A)
		self.assertEqual(frappe.db.get_value(STORE, "DCS", "channel_store"), CHANNEL_A)
		self.assertEqual(self.logged("DCS"), 0)

	def test_a_request_the_form_may_not_make_changes_nothing(self):
		self.store("DCS", CHANNEL_A)
		self.store("DCP", None, partner=1)
		channel_store("DCST-INT")
		self.store("DCI", "DCST-INT", internal=1)
		for store, channel in (
			("NO-SUCH-STORE", CHANNEL_B),
			("DCS", "NO-SUCH-CHANNEL"),
			# A partner's and an internal store keep the channel store that decides who sees them.
			("DCP", CHANNEL_B),
			("DCI", ""),
			("DCI", CHANNEL_B),
		):
			with self.subTest(store=store, channel=channel):
				self.assertRaises(frappe.ValidationError, self.link, store, channel)
		# Frappe's type check refuses what is not text.
		for store, channel in (("DCS", 7), ("DCS", ["x"]), (None, CHANNEL_B)):
			with self.subTest(store=store, channel=channel):
				self.assertRaises(frappe.exceptions.FrappeTypeError, self.link, store, channel)
		self.assertEqual(frappe.db.get_value(STORE, "DCS", "channel_store"), CHANNEL_A)
		self.assertIsNone(frappe.db.get_value(STORE, "DCP", "channel_store"))
		self.assertEqual(frappe.db.get_value(STORE, "DCI", "channel_store"), "DCST-INT")
		# An internal store never shares a channel store with another store, whoever links it.
		self.assertRaises(frappe.ValidationError, self.link, "DCS", "DCST-INT")
		self.assertEqual(self.logged("DCS"), 0)

	def test_a_store_of_the_company_takes_no_channel_store_a_partner_holds(self):
		channel_store("DCST-PART")
		self.store("DCP", "DCST-PART", partner=1)
		self.store("DCS", None)
		self.assertRaises(frappe.ValidationError, self.link, "DCS", "DCST-PART")
		# Desk and REST saves, and a new store, meet the same rule.
		doc = frappe.get_doc(STORE, "DCS")
		doc.channel_store = "DCST-PART"
		self.assertRaises(frappe.ValidationError, doc.save)
		self.assertRaises(frappe.ValidationError, self.store, "DCN", "DCST-PART")
		self.assertIsNone(frappe.db.get_value(STORE, "DCS", "channel_store"))
		# A store that already shared one saves as before, and a partner's store is no company store.
		frappe.db.set_value(STORE, "DCS", "channel_store", "DCST-PART")
		doc = frappe.get_doc(STORE, "DCS")
		doc.label = "Store DCS 2"
		doc.save()
		self.assertEqual(frappe.db.get_value(STORE, "DCP", "partner"), 1)

	def test_a_partner_store_takes_no_channel_store_a_store_of_the_company_holds(self):
		channel_store("DCST-CO")
		self.store("DCS", "DCST-CO")
		# A new partner store, and a store turned into a partner's, meet the rule.
		self.assertRaises(frappe.ValidationError, self.store, "DCP", "DCST-CO", partner=1)
		doc = frappe.get_doc(STORE, self.store("DCQ", None).name)
		doc.channel_store, doc.partner = "DCST-CO", 1
		self.assertRaises(frappe.ValidationError, doc.save)
		# The flag turned on a store that shares its channel store with another company store; alone on it, it may.
		self.store("DCR", "DCST-CO", live=False)
		doc = frappe.get_doc(STORE, "DCS")
		doc.partner = 1
		self.assertRaises(frappe.ValidationError, doc.save)
		self.assertEqual(frappe.db.get_value(STORE, "DCS", "partner"), 0)
		# A partner store that already shared one saves as before.
		frappe.db.set_value(STORE, "DCQ", {"channel_store": "DCST-CO", "partner": 1})
		doc = frappe.get_doc(STORE, "DCQ")
		doc.label = "Store DCQ 2"
		doc.save()
		self.assertEqual(frappe.db.get_value(STORE, "DCQ", "label"), "Store DCQ 2")

	def test_a_live_store_linked_to_a_channel_store_takes_its_orders(self):
		store = self.store("DCS", None)
		rows = self.as_user(LEAD, design_catalog.stores)["rows"]
		self.assertIsNone(next(row for row in rows if row.name == store.name).channel_store)
		self.link(store.name, CHANNEL_B)
		rows = self.as_user(LEAD, design_catalog.stores)["rows"]
		taking = [s for s in rows if s.channel_store == CHANNEL_B and s.status == "live" and not s.partner]
		self.assertEqual(rules.pick_store(taking, CHANNEL_B, None), (store.name, None))

	def test_the_stores_list_shows_the_readers_their_stores_and_the_lead_the_channel_stores(self):
		channel_store("DCST-PART")
		channel_store("DCST-INT")
		self.store("DCS", CHANNEL_B)
		self.store("DCP", "DCST-PART", partner=1)
		self.store("DCI", "DCST-INT", internal=1)
		lead = self.as_user(LEAD, design_catalog.stores)
		self.assertTrue({"ABC", "DCS", "DCP", "DCI"} <= {row.name for row in lead["rows"]})
		names = {row.name for row in lead["channel_stores"]}
		self.assertTrue({CHANNEL_A, CHANNEL_B} <= names)
		# A channel store a partner's or an internal store holds is not offered to the others.
		self.assertFalse({"DCST-PART", "DCST-INT"} & names)
		self.assertEqual(
			set(lead["rows"][0]),
			{"name", "store_code", "label", "status", "partner", "internal", "channel_store"},
		)
		self.assertEqual(set(lead["channel_stores"][0]), {"name", "display_name"})
		seller = self.as_user(SELLER_A, design_catalog.stores)
		self.assertEqual({row.name for row in seller["rows"]}, {"ABC"})
		self.assertEqual(seller["channel_stores"], [])
		# Fulfillment's catalog staff read the catalog but have no part in the design stores.
		self.assertEqual(
			self.as_user(CATALOG, design_catalog.stores),
			{"rows": [], "channel_stores": [], "can_unlink": False},
		)
		for user in (OUTSIDER, PARTNER):
			with self.subTest(user=user):
				self.assertRaises(frappe.PermissionError, self.as_user, user, design_catalog.stores)

	def test_a_lead_limited_to_a_channel_store_links_only_inside_it(self):
		on_a, on_b = self.store("DCA", CHANNEL_A), self.store("DCB", CHANNEL_B)
		self.store("DCN", None)
		listed = self.as_user(SCOPED_LEAD, design_catalog.stores)["channel_stores"]
		self.assertEqual({row.name for row in listed} & {CHANNEL_A, CHANNEL_B}, {CHANNEL_A})
		# To a channel store outside the scope, from a store outside it, and from a store with none.
		self.assertRaises(frappe.ValidationError, self.link, on_a.name, CHANNEL_B, SCOPED_LEAD)
		self.assertRaises(frappe.ValidationError, self.link, on_b.name, CHANNEL_A, SCOPED_LEAD)
		self.assertRaises(frappe.ValidationError, self.link, on_b.name, None, SCOPED_LEAD)
		self.assertRaises(frappe.ValidationError, self.link, "DCN", CHANNEL_A, SCOPED_LEAD)
		self.assertEqual(frappe.db.get_value(STORE, on_a.name, "channel_store"), CHANNEL_A)
		self.assertEqual(frappe.db.get_value(STORE, on_b.name, "channel_store"), CHANNEL_B)
		# Only a person with every store unlinks: the save of a store with no channel store would be refused to the others.
		self.assertRaises(frappe.ValidationError, self.link, on_a.name, None, SCOPED_LEAD)
		self.assertEqual(frappe.db.get_value(STORE, on_a.name, "channel_store"), CHANNEL_A)
		self.assertFalse(self.as_user(SCOPED_LEAD, design_catalog.stores)["can_unlink"])
		self.assertTrue(self.as_user(LEAD, design_catalog.stores)["can_unlink"])
