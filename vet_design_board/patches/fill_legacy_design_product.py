"""Give the design tasks the Lark import brought over before it set their product the product of their category, as a
design task asked for on the ERP has, so the board's filter "Sản phẩm" finds them.

Only Lark history design tasks with no product and a category that has one are written, without touching their
modified time: running it again changes nothing. Back up `tabVET Design Task` before a site runs it (the deploy's step).
"""

import frappe

from vet_design_board.design_board_setup import CATEGORY, TASK

JOINED = f"`tab{TASK}` t join `tab{CATEGORY}` c on c.name = t.category"
# Lark history design tasks with no product whose category has one.
MISSING = "t.is_legacy = 1 and t.work_type = 'design' and ifnull(t.product, '') = '' and ifnull(c.product, '') != ''"


def execute() -> int:
	"""How many tasks got a product."""
	count = frappe.db.sql(f"select count(*) from {JOINED} where {MISSING}")[0][0]
	if count:
		frappe.db.sql(f"update {JOINED} set t.product = c.product where {MISSING}")
	return count
