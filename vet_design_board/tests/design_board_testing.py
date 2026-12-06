"""Shared pieces of the design board tests: two channel stores, the people of the board (two sellers each scoped to
one store, a designer, the creative lead, HR, someone outside the board), the product `MUG` and a category worth two
points. Every test runs inside a savepoint that is rolled back after it, so each one starts from the same stores."""

import frappe
from frappe.tests import IntegrationTestCase

from vet_erp.vet_design.design_board_setup import (
	CATEGORY,
	CREATIVE_LEAD,
	HR,
	PRODUCT,
	SKU,
	SKU_WRITE,
	STORE,
	writing,
)
from vet_erp.vet_governance.tests import governance_testing as gt

CHANNEL_A, CHANNEL_B = "DESBOARD-A", "DESBOARD-B"
SELLER_A, SELLER_B, DRAWER, LEAD, HR_USER, OUTSIDER = (
	gt.email(f"desboard-{n}") for n in ("seller-a", "seller-b", "drawer", "lead", "hr", "outsider")
)
CATEGORY_NAME = "Mug thường"


def channel_store(code: str) -> None:
	if not frappe.db.exists("VET Channel Store", code):
		frappe.get_doc(
			{
				"doctype": "VET Channel Store",
				"store_code": code,
				"shop_domain": f"{code.lower()}.myshopify.com",
				"api_version": "2026-07",
				"credential_ref": "unused",
				"webhook_secret_ref": "unused",
				"is_sandbox": 1,
			}
		).insert(ignore_permissions=True)


def order_item(order: str, sku: str, state: str = "Ready") -> None:
	"""An item of `order` for `sku`, written as it is (no order, no hooks): what a SKU's sales are counted from."""
	frappe.get_doc(
		{
			"doctype": "VET Order Line",
			"order": order,
			"channel_line_id": frappe.generate_hash(length=10),
			"quantity": 1,
			"sku": sku,
			"state": state,
		}
	).db_insert()


class DesignBoardCase(IntegrationTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		for role in (CREATIVE_LEAD, HR):
			if not frappe.db.exists("Role", role):
				frappe.get_doc({"doctype": "Role", "role_name": role}).insert(ignore_permissions=True)
		for code in (CHANNEL_A, CHANNEL_B):
			channel_store(code)
		for user, roles in (
			(SELLER_A, ("VET Seller",)),
			(SELLER_B, ("VET Seller",)),
			(DRAWER, ("VET Designer",)),
			(LEAD, (CREATIVE_LEAD,)),
			(HR_USER, (HR,)),
			(OUTSIDER, ("VET Finance",)),
		):
			gt.make_user(user, roles)
		for user, store in ((SELLER_A, CHANNEL_A), (SELLER_B, CHANNEL_B)):
			frappe.get_doc(
				{"doctype": "User Permission", "user": user, "allow": "VET Channel Store", "for_value": store}
			).insert(ignore_permissions=True)
		if not frappe.db.exists(PRODUCT, "MUG"):
			frappe.get_doc({"doctype": PRODUCT, "product_code": "MUG", "label": "Mug"}).insert(
				ignore_permissions=True
			)
		if not frappe.db.exists(CATEGORY, {"category_name": CATEGORY_NAME}):
			frappe.get_doc(
				{"doctype": CATEGORY, "category_name": CATEGORY_NAME, "product": "MUG", "points": 2}
			).insert(ignore_permissions=True)

	def setUp(self):
		super().setUp()
		frappe.set_user("Administrator")
		frappe.db.savepoint("design_board_case")
		self.addCleanup(self._undo)

	def _undo(self):
		frappe.set_user("Administrator")
		frappe.db.rollback(save_point="design_board_case")
		frappe.local.message_log = []

	def as_user(self, user, func, *args, **kwargs):
		frappe.set_user(user)
		try:
			return func(*args, **kwargs)
		finally:
			frappe.set_user("Administrator")

	def store(self, code: str, channel: str | None = CHANNEL_A, *, live: bool = True, **values):
		"""A board store; live as a new store with no Lark history unless `live=False`."""
		return frappe.get_doc(
			{
				"doctype": STORE,
				"store_code": code,
				"label": f"Store {code}",
				"channel_store": channel,
				"status": "live" if live else "legacy",
				"no_lark_history": 1 if live else 0,
				**values,
			}
		).insert(ignore_permissions=True)

	def legacy_row(self, sku: str, store: str | None = None, seq: int = 0, **values):
		"""A registry row taken over from Lark."""
		with writing(SKU_WRITE):
			return frappe.get_doc(
				{"doctype": SKU, "sku": sku, "origin": "legacy", "design_store": store, "seq": seq, **values}
			).insert(ignore_permissions=True)

	def counter(self, store: str) -> frappe._dict:
		return frappe.db.get_value(
			"VET Design Counter", store, ["last_seq", "legacy_floor", "floor_set_at"], as_dict=True
		)
