"""A person who sees every store (Operations Lead) and is also a Seller reads the whole board, yet asks for, manages and
decides designs only in the stores of their Seller groups (`access.feature_stores`), and never changes the internal
task of another. Plain Sellers, Customer Support and an Operations Lead on their own are as they were."""

import frappe
from vet_erp.contract import access, testing
from vet_erp.contract.testing import sync_store_permissions

from vet_design_board import design_pins, design_requester, design_task
from vet_design_board.design_board_setup import STORE, TASK
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import (
	CHANNEL_A,
	CHANNEL_B,
	LEAD,
	LEAD_SELLER,
	SELLER_A,
	SELLER_B,
	channel_store,
)
from vet_design_board.tests.test_design_task_flow import TaskCase

OPS_SELLER, OPS_SELLER_STAFF, OPS_SELLER_NONE, OPS_STAFF, OPS_ONLY, STAFF_PEER, CS_ABC, SELLER_DESIGNER = (
	testing.email(f"desboard-{n}")
	for n in (
		"ops-seller",
		"ops-seller-staff",
		"ops-seller-none",
		"ops-staff",
		"ops-only",
		"seller-peer-staff",
		"seller-cs-abc",
		"seller-and-designer",
	)
)
CHANNEL_IN = "DESBOARD-SELLER-IN"
OURS = ("ABC", "XYZ", "INT", "BARE")


