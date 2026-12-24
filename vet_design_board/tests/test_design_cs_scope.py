"""Customer Support asks for designs like a Seller, inside the stores they are assigned to and nowhere else: nothing
assigned is no store, a store of a design partner is never theirs, and their other screens keep every store."""

import frappe
from vet_erp.contract import access, testing
from vet_erp.contract.access import store_scope
from vet_erp.contract.testing import design_scope, sync_store_permissions

from vet_design_board import design_requester, design_task
from vet_design_board.design_board_setup import SKU, STORE, TASK
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import (
	CHANNEL_A,
	CHANNEL_B,
	DRAWER,
	LEAD,
	LEAD_SELLER,
	channel_store,
)
from vet_design_board.tests.test_design_task_flow import TaskCase

CS_A, CS_B, CS_NONE, CS_PARTNER, CS_DESIGNER, CS_HAND, CS_MOVED, HR_A, HR_NONE = (
	testing.email(f"desboard-{n}")
	for n in (
		"cs-a",
		"cs-b",
		"cs-none",
		"cs-partner",
		"cs-designer",
		"cs-hand",
		"cs-moved",
		"hr-a",
		"hr-none",
	)
)
CHANNEL_PA = "DESBOARD-CSPA"
GATES = ("design.board.read", "design.task.create", "design.task.manage", "design.task.decide")


