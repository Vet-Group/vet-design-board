"""Who sees which board store and SKU: a seller only the stores of their channel store, the designer and the creative
lead every store, a store with no channel store only people with every store, and nobody outside the board."""

import frappe

from vet_erp.vet_design import design_board_setup, design_sku
from vet_erp.vet_design.design_board_setup import COUNTER, SKU, STORE
from vet_erp.vet_design.tests.design_board_testing import (
	CHANNEL_A,
	CHANNEL_B,
	DRAWER,
	HR_USER,
	LEAD,
	OUTSIDER,
	SELLER_A,
	SELLER_B,
	DesignBoardCase,
)

STORES = {"ABC", "XYZ", "NOCH"}


class TestBoardScope(DesignBoardCase):
	def setUp(self):
		super().setUp()
		self.store("ABC")
		self.store("XYZ", CHANNEL_B)
		self.store("NOCH", None)
		self.skus = {code: design_sku.mint(code, "MUG", False, "design").sku for code in STORES}

	def stores_of(self, user):
		return set(self.as_user(user, frappe.get_list, STORE, pluck="name", limit=100)) & STORES

	def skus_of(self, user):
		return {row["sku"] for row in self.as_user(user, design_sku.lookup, "MUG-")} & set(self.skus.values())

	def test_a_seller_sees_only_their_stores(self):
		self.assertEqual(self.stores_of(SELLER_A), {"ABC"})
		self.assertEqual(self.stores_of(SELLER_B), {"XYZ"})
		self.assertEqual(self.skus_of(SELLER_A), {self.skus["ABC"]})
		self.assertTrue(self.as_user(SELLER_A, frappe.has_permission, STORE, "read", "ABC"))
		for code in ("XYZ", "NOCH"):
			self.assertFalse(self.as_user(SELLER_A, frappe.has_permission, STORE, "read", code))
			name = frappe.db.get_value(SKU, {"sku": self.skus[code]})
			self.assertFalse(self.as_user(SELLER_A, frappe.has_permission, SKU, "read", name))

	def test_the_designer_and_the_lead_see_every_store(self):
		for user in (DRAWER, LEAD):
			with self.subTest(user=user):
				self.assertEqual(self.stores_of(user), STORES)
				self.assertEqual(self.skus_of(user), set(self.skus.values()))

	def test_nobody_outside_the_board_looks_up(self):
		with self.assertRaises(frappe.PermissionError):
			self.as_user(OUTSIDER, design_sku.lookup, "MUG-")

	def test_hr_with_no_store_granted_sees_no_store_and_no_sku(self):
		self.assertEqual(self.stores_of(HR_USER), set())
		self.assertEqual(self.skus_of(HR_USER), set())

	def test_a_lead_limited_to_one_store_reads_only_its_counter_and_no_readiness(self):
		frappe.get_doc(
			{"doctype": "User Permission", "user": LEAD, "allow": "VET Channel Store", "for_value": CHANNEL_A}
		).insert(ignore_permissions=True)
		self.addCleanup(frappe.clear_cache, user=LEAD)  # Frappe caches user permissions past the rollback
		counters = self.as_user(LEAD, frappe.get_list, COUNTER, pluck="name", limit=100)
		self.assertEqual(set(counters) & STORES, {"ABC"})
		self.assertFalse(self.as_user(LEAD, frappe.has_permission, COUNTER, "read", "XYZ"))
		with self.assertRaises(frappe.PermissionError):
			self.as_user(LEAD, design_board_setup.readiness)

	def test_readiness_names_what_a_live_store_lacks(self):
		frappe.db.set_value(STORE, "ABC", {"new_task_chat_id": "oc_new", "return_chat_id": "oc_return"})
		found = self.as_user(LEAD, design_board_setup.readiness)
		self.assertTrue(any("NOCH" in line for line in found))
		self.assertFalse(any("ABC" in line for line in found))
		with self.assertRaises(frappe.PermissionError):
			self.as_user(SELLER_A, design_board_setup.readiness)

	def test_lookup_takes_a_prefix_not_a_pattern(self):
		self.assertEqual(self.as_user(LEAD, design_sku.lookup, "MUG-_BC"), [])
		self.assertEqual(self.as_user(LEAD, design_sku.lookup, "%"), [])
		self.assertEqual(self.as_user(LEAD, design_sku.lookup, "  "), [])
		self.assertEqual(len(self.as_user(LEAD, design_sku.lookup, "MUG-", limit=1)), 1)
