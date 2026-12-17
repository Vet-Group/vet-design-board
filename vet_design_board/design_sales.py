"""The has-sales mark of the tasks, set from the orders: the hourly job.

A task has sales once its SKU has an order item that is not cancelled (the definition of `design_board._sales`). The
job only ever sets the mark, never clears it: sellers mark tasks by hand too, and a cancelled order does not undo that.
It is one UPDATE and leaves `modified`, the events and the board's realtime alone, as the other bulk writes of the app
do; the time is written, no person (the job is no one)."""

import frappe
from frappe.query_builder.functions import Count
from frappe.utils import now_datetime
from vet_erp.contract import orders

from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import TASK
from vet_design_board.screens.design_board import LINE


def mark_sold_tasks() -> None:
	"""The job of every hour: `has_sales` = 1 on each task, not void, whose SKU an order item holds."""
	task, line = frappe.qb.DocType(TASK), frappe.qb.DocType(LINE)
	unmarked = (
		(task.has_sales == 0)
		& (task.status != flow.VOID)
		& (task.sku != "")
		& task.sku.isin(
			frappe.qb.from_(line).select(line.sku).where(line.state != orders.LINE_CANCELLED).distinct()
		)
	)
	count = frappe.qb.from_(task).select(Count("*")).where(unmarked).run()[0][0]
	if not count:
		return
	frappe.qb.update(task).set(task.has_sales, 1).set(task.has_sales_at, now_datetime()).where(unmarked).run()
	frappe.logger("vet_design").info(f"design sales: {count} tasks marked as sold")
