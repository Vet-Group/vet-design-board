"""The hourly job that marks a task as sold once an order item holds its SKU: it only sets the mark."""

import frappe

from vet_design_board import design_sales, design_task
from vet_design_board.design_board_setup import EVENT, TASK
from vet_design_board.tests.design_board_testing import SELLER_A, order_item
from vet_design_board.tests.test_design_task_flow import TaskCase


class TestMarkSoldTasks(TaskCase):
	def setUp(self):
		super().setUp()
		self.sold, self.cancelled, self.by_hand, self.voided, self.unsold = (
			self.new()["task"] for _ in range(5)
		)
		self.as_user(SELLER_A, design_task.void, self.voided, "todo", "Customer cancelled")
		frappe.db.set_value(TASK, self.by_hand, "has_sales", 1)

	def marked(self, task: str) -> int:
		return frappe.db.get_value(TASK, task, "has_sales")

	def sku(self, task: str) -> str:
		return frappe.db.get_value(TASK, task, "sku")

	def test_a_live_order_item_marks_the_task_and_nothing_else_does(self):
		order_item("SALES-JOB-O1", self.sku(self.sold), "Shipped")
		order_item("SALES-JOB-O2", self.sku(self.cancelled), "Cancelled")
		order_item("SALES-JOB-O3", self.sku(self.voided))
		before = frappe.db.get_value(TASK, self.sold, ["modified", "events_count"])
		design_sales.mark_sold_tasks()
		self.assertEqual(self.marked(self.sold), 1)
		self.assertIsNotNone(frappe.db.get_value(TASK, self.sold, "has_sales_at"))
		self.assertIsNone(frappe.db.get_value(TASK, self.sold, "has_sales_by"))
		self.assertEqual(frappe.db.get_value(TASK, self.sold, ["modified", "events_count"]), before)
		self.assertEqual(frappe.db.count(EVENT, {"parent": self.sold, "event": "annotated"}), 0)
		for task in (self.cancelled, self.voided, self.unsold):
			with self.subTest(task=task):
				self.assertEqual(self.marked(task), 0)

	def test_a_mark_set_by_hand_stays_and_a_second_run_changes_nothing(self):
		order_item("SALES-JOB-O1", self.sku(self.sold))
		design_sales.mark_sold_tasks()
		stamp = frappe.db.get_value(TASK, self.sold, "has_sales_at")
		design_sales.mark_sold_tasks()
		self.assertEqual(self.marked(self.by_hand), 1)
		self.assertEqual(frappe.db.get_value(TASK, self.sold, "has_sales_at"), stamp)
		self.assertIsNone(frappe.db.get_value(TASK, self.by_hand, "has_sales_at"))
