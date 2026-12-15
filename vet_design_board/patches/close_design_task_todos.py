"""Close the open ToDos on design tasks: the board used to write one for the person a task waits on, and My Work listed
them next to the board's own assignment.

Only the board wrote ToDos on a design task. A closed ToDo stays, and running it again finds nothing open. The ToDo is
saved as a document, as the board closed them, so the person leaves the task's `_assign` and its timeline notes it.
"""

import frappe

from vet_design_board.design_board_setup import TASK


def execute() -> int:
	"""How many ToDos were closed."""
	todos = frappe.get_all("ToDo", filters={"reference_type": TASK, "status": "Open"}, pluck="name")
	for name in todos:
		todo = frappe.get_doc("ToDo", name)
		todo.status = "Closed"
		todo.save(ignore_permissions=True)
	print(f"close_design_task_todos: ToDo closed {len(todos)}")
	return len(todos)