class TestSellerStores(TaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		channel_store(CHANNEL_IN)
		for user, roles, stores in (
			# What the Keycloak sync writes: marker rows only, never a row that narrows another DocType.
			(OPS_SELLER, ("VET Operations Lead", "VET Seller"), (CHANNEL_A,)),
			(OPS_SELLER_STAFF, ("VET Operations Lead", "VET Seller", "VET Staff"), (CHANNEL_A,)),
			(OPS_SELLER_NONE, ("VET Operations Lead", "VET Seller"), ()),
			(OPS_STAFF, ("VET Operations Lead", "VET Staff"), ()),
			(OPS_ONLY, ("VET Operations Lead",), ()),
			(STAFF_PEER, ("VET Staff",), ()),
			(SELLER_DESIGNER, ("VET Operations Lead", "VET Seller", "VET Designer"), (CHANNEL_A,)),
		):
			testing.make_user(user, roles)
			sync_store_permissions(user, set(stores), testing.SELLER_STORE_MARKER)
		testing.make_user(CS_ABC, ("VET CS",))
		sync_store_permissions(CS_ABC, {CHANNEL_A}, STORE)

	def setUp(self):
		super().setUp()
		self.store("XYZ", CHANNEL_B)
		self.store("INT", CHANNEL_IN, internal=1)
		# A store with no channel store, which a person limited to stores cannot read.
		self.store("BARE", None)
		self.at_a = self.new(user=LEAD_SELLER)["task"]
		self.at_b = self.new(user=LEAD_SELLER, design_store="XYZ")["task"]
		self.at_in = self.new(user=STAFF_PEER, design_store="INT")["task"]
		self.all = {self.at_a, self.at_b, self.at_in}

	def seen(self, user) -> set[str]:
		return set(self.as_user(user, frappe.get_list, TASK, pluck="name", limit=500)) & self.all

	def asks(self, user) -> dict[str, bool]:
		"""`may_ask` of each store of the test that the person's `options` list."""
		found = self.as_user(user, design_board.options)["stores"]
		return {store.name: store.may_ask for store in found if store.name in OURS}

	def editable(self, user) -> dict[str, dict]:
		return {row.name: row.editable for row in self.as_user(user, design_board.grid, None)["rows"]}

	def can(self, user, task: str, action: str) -> bool:
		return self.as_user(user, design_board.task, task)["actions"][action]["allowed"]

	def test_an_unlimited_seller_reads_every_store(self):
		for user in (OPS_SELLER, OPS_SELLER_STAFF, OPS_SELLER_NONE):
			with self.subTest(user=user):
				self.assertIsNone(access.feature_stores("design.board.read", user))
				self.assertEqual(self.seen(user), self.all)
				self.assertEqual(set(self.asks(user)), set(OURS))

	def test_asks_only_in_their_seller_stores(self):
		self.assertEqual(self.asks(OPS_SELLER), {"ABC": True, "XYZ": False, "INT": False, "BARE": False})
		self.assertTrue(self.as_user(OPS_SELLER, design_task.create, **self.brief("ABC"))["task"])
		for store in ("XYZ", "INT", "BARE"):
			with self.subTest(store=store):
				self.assertRaises(
					frappe.PermissionError, self.as_user, OPS_SELLER, design_task.create, **self.brief(store)
				)

	def test_one_who_is_also_a_designer_pauses_outside_their_seller_stores_only_what_they_hold(self):
		held = self.new(user=LEAD_SELLER, design_store="XYZ", designer=SELLER_DESIGNER)["task"]
		self.assertTrue(
			design_requester.not_theirs("design.task.manage", frappe.get_doc(TASK, held), SELLER_DESIGNER)
		)
		self.assertRaises(
			frappe.PermissionError, self.as_user, SELLER_DESIGNER, design_task.pause, self.at_b, "todo", "x"
		)
		self.assertFalse(self.can(SELLER_DESIGNER, self.at_b, "pause"))
		self.as_user(SELLER_DESIGNER, design_task.pause, held, "todo", "x")
		self.as_user(SELLER_DESIGNER, design_task.resume, held)
		self.as_user(LEAD, design_task.pause, held, "todo", "x")
		self.assertFalse(self.can(SELLER_DESIGNER, held, "resume"))
		with self.assertRaisesRegex(frappe.ValidationError, "Nhờ người quản lý mở lại"):
			self.as_user(SELLER_DESIGNER, design_task.resume, held)

	def test_manages_and_decides_only_in_their_seller_stores(self):
		submitted_a = self.submitted(user=LEAD_SELLER)
		submitted_b = self.submitted(user=LEAD_SELLER, design_store="XYZ")
		for task in (self.at_b, submitted_b):
			for action, call in (
				("pause", lambda t: design_task.pause(t, "todo", "x")),
				("approve", lambda t: design_task.approve(t, 1)),
			):
				with self.subTest(task=task, action=action):
					self.assertRaises(frappe.PermissionError, self.as_user, OPS_SELLER, call, task)
			self.assertRaises(
				frappe.PermissionError,
				self.as_user,
				OPS_SELLER,
				design_pins.add_pin,
				task,
				1,
				"/files/x.png",
				0.5,
				0.5,
				"note",
			)
		# What they cannot move they still read, and the screen says so.
		self.assertFalse(self.can(OPS_SELLER, self.at_b, "pause"))
		self.assertFalse(self.can(OPS_SELLER, submitted_b, "approve"))
		self.assertTrue(self.can(OPS_SELLER, self.at_a, "pause"))
		self.assertTrue(self.can(OPS_SELLER, submitted_a, "approve"))
		found = self.editable(OPS_SELLER)
		self.assertEqual((found[self.at_a]["assign"], found[self.at_a]["update"]), (True, True), self.at_a)
		self.assertEqual((found[self.at_b]["assign"], found[self.at_b]["update"]), (False, False), self.at_b)
		self.as_user(OPS_SELLER, design_task.pause, self.at_a, "todo", "x")
		self.assertEqual(frappe.db.get_value(TASK, self.at_a, "status"), "paused")
		self.as_user(OPS_SELLER, design_task.approve, submitted_a, 1)
		self.assertEqual(frappe.db.get_value(TASK, submitted_a, "status"), "done")

	def test_with_no_seller_store_only_reads(self):
		self.assertEqual(self.seen(OPS_SELLER_NONE), self.all)
		self.assertEqual(access.feature_stores("design.task.create", OPS_SELLER_NONE), set())
		self.assertEqual(set(self.asks(OPS_SELLER_NONE).values()), {False})
		self.assertRaises(
			frappe.PermissionError, self.as_user, OPS_SELLER_NONE, design_task.create, **self.brief("ABC")
		)
		self.assertRaises(
			frappe.PermissionError, self.as_user, OPS_SELLER_NONE, design_task.pause, self.at_a, "todo", "x"
		)

	def test_an_ops_lead_seller_never_manages_or_decides_an_internal_task_of_another(self):
		# Without staff the internal store is outside their stores; with staff it is theirs to ask in, yet the task of
		# another is still not theirs to change: an open role does so only while it sees every store for the feature.
		for user in (OPS_SELLER, OPS_SELLER_STAFF):
			with self.subTest(user=user):
				self.assertRaises(
					frappe.PermissionError, self.as_user, user, design_task.pause, self.at_in, "todo", "x"
				)
				self.assertFalse(self.can(user, self.at_in, "pause"))
				self.assertFalse(self.editable(user)[self.at_in]["update"])
		self.assertIsNone(access.feature_stores("design.task.manage", LEAD))
		# The Creative Lead, who sees every store for the feature, still runs the internal tasks.
		self.as_user(LEAD, design_task.pause, self.at_in, "todo", "x")
		self.assertEqual(frappe.db.get_value(TASK, self.at_in, "status"), "paused")

	def test_who_is_also_staff_asks_and_keeps_their_own_internal_tasks(self):
		self.assertEqual(self.asks(OPS_SELLER_STAFF), {"ABC": True, "XYZ": False, "INT": True, "BARE": False})
		mine = self.as_user(OPS_SELLER_STAFF, design_task.create, **self.brief("INT"))["task"]
		self.assertEqual(frappe.db.get_value(TASK, mine, "requested_by"), OPS_SELLER_STAFF)
		self.assertTrue(self.can(OPS_SELLER_STAFF, mine, "pause"))
		self.as_user(OPS_SELLER_STAFF, design_task.pause, mine, "todo", "x")
		self.assertEqual(frappe.db.get_value(TASK, mine, "status"), "paused")
		self.assertRaises(
			frappe.PermissionError, self.as_user, OPS_SELLER_STAFF, design_task.create, **self.brief("XYZ")
		)

	def test_an_ops_lead_who_is_only_staff_keeps_the_staff_rule(self):
		self.assertEqual(self.asks(OPS_STAFF), {"ABC": False, "XYZ": False, "INT": True, "BARE": False})
		mine = self.as_user(OPS_STAFF, design_task.create, **self.brief("INT"))["task"]
		self.as_user(OPS_STAFF, design_task.pause, mine, "todo", "x")
		for store in ("ABC", "XYZ"):
			self.assertRaises(
				frappe.PermissionError, self.as_user, OPS_STAFF, design_task.create, **self.brief(store)
			)
		self.assertRaises(
			frappe.PermissionError, self.as_user, OPS_STAFF, design_task.pause, self.at_in, "todo", "x"
		)

	def test_options_marks_the_stores_they_may_ask_in(self):
		self.assertEqual(self.asks(SELLER_A), {"ABC": True})
		self.assertEqual(self.asks(SELLER_B), {"XYZ": True})
		self.assertEqual(self.asks(CS_ABC), {"ABC": True})
		self.assertEqual(self.asks(OPS_SELLER), {"ABC": True, "XYZ": False, "INT": False, "BARE": False})
		# The picker and the server answer alike for every store.
		for user in (OPS_SELLER, OPS_SELLER_STAFF, OPS_STAFF, OPS_SELLER_NONE):
			for store, marked in self.asks(user).items():
				with self.subTest(user=user, store=store):
					self.assertEqual(self.as_user(user, design_requester.may_ask_in, store), marked)

	def test_a_plain_seller_customer_support_and_an_ops_lead_are_unchanged(self):
		for user, store in ((SELLER_A, "ABC"), (CS_ABC, "ABC")):
			with self.subTest(user=user):
				self.assertTrue(self.as_user(user, design_task.create, **self.brief(store))["task"])
				self.assertRaises(
					frappe.PermissionError, self.as_user, user, design_task.create, **self.brief("XYZ")
				)
		# On their own an Operations Lead reads every store and holds no right to ask or to change a task.
		self.assertEqual(self.seen(OPS_ONLY), self.all)
		self.assertFalse(access.allows("design.task.create", OPS_ONLY))
		self.assertRaises(
			frappe.PermissionError, self.as_user, OPS_ONLY, design_task.create, **self.brief("ABC")
		)
		self.assertRaises(
			frappe.PermissionError, self.as_user, OPS_ONLY, design_task.pause, self.at_a, "todo", "x"
		)

	def test_a_store_without_channel_store_is_unchanged_for_a_seller_and_customer_support(self):
		for user in (SELLER_A, CS_ABC):
			with self.subTest(user=user):
				self.assertFalse(self.as_user(user, frappe.has_permission, STORE, "read", "BARE"))
				self.assertNotIn("BARE", self.asks(user))
				self.assertRaises(
					frappe.PermissionError, self.as_user, user, design_task.create, **self.brief("BARE")
				)

	def brief(self, store: str) -> dict:
		return {"work_type": "design", "design_store": store, "category": self.mug}