class TestCustomerSupportScope(TaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		channel_store(CHANNEL_PA)
		for user, roles, channels in (
			(CS_A, ("VET CS",), (CHANNEL_A,)),
			(CS_B, ("VET CS",), (CHANNEL_B,)),
			(CS_NONE, ("VET CS",), ()),
			# Granted a partner's store by hand: the grant must show nothing of it.
			(CS_PARTNER, ("VET CS",), (CHANNEL_PA,)),
			(CS_DESIGNER, ("VET CS", "VET Designer"), (CHANNEL_A,)),
			(CS_MOVED, ("VET Designer",), ()),
			(CS_HAND, ("VET CS",), ()),
			(HR_A, ("VET HR",), (CHANNEL_A,)),
			(HR_NONE, ("VET HR",), ()),
		):
			testing.make_user(user, roles)
			sync_store_permissions(user, set(channels), STORE)
		# The Seller who asks in the partner's store, as the Lead did before the Lead role lost the right to ask.
		frappe.get_doc(
			{
				"doctype": "User Permission",
				"user": LEAD_SELLER,
				"allow": "VET Channel Store",
				"for_value": CHANNEL_PA,
			}
		).insert(ignore_permissions=True)

	def setUp(self):
		super().setUp()
		self.store("XYZ", CHANNEL_B)
		self.store("PTA", CHANNEL_PA, partner=1)
		self.store("NOCH", None)
		self.at_a = self.new()["task"]
		self.at_b = self.new(user=LEAD_SELLER, design_store="XYZ")["task"]
		self.at_partner = self.new(user=LEAD_SELLER, design_store="PTA")["task"]
		self.all = {self.at_a, self.at_b, self.at_partner}

	def seen(self, user, doctype=TASK) -> set[str]:
		return set(self.as_user(user, frappe.get_list, doctype, pluck="name", limit=500)) & self.all

	def test_customer_support_has_the_seller_gates_and_none_of_the_designers(self):
		for key in GATES:
			self.assertTrue(access.allows(key, CS_A), key)
		for key in ("design.task.work", "design.points.read", "design.catalog.manage"):
			self.assertFalse(access.allows(key, CS_A), key)

	def test_hr_asks_for_designs_like_customer_support_inside_its_granted_stores(self):
		for key in GATES:
			self.assertTrue(access.allows(key, HR_A), key)
		for key in ("design.task.work", "design.catalog.manage"):
			self.assertFalse(access.allows(key, HR_A), key)
		self.assertIsNone(store_scope(HR_A))
		self.assertEqual(design_scope(HR_A), {CHANNEL_A})
		self.assertEqual(self.seen(HR_A), {self.at_a})
		made = self.new(user=HR_A)["task"]
		self.assertEqual(frappe.db.get_value(TASK, made, "requested_by"), HR_A)
		for store in ("XYZ", "PTA", "NOCH"):
			self.assertRaises(frappe.PermissionError, self.new, user=HR_A, design_store=store)
		self.assertEqual(design_scope(HR_NONE), set())
		self.assertEqual(self.seen(HR_NONE), set())
		self.assertRaises(frappe.PermissionError, self.new, user=HR_NONE)

	def test_a_person_reads_only_the_tasks_of_their_assigned_stores(self):
		self.assertEqual(self.seen(CS_A), {self.at_a})
		self.assertEqual(self.seen(CS_B), {self.at_b})
		for task in (self.at_b, self.at_partner):
			self.assertFalse(self.as_user(CS_A, frappe.has_permission, TASK, "read", task), task)
			self.assertRaises(frappe.PermissionError, self.as_user, CS_A, design_board.task, task)
		listed = {row.name for row in self.as_user(CS_A, design_board.rows, None, 0, 100)["rows"]}
		self.assertEqual(listed & self.all, {self.at_a})
		cards = self.as_user(CS_A, design_board.board)["columns"]
		self.assertEqual({card.name for c in cards.values() for card in c["cards"]} & self.all, {self.at_a})
		stores = {store.name for store in self.as_user(CS_A, design_board.options)["stores"]}
		self.assertEqual(stores & {"ABC", "XYZ", "PTA", "NOCH"}, {"ABC"})
		skus = {frappe.db.get_value(TASK, task, "sku_ref") for task in self.all}
		listed_skus = set(self.as_user(CS_A, frappe.get_list, SKU, pluck="name", limit=500))
		self.assertEqual(listed_skus & skus, {frappe.db.get_value(TASK, self.at_a, "sku_ref")})

	def test_a_designer_who_is_also_customer_support_runs_the_tasks_and_pauses_as_who_manages_them(self):
		"""vet_erp limits nobody who is also a Designer (`design_scope`), so such a person manages what they read: they
		take up a task whoever paused it, and pause one they do not hold."""
		task = self.new(designer=CS_DESIGNER)["task"]
		self.assertFalse(
			design_requester.not_theirs("design.task.manage", frappe.get_doc(TASK, task), CS_DESIGNER)
		)
		self.as_user(LEAD, design_task.pause, task, "todo", "x")
		self.assertEqual(self.as_user(CS_DESIGNER, design_task.resume, task), "todo")
		self.as_user(LEAD, design_task.assign, task, DRAWER, "todo")
		self.assertEqual(self.as_user(CS_DESIGNER, design_task.pause, task, "todo", "x"), "paused")

	def test_a_person_with_no_assigned_store_sees_nothing(self):
		self.assertEqual(design_scope(CS_NONE), set())
		self.assertEqual(self.seen(CS_NONE), set())
		self.assertEqual(set(self.as_user(CS_NONE, frappe.get_list, STORE, pluck="name", limit=500)), set())
		self.assertEqual(self.as_user(CS_NONE, design_board.options)["stores"], [])
		self.assertRaises(frappe.PermissionError, self.new, user=CS_NONE)

	def test_a_partner_store_is_never_theirs_even_when_granted(self):
		self.assertEqual(design_scope(CS_PARTNER), set())
		self.assertEqual(self.seen(CS_PARTNER), set())
		self.assertFalse(self.as_user(CS_PARTNER, frappe.has_permission, STORE, "read", "PTA"))

	def test_they_ask_for_designs_in_their_stores_only(self):
		made = self.new(user=CS_A)["task"]
		self.assertEqual(frappe.db.get_value(TASK, made, "requested_by"), CS_A)
		self.as_user(CS_A, design_task.update, made, "todo", {"quantity": 2})
		for store in ("XYZ", "PTA", "NOCH"):
			self.assertRaises(frappe.PermissionError, self.new, user=CS_A, design_store=store)
		self.assertRaises(
			frappe.PermissionError, self.as_user, CS_A, design_task.update, self.at_b, "todo", {}
		)
		self.assertRaises(
			frappe.PermissionError, self.as_user, CS_A, design_task.pause, self.at_b, "todo", "x"
		)

	def test_their_other_screens_keep_every_store(self):
		self.assertIsNone(store_scope(CS_A))
		self.assertEqual(design_scope(CS_A), {CHANNEL_A})
		grants = frappe.get_all("User Permission", filters={"user": CS_A, "allow": "VET Channel Store"})
		self.assertEqual(frappe.db.get_value("User Permission", grants[0].name, "apply_to_all_doctypes"), 0)
		# The sync of the groups for every store leaves the design grants alone.
		self.assertEqual(sync_store_permissions(CS_A, set()), (set(), set()))
		self.assertEqual(design_scope(CS_A), {CHANNEL_A})

	def test_a_designer_who_is_also_customer_support_keeps_every_store(self):
		self.assertIsNone(design_scope(CS_DESIGNER))
		self.assertEqual(self.seen(CS_DESIGNER), self.all)
		self.assertEqual(self.seen(DRAWER), self.all)

	def notice(self, user, task) -> str:
		return (
			frappe.get_doc(
				{
					"doctype": "Notification Log",
					"for_user": user,
					"from_user": "Administrator",
					"document_type": TASK,
					"document_name": task,
					"type": "Mention",
					"subject": "TEST design notice",
					"read": 0,
				}
			)
			.insert(ignore_permissions=True)
			.name
		)

	def test_the_frappe_commands_keep_a_limited_person_inside_their_stores(self):
		# Limited on the design board alone: the gate of the replaced Frappe commands must see it.
		frappe.set_user(CS_A)
		self.addCleanup(frappe.set_user, "Administrator")
		self.assertTrue(testing.is_limited())
		frappe.set_user(CS_DESIGNER)
		self.assertFalse(testing.is_limited())
		frappe.set_user(DRAWER)
		self.assertFalse(testing.is_limited())
		frappe.set_user("Administrator")

		ours, theirs = self.notice(CS_A, self.at_a), self.notice(CS_A, self.at_b)
		self.as_user(CS_A, testing.mark_as_read, theirs)
		self.assertEqual(frappe.db.get_value("Notification Log", theirs, "read"), 0)
		self.as_user(CS_A, testing.mark_all_as_read)
		self.assertEqual(frappe.db.get_value("Notification Log", ours, "read"), 1)
		self.assertEqual(frappe.db.get_value("Notification Log", theirs, "read"), 0)

		for task in (self.at_b, self.at_partner):
			self.assertRaises(frappe.DoesNotExistError, self.as_user, CS_A, testing.linked_with, TASK, task)
			self.assertRaises(
				frappe.DoesNotExistError, self.as_user, CS_A, testing.get_open_count, TASK, task
			)

	def test_the_bytes_of_another_stores_task_are_not_downloadable(self):
		files = {
			task: frappe.get_doc(
				{
					"doctype": "File",
					"file_name": f"cs-{task}.txt",
					"attached_to_doctype": TASK,
					"attached_to_name": task,
					"is_private": 1,
					"content": f"design bytes of {task}".encode(),
				}
			).insert(ignore_permissions=True)
			for task in (self.at_a, self.at_b)
		}
		for task, allowed in ((self.at_a, True), (self.at_b, False)):
			file = frappe.get_doc("File", files[task].name)
			frappe.set_user(CS_A)
			self.addCleanup(frappe.set_user, "Administrator")
			self.assertEqual(file.is_downloadable(), allowed, task)
			frappe.set_user("Administrator")

	def test_a_partner_store_granted_for_every_doctype_is_still_not_theirs(self):
		# What an administrator makes in the Desk: the default grant applies to every DocType.
		for channel in (CHANNEL_A, CHANNEL_PA):
			frappe.get_doc(
				{
					"doctype": "User Permission",
					"user": CS_HAND,
					"allow": "VET Channel Store",
					"for_value": channel,
				}
			).insert(ignore_permissions=True)
		self.addCleanup(frappe.clear_cache, user=CS_HAND)
		self.assertEqual(store_scope(CS_HAND), {CHANNEL_A, CHANNEL_PA})
		self.assertEqual(design_scope(CS_HAND), {CHANNEL_A})
		self.assertEqual(self.seen(CS_HAND), {self.at_a})
		self.assertFalse(self.as_user(CS_HAND, frappe.has_permission, STORE, "read", "PTA"))

	def test_a_person_moved_to_customer_support_is_limited_before_the_role_cache_clears(self):
		self.assertIsNone(design_scope(CS_MOVED))
		frappe.get_roles(CS_MOVED)  # the cache now holds the Designer role alone
		frappe.db.delete("Has Role", {"parent": CS_MOVED, "parenttype": "User", "role": "VET Designer"})
		frappe.get_doc(
			{
				"doctype": "Has Role",
				"parent": CS_MOVED,
				"parenttype": "User",
				"parentfield": "roles",
				"role": "VET CS",
			}
		).db_insert()
		self.addCleanup(frappe.clear_cache, user=CS_MOVED)
		self.assertEqual(design_scope(CS_MOVED), set())

	def test_notices_of_a_partner_task_stay_hidden_from_a_person_with_a_hand_made_grant(self):
		for channel in (CHANNEL_A, CHANNEL_PA):
			frappe.get_doc(
				{
					"doctype": "User Permission",
					"user": CS_HAND,
					"allow": "VET Channel Store",
					"for_value": channel,
				}
			).insert(ignore_permissions=True)
		self.addCleanup(frappe.clear_cache, user=CS_HAND)
		ours, theirs = self.notice(CS_HAND, self.at_a), self.notice(CS_HAND, self.at_partner)
		listed = set(
			self.as_user(
				CS_HAND, frappe.get_list, "Notification Log", filters={"for_user": CS_HAND}, pluck="name"
			)
		)
		self.assertEqual(listed & {ours, theirs}, {ours})
