"""The composite indexes behind the board's column reads and the scoped screens."""

import frappe
from frappe.tests import IntegrationTestCase

from vet_design_board.design_board_setup import TASK
from vet_design_board.screens import design_board, design_queue
from vet_design_board.vet_design_board.doctype.vet_design_task.vet_design_task import on_doctype_update


def indexed_columns(table: str) -> set[tuple[str, ...]]:
	rows = frappe.db.sql(f"SHOW INDEX FROM `{table}`", as_dict=True)
	by_name: dict[str, list[tuple[int, str]]] = {}
	for row in rows:
		by_name.setdefault(row["Key_name"], []).append((row["Seq_in_index"], row["Column_name"]))
	return {tuple(column for _, column in sorted(columns)) for columns in by_name.values()}


class TestDesignTaskIndexes(IntegrationTestCase):
	def test_the_hot_filters_have_composite_indexes(self):
		indexes = indexed_columns(f"tab{TASK}")
		self.assertIn(("status", "is_legacy", "deadline"), indexes)
		self.assertIn(("work_type", "status"), indexes)
		# The tasks of a page of order items (`design_order.of_lines`).
		self.assertIn(("order_line",), indexes)
		# The tasks of a design (`design_order.of_designs`): with its lock, a scan would hold every row it reads.
		self.assertIn(("order_design",), indexes)

	def test_the_tasks_there_to_be_claimed_can_be_read_through_an_index(self):
		where, _ = design_board._where(design_queue.CLAIMABLE)
		query = frappe.qb.get_query(TASK, filters=where, fields=["name"]).get_sql()
		plan = frappe.db.sql(f"EXPLAIN {query}", as_dict=True)[0]
		self.assertIn("status", plan.possible_keys or "")

	def test_adding_them_again_changes_nothing(self):
		before = indexed_columns(f"tab{TASK}")
		on_doctype_update()
		self.assertEqual(indexed_columns(f"tab{TASK}"), before)
