"""Every staff member asks for the company's own designs in the internal design stores: one with no other role of the
board sees those alone and never a store of a seller, a Seller keeps their stores and gains the internal ones, and a
design partner or an open role is not changed by it."""

import frappe
from vet_erp.contract import access, testing
from vet_erp.contract.testing import design_scope, sync_store_permissions

from vet_design_board import design_task
from vet_design_board.design_board_setup import TASK
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import CHANNEL_A, CHANNEL_B, LEAD, LEAD_SELLER, channel_store
from vet_design_board.tests.test_design_task_flow import TaskCase

STAFF, STAFF_OTHER, STAFF_SELLER, STAFF_PARTNER, STAFF_DESIGNER, STAFF_OPS = (
	testing.email(f"desboard-{n}")
	for n in ("staff", "staff-other", "staff-seller", "staff-partner", "staff-designer", "staff-ops")
)
CHANNEL_IN = "DESBOARD-IN"
GATES = ("design.board.read", "design.task.create", "design.task.manage", "design.task.decide")


class TestStaffScope(TaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		channel_store(CHANNEL_IN)
		for user, roles, stores in (
			(STAFF, ("VET Staff",), ()),
			(STAFF_OTHER, ("VET Staff",), ()),
			(STAFF_SELLER, ("VET Staff", "VET Seller"), (CHANNEL_A,)),
			(STAFF_PARTNER, ("VET Staff", "VET Design Partner"), (CHANNEL_B,)),
			(STAFF_DESIGNER, ("VET Staff", "VET Designer"), ()),
			# A store-scoped role outside the board: its stores never show on the board through the staff role.
			(STAFF_OPS, ("VET Staff", "VET Operations"), (CHANNEL_A,)),
		):
			testing.make_user(user, roles)
			sync_store_permissions(user, set(stores))

	def setUp(self):
		super().setUp()
		self.store("XYZ", CHANNEL_B)
		self.store("INT", CHANNEL_IN, internal=1)
		self.at_a = self.new(user=LEAD_SELLER)["task"]
		self.at_b = self.new(user=LEAD_SELLER, design_store="XYZ")["task"]
		# A Seller of the board's stores does not ask in an internal store: a staff member does, and is not `STAFF`,
		# whose own tasks and refusals the tests below follow.
		self.at_in = self.new(user=STAFF_OTHER, design_store="INT")["task"]
		self.all = {self.at_a, self.at_b, self.at_in}

	def seen(self, user) -> set[str]:
		return set(self.as_user(user, frappe.get_list, TASK, pluck="name", limit=500)) & self.all

	def test_a_staff_member_asks_only_for_company_designs(self):
		for key in GATES:
			self.assertTrue(access.allows(key, STAFF), key)
		for key in ("design.task.work", "design.points.read", "design.catalog.manage"):
			self.assertFalse(access.allows(key, STAFF), key)
		self.assertEqual(design_scope(STAFF), {CHANNEL_IN})
		self.assertEqual(self.seen(STAFF), {self.at_in})
		made = self.new(user=STAFF, design_store="INT")["task"]
		self.assertEqual(frappe.db.get_value(TASK, made, "requested_by"), STAFF)
		for store in ("ABC", "XYZ"):
			self.assertRaises(frappe.PermissionError, self.new, user=STAFF, design_store=store)

	def test_a_staff_member_changes_and_decides_only_the_tasks_they_asked_for(self):
		mine = self.new(user=STAFF, design_store="INT")["task"]
		self.assertRaises(
			frappe.PermissionError, self.as_user, STAFF_OTHER, design_task.pause, mine, "todo", "x"
		)
		self.assertRaises(
			frappe.PermissionError, self.as_user, STAFF, design_task.pause, self.at_in, "todo", "x"
		)
		self.assertFalse(self.as_user(STAFF_OTHER, design_board.task, mine)["actions"]["pause"]["allowed"])
		self.assertTrue(self.as_user(STAFF, design_board.task, mine)["actions"]["pause"]["allowed"])
		# A Seller who is also staff gains no say over the internal tasks of others.
		self.assertRaises(
			frappe.PermissionError, self.as_user, STAFF_SELLER, design_task.pause, mine, "todo", "x"
		)
		self.assertFalse(self.as_user(STAFF_SELLER, design_board.task, mine)["actions"]["pause"]["allowed"])
		self.as_user(STAFF, design_task.pause, mine, "todo", "x")
		self.assertEqual(frappe.db.get_value(TASK, mine, "status"), "paused")
		# The Creative Lead still runs every internal task.
		self.as_user(LEAD, design_task.resume, mine)

	def test_an_open_role_asks_as_staff_only_in_the_internal_stores(self):
		# A Designer holds no requester right of their own: through staff they ask only for company designs.
		self.assertRaises(frappe.PermissionError, self.new, user=STAFF_DESIGNER, design_store="ABC")
		self.assertRaises(
			frappe.PermissionError, self.as_user, STAFF_DESIGNER, design_task.pause, self.at_a, "todo", "x"
		)
		self.assertFalse(
			self.as_user(STAFF_DESIGNER, design_board.task, self.at_a)["actions"]["pause"]["allowed"]
		)
		mine = self.new(user=STAFF_DESIGNER, design_store="INT")["task"]
		self.as_user(STAFF_DESIGNER, design_task.pause, mine, "todo", "x")

	def test_a_designer_who_is_also_staff_pauses_what_they_hold_as_its_designer_alone(self):
		held = self.new(user=LEAD_SELLER, designer=STAFF_DESIGNER)["task"]
		said = lambda: {  # noqa: E731
			action: state["allowed"]
			for action, state in self.as_user(STAFF_DESIGNER, design_board.task, held)["actions"].items()
			if action in ("pause", "resume", "assign", "void")
		}
		self.assertEqual(said(), {"pause": True, "resume": False, "assign": False, "void": False})
		self.as_user(STAFF_DESIGNER, design_task.pause, held, "todo", "x")
		self.assertEqual(said(), {"pause": False, "resume": True, "assign": False, "void": False})
		self.as_user(STAFF_DESIGNER, design_task.resume, held)
		self.as_user(LEAD, design_task.pause, held, "todo", "x")
		self.assertFalse(said()["resume"])
		with self.assertRaisesRegex(frappe.ValidationError, "Nhờ người quản lý mở lại"):
			self.as_user(STAFF_DESIGNER, design_task.resume, held)

	def test_an_internal_store_has_its_own_channel_store(self):
		for values in ({"channel_store": None}, {"partner": 1}, {"channel_store": CHANNEL_B}):
			with self.subTest(values=values), self.assertRaises(frappe.ValidationError):
				self.store("INX", **{"channel_store": CHANNEL_IN, "internal": 1, **values})
		with self.assertRaises(frappe.ValidationError):
			self.store("SHR", CHANNEL_IN)

	def test_a_store_scoped_role_off_the_board_adds_no_store_to_it(self):
		self.assertEqual(design_scope(STAFF_OPS), {CHANNEL_IN})
		self.assertEqual(self.seen(STAFF_OPS), {self.at_in})

	def test_a_seller_keeps_their_stores_and_gains_the_internal_ones(self):
		self.assertEqual(design_scope(STAFF_SELLER), {CHANNEL_A, CHANNEL_IN})
		self.assertEqual(self.seen(STAFF_SELLER), {self.at_a, self.at_in})

	def test_a_partner_never_gets_the_internal_stores_and_an_open_role_keeps_every_store(self):
		self.assertEqual(design_scope(STAFF_PARTNER), {CHANNEL_B})
		self.assertIsNone(design_scope(STAFF_DESIGNER))
		self.assertEqual(self.seen(STAFF_DESIGNER), self.all)

	def test_a_store_turned_internal_shows_at_once(self):
		frappe.db.set_value("VET Design Store", "XYZ", "internal", 1)
		self.assertEqual(design_scope(STAFF), {CHANNEL_B, CHANNEL_IN})
