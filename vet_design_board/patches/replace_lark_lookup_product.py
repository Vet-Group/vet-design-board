"""Give the Lark history design tasks, and the SKUs the import registered for them, the product of their category in
place of what the import took from Lark's `Mã sản phẩm`: that column only looks up the category's product, and the dump
holds the lookup's internal ids (`opt…`), so the board's filter "Sản phẩm" found none of them.

Only a product that is empty or not a product of the catalog is written, without touching the modified time: running
it again changes nothing. A task with no category, or one whose category has no product, is left with none. Back up
`tabVET Design Task` and `tabVET Design SKU` before a site runs it (the deploy's step).
"""

import frappe

from vet_design_board.design_board_setup import CATEGORY, PRODUCT, SKU, TASK

TASKS = f"`tab{TASK}` t left join `tab{CATEGORY}` c on c.name = t.category"
# Lark history design tasks whose product is not the catalog product of their category.
WRONG_TASK = (
	"t.is_legacy = 1 and t.work_type = 'design' and ifnull(t.product, '') != ifnull(c.product, '') and"
	f" (ifnull(t.product, '') = '' or not exists (select 1 from `tab{PRODUCT}` p where p.name = t.product))"
)
SKUS = f"`tab{SKU}` s left join `tab{TASK}` t on t.name = s.first_task"
# SKUs whose product is not one of the catalog: they take the product of their first task.
WRONG_SKU = (
	f"ifnull(s.product, '') != '' and not exists (select 1 from `tab{PRODUCT}` p where p.name = s.product)"
)


def execute() -> int:
	"""How many tasks and SKUs got their product."""
	tasks = frappe.db.sql(f"select count(*) from {TASKS} where {WRONG_TASK}")[0][0]
	if tasks:
		frappe.db.sql(f"update {TASKS} set t.product = nullif(c.product, '') where {WRONG_TASK}")
	skus = frappe.db.sql(f"select count(*) from {SKUS} where {WRONG_SKU}")[0][0]
	if skus:
		frappe.db.sql(f"update {SKUS} set s.product = nullif(t.product, '') where {WRONG_SKU}")
	return tasks + skus
