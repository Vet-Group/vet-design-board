"""Clean the free text the board stored before it neutralised HTML inside JSON (Vet-Group/erp#1101), with the same
function as every write of the board and the Lark import (`lark_board_import._cleaned`, `design_task._clean`).

Only rows that hold a tag are read, and only those the cleaning changes are written, without touching their modified
time: running it again changes nothing. File URLs (`cover_source`, `result_files`, a pin's `file_url`) are left as they
are, since a changed URL would no longer name its File; the board refuses new ones with a tag. Back up the tables below
before a site runs it (the deploy's step).
"""

import frappe

from vet_design_board import design_task
from vet_design_board.core.design_task_flow import TAG_START
from vet_design_board.design_board_setup import COMMENT, EVENT, PIN, ROUND, TASK
from vet_design_board.lark_board_import import _cleaned

COLUMNS = {
	TASK: (
		"theme",
		"product",
		"request_text",
		"reference_links",
		"void_reason",
		"note",
		"legacy_url",
		"legacy_designer_code",
		"legacy_order_code",
		"legacy_sku_fulfillment",
		"legacy_data",
	),
	ROUND: ("result_links", "return_reason"),
	EVENT: ("note",),
	PIN: ("note",),
	COMMENT: ("body",),
}


def execute() -> dict[str, int]:
	"""Per DocType, how many rows were cleaned."""
	changed = {}
	for doctype, columns in COLUMNS.items():
		changed[doctype] = 0
		holds_tag = " or ".join(f"`{column}` regexp %(tag)s" for column in columns)
		# nosemgrep: frappe-sql-format-injection  # only the table and column names of this module are formatted in
		rows = frappe.db.sql(
			f"select name, {', '.join(f'`{c}`' for c in columns)} from `tab{doctype}` where {holds_tag}",
			{"tag": TAG_START.pattern},
			as_dict=True,
		)
		for row in rows:
			try:
				clean = _cleaned(row)
			except (ValueError, TypeError, AttributeError):
				# `legacy_data` that is not the import's JSON of texts is cleaned as one text.
				clean = {
					**_cleaned({**row, "legacy_data": None}),
					"legacy_data": design_task._clean(row.legacy_data),
				}
				print(f"defuse_stored_html: legacy_data of {doctype} {row.name} cleaned as one text")
			values = {column: clean[column] for column in columns if clean[column] != row[column]}
			if values:
				frappe.db.set_value(doctype, row.name, values, update_modified=False)
				changed[doctype] += 1
	print(f"defuse_stored_html: rows cleaned {changed}")
	return changed
