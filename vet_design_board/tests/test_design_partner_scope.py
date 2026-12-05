"""A design partner works on the board stores of its own channel stores only: never another partner's, VET's or a store
with no channel store, and without a store it sees nothing. VET sellers do not see the partners' stores."""

import frappe

from vet_erp.vet_design import design_task
from vet_erp.vet_design.design_board_setup import SKU, STORE, TASK
from vet_erp.vet_design.tests.design_board_testing import SELLER_A, channel_store
from vet_erp.vet_design.tests.test_design_task_flow import TaskCase
from vet_erp.vet_governance.partner_access import PARTNER_ROLE
from vet_erp.vet_governance.tests import governance_testing as gt
from vet_erp.vet_workspace.screens import design_board

PARTNER_A, PARTNER_B, PARTNER_NONE = (
	gt.email(f"desboard-{n}") for n in ("partner-a", "partner-b", "partner-none")
)
CHANNEL_PA, CHANNEL_PB = "DESBOARD-PA", "DESBOARD-PB"
STORES = {"ABC", "PTA", "PTB", "NOCH"}


class TestPartnerScope(TaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		for user, channel in ((PARTNER_A, CHANNEL_PA), (PARTNER_B, CHANNEL_PB), (PARTNER_NONE, None)):
			gt.make_user(user, (PARTNER_ROLE,))
			if channel:
				channel_store(channel)
				frappe.get_doc(
					{
						"doctype": "User Permission",
						"user": user,
						"allow": "VET Channel Store",
						"for_value": channel,
					}
				).insert(ignore_permissions=True)

	def setUp(self):
		super().setUp()
		self.store("PTA", CHANNEL_PA, partner=1)
		self.store("PTB", CHANNEL_PB, partner=1)
		self.store("NOCH", None)
		self.theirs = self.new(user=PARTNER_B, design_store="PTB")["task"]
		self.vets = self.new()["task"]

	def names(self, user, doctype) -> set[str]:
		return set(self.as_user(user, frappe.get_list, doctype, pluck="name", limit=500))

	def test_a_partner_sees_only_its_stores(self):
		self.assertEqual(self.names(PARTNER_A, STORE) & STORES, {"PTA"})
		self.assertEqual(self.names(PARTNER_B, STORE) & STORES, {"PTB"})
		self.assertEqual(self.names(PARTNER_NONE, STORE) & STORES, set())
		self.assertEqual(self.names(SELLER_A, STORE) & STORES, {"ABC"})
		offered = {store.name for store in self.as_user(PARTNER_A, design_board.options)["stores"]}
		self.assertEqual(offered & STORES, {"PTA"})
		for code in ("PTB", "ABC", "NOCH"):
			self.assertFalse(self.as_user(PARTNER_A, frappe.has_permission, STORE, "read", code), code)

	def test_a_partner_reads_no_task_or_sku_of_another_store(self):
		mine = self.new(user=PARTNER_A, design_store="PTA")["task"]
		self.assertEqual(self.names(PARTNER_A, TASK) & {mine, self.theirs, self.vets}, {mine})
		self.assertEqual(self.names(PARTNER_NONE, TASK) & {mine, self.theirs, self.vets}, set())
		listed = {row.name for row in self.as_user(PARTNER_A, design_board.rows, None, 0, 100)["rows"]}
		self.assertEqual(listed & {mine, self.theirs, self.vets}, {mine})
		cards = self.as_user(PARTNER_A, design_board.board)["columns"]
		self.assertEqual(
			{card.name for c in cards.values() for card in c["cards"]} & {self.theirs, self.vets}, set()
		)
		skus = {frappe.db.get_value(TASK, task, "sku_ref") for task in (mine, self.theirs, self.vets)}
		self.assertEqual(self.names(PARTNER_A, SKU) & skus, {frappe.db.get_value(TASK, mine, "sku_ref")})
		for task in (self.theirs, self.vets):
			self.assertRaises(frappe.PermissionError, self.as_user, PARTNER_A, design_board.task, task)

	def test_a_partner_creates_and_moves_tasks_of_its_stores_only(self):
		for code in ("PTB", "ABC", "NOCH"):
			with self.subTest(store=code), self.assertRaises(frappe.PermissionError):
				self.new(user=PARTNER_A, design_store=code)
		for task in (self.theirs, self.vets):
			for move, args in ((design_task.pause, ("todo", "x")), (design_task.void, ("todo", "x"))):
				with self.subTest(task=task, move=move.__name__), self.assertRaises(frappe.PermissionError):
					self.as_user(PARTNER_A, move, task, *args)

	def test_a_partner_decides_only_the_rounds_of_its_stores(self):
		handed_in = self.submitted(user=PARTNER_B, design_store="PTB")
		with self.assertRaises(frappe.PermissionError):
			self.as_user(PARTNER_A, design_task.approve, handed_in, 1)
		self.as_user(PARTNER_B, design_task.approve, handed_in, 1)
		self.assertEqual(frappe.db.get_value(TASK, handed_in, "status"), "done")
