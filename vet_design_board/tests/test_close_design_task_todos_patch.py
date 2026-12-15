import frappe

from vet_design_board.design_board_setup import TASK
from vet_design_board.patches import close_design_task_todos
from vet_design_board.tests.design_board_testing import DRAWER
from vet_design_board.tests.test_design_task_flow import TaskCase


class TestCloseDesignTaskTodosPatch(TaskCase):
	def test_open_todos_of_design_tasks_are_closed_and_a_rerun_closes_none(self):
		task = self.new(designer=DRAWER)["task"]
		frappe.get_doc(
			{
				"doctype": "ToDo",
				"reference_type": TASK,
				"reference_name": task,
				"allocated_to": DRAWER,
				"description": "x",
			}
		).insert(ignore_permissions=True)
		self.assertEqual(close_design_task_todos.execute(), 1)
		self.assertFalse(frappe.db.exists("ToDo", {"reference_name": task, "status": "Open"}))
		self.assertTrue(frappe.db.exists("ToDo", {"reference_name": task, "status": "Closed"}))
		self.assertFalse(frappe.parse_json(self.field(task, "_assign") or "[]"))
		self.assertEqual(close_design_task_todos.execute(), 0)

	def test_a_todo_whose_task_is_gone_is_closed_without_failing(self):
		task = self.new(designer=DRAWER)["task"]
		frappe.get_doc(
			{
				"doctype": "ToDo",
				"reference_type": TASK,
				"reference_name": task,
				"allocated_to": DRAWER,
				"description": "x",
			}
		).insert(ignore_permissions=True)
		frappe.db.delete(TASK, task)
		self.assertEqual(close_design_task_todos.execute(), 1)
		self.assertTrue(frappe.db.exists("ToDo", {"reference_name": task, "status": "Closed"}))
