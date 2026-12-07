"""How soon a design task is wanted: the person who asks sets it when the task is made; afterwards only that person, a
Creative Lead and the admins change it, and everyone else reads it. The server decides, so a refused change writes
nothing. The board sorts and filters by it."""

import frappe

from vet_erp.core import design_task_flow as flow
from vet_erp.vet_design import design_task
from vet_erp.vet_design.design_board_setup import EVENT, TASK
from vet_erp.vet_design.tests.design_board_testing import DRAWER, LEAD, SELLER_A, SELLER_B
from vet_erp.vet_design.tests.test_design_task_flow import SELLER_DRAWER, TaskCase
from vet_erp.vet_governance.tests import governance_testing as gt
from vet_erp.vet_workspace.screens import design_board

REFUSED = (frappe.ValidationError, frappe.exceptions.FrappeTypeError)
OPS_LEAD, ADMIN_USER = (gt.email(f"desboard-{n}") for n in ("ops-lead", "admin"))


class PriorityCase(TaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		gt.make_user(OPS_LEAD, ("VET Operations Lead",))
		gt.make_user(ADMIN_USER, ("System Manager",))

	def priority(self, task: str) -> int:
		return frappe.db.get_value(TASK, task, "priority")

	def set_by(self, user: str, task: str, level: int):
		return self.as_user(user, design_task.set_priority, task, level)

	def events(self, task: str) -> list[str]:
		return frappe.get_all(EVENT, filters={"parent": task}, order_by="idx asc", pluck="event")


class TestCreate(PriorityCase):
	def test_a_task_is_normal_unless_the_requester_says_otherwise(self):
		self.assertEqual(self.priority(self.new()["task"]), flow.NORMAL)
		for level in (flow.HIGH, flow.URGENT):
			self.assertEqual(self.priority(self.new(priority=level)["task"]), level)

	def test_an_unknown_level_makes_no_task(self):
		before = frappe.db.count(TASK)
		# A number off the scale is refused by the task; a word is refused by Frappe's check of the argument type.
		for level in (3, -1, "high", None):
			with self.subTest(level=level):
				self.assertRaises(REFUSED, self.new, priority=level)
		self.assertEqual(frappe.db.count(TASK), before)

	def test_a_row_made_before_the_field_is_normal(self):
		# The column is added with a default, so the rows that were there take it and no patch is needed.
		column = frappe.db.sql("show columns from `tabVET Design Task` like 'priority'", as_dict=True)[0]
		self.assertEqual((column["Null"], str(column["Default"])), ("NO", "0"))

	def test_a_revision_starts_normal(self):
		task = self.done_task(priority=flow.URGENT)
		revised = self.as_user(SELLER_A, design_task.revise, task, "Thêm chữ")["task"]
		self.assertEqual(self.priority(revised), flow.NORMAL)


class TestWho(PriorityCase):
	def test_the_requester_the_creative_lead_and_the_admins_may_change_it(self):
		task = self.new()["task"]
		for level, user in enumerate((SELLER_A, LEAD, OPS_LEAD, ADMIN_USER), start=1):
			with self.subTest(user=user):
				self.set_by(user, task, level % 3)
				self.assertEqual(self.priority(task), level % 3)
		self.assertEqual(self.events(task)[1:], ["prioritized"] * 4)

	def test_the_change_is_in_the_history_with_levels_only(self):
		task = self.new()["task"]
		self.set_by(SELLER_A, task, flow.URGENT)
		note = frappe.db.get_value(EVENT, {"parent": task, "event": "prioritized"}, "note")
		self.assertEqual(note, "priority: 0 → 2")

	def test_a_designer_and_a_seller_who_did_not_ask_are_refused_and_nothing_is_written(self):
		task = self.new(designer=DRAWER)["task"]
		for user in (DRAWER, SELLER_DRAWER, SELLER_B):
			with self.subTest(user=user):
				self.assertRaises(frappe.PermissionError, self.set_by, user, task, flow.URGENT)
		self.assertEqual(self.priority(task), flow.NORMAL)
		self.assertEqual(self.events(task), ["created"])

	def test_a_level_outside_the_three_is_refused(self):
		task = self.new()["task"]
		for level in (3, -1, "urgent", None):
			with self.subTest(level=level):
				self.assertRaises(REFUSED, self.set_by, SELLER_A, task, level)

	def test_the_brief_update_cannot_carry_it(self):
		task = self.new()["task"]
		self.assertRaises(
			frappe.ValidationError, self.as_user, SELLER_A, design_task.update, task, "todo", {"priority": 2}
		)
		self.assertEqual(self.priority(task), flow.NORMAL)

	def test_the_same_level_writes_nothing(self):
		task = self.new(priority=flow.HIGH)["task"]
		self.assertEqual(self.set_by(SELLER_A, task, flow.HIGH), "todo")
		self.assertEqual(self.events(task), ["created"])


class TestWhen(PriorityCase):
	def test_it_changes_while_the_task_is_open_in_any_column(self):
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(DRAWER, design_task.submit, task, "in_progress", result_links="https://example.test/r")
		self.set_by(SELLER_A, task, flow.URGENT)
		self.as_user(SELLER_A, design_task.return_, task, 1, "Sửa màu")
		self.set_by(SELLER_A, task, flow.HIGH)
		self.as_user(SELLER_A, design_task.pause, task, "returned", "Chờ khách")
		self.set_by(SELLER_A, task, flow.NORMAL)
		self.assertEqual(self.priority(task), flow.NORMAL)

	def test_a_done_voided_or_lark_task_keeps_its_level(self):
		done = self.done_task()
		voided = self.new()["task"]
		self.as_user(SELLER_A, design_task.void, voided, "todo", "Khách huỷ")
		for task in (done, voided, self.legacy_task()):
			with self.subTest(task=task):
				self.assertRaises(frappe.ValidationError, self.set_by, LEAD, task, flow.URGENT)
				self.assertEqual(self.priority(task), flow.NORMAL)


class TestBoard(PriorityCase):
	def setUp(self):
		super().setUp()
		self.normal = self.new(deadline="2099-12-20 10:00:00")["task"]
		self.high = self.new(deadline="2099-12-22 10:00:00", priority=flow.HIGH)["task"]
		self.urgent = self.new(deadline="2099-12-24 10:00:00", priority=flow.URGENT)["task"]

	def column(self, filters=None) -> list[str]:
		found = self.as_user(SELLER_A, design_board.board, filters)["columns"]["todo"]["cards"]
		return [card.name for card in found]

	def test_the_sheet_and_cards_carry_it(self):
		self.assertEqual(self.as_user(SELLER_A, design_board.task, self.urgent)["task"]["priority"], 2)
		cards = self.as_user(SELLER_A, design_board.board)["columns"]["todo"]["cards"]
		self.assertEqual({card.name: card.priority for card in cards}[self.high], flow.HIGH)

	def test_the_sheet_says_who_may_change_it(self):
		def action(user):
			return self.as_user(user, design_board.task, self.normal)["actions"]["priority"]

		for user in (SELLER_A, LEAD):
			self.assertEqual(action(user), {"allowed": True, "reason": None})
		for user in (DRAWER, SELLER_DRAWER):
			self.assertEqual(action(user), {"allowed": False, "reason": design_board.NOT_REQUESTER})

	def test_the_board_lists_the_urgent_ones_first_when_asked_and_by_deadline_otherwise(self):
		self.assertEqual(self.column(), [self.normal, self.high, self.urgent])
		self.assertEqual(self.column({"sort": "priority"}), [self.urgent, self.high, self.normal])

	def test_the_list_sorts_by_it(self):
		rows = self.as_user(SELLER_A, design_board.rows, None, 0, 50, "priority desc")["rows"]
		self.assertEqual([row.name for row in rows][:3], [self.urgent, self.high, self.normal])

	def test_the_filter_keeps_high_and_urgent_or_urgent_only(self):
		self.assertEqual(self.column({"priority": 1}), [self.high, self.urgent])
		self.assertEqual(self.column({"priority": 2}), [self.urgent])
		self.assertEqual(self.as_user(SELLER_A, design_board.rows, {"priority": "2"}, 0, 50)["total"], 1)

	def test_a_filter_or_sort_that_is_not_one_is_refused(self):
		for filters in ({"priority": 0}, {"priority": "x"}, {"sort": "deadline"}, {"sort": "priority desc"}):
			with self.subTest(filters=filters):
				self.assertRaises(frappe.ValidationError, self.as_user, SELLER_A, design_board.board, filters)
