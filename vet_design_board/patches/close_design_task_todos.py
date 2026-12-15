"""Close the open ToDos on design tasks: the board used to write one for the person a task waits on, and My Work listed
them next to the board's own assignment.

Every open ToDo on a design task is closed, a hand-made one too; running it again finds nothing open. The ToDo is saved
as a document, as the board closed them, so the person leaves the task's `_assign` and its timeline notes it. A ToDo
whose task is gone has no `_assign` or timeline to update, so only its status is written.
"""

import frappe

from vet_design_board.design_board_setup import TASK


def execute() -> int:
	"""How many ToDos were closed."""
	todos = frappe.get_all(
		"ToDo", filters={"reference_type": TASK, "status": "Open"}, fields=["name", "reference_name"]
	)
	for todo in todos:
		if frappe.db.exists(TASK, todo.reference_name):
			doc = frappe.get_doc("ToDo", todo.name)
			doc.status = "Closed"
			doc.save(ignore_permissions=True)
		else:
			frappe.db.set_value("ToDo", todo.name, "status", "Closed")
	print(f"close_design_task_todos: ToDo closed {len(todos)}")
	return len(todos)
