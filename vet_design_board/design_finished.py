"""The result of a finished design by its SKU, for an order item that lacks its print file: vet_erp shows it to a person
who works on that item and may not read the board (`ORDER_DESIGN_FINISHED` of `vet_contract.py`).

It is no way into the board. Nothing here is whitelisted: vet_erp checked the item, its store and that it is stopped for
its file, and says who opens a File (it logs that). The answer names the task, when it was finished, the Files of its result
and the links of its result. Never the brief, a reference, a comment, a pin, points, a designer or who asked. Left out:

- a task that is not done, and one whose SKU was voided;
- a video, and an order task (`design_order.of_designs` is asked for that one);
- a personalized design, and any task with a customer's photo from Lark: its result may show the customer.

The match is by SKU, so the design may be older than what the item needs: whoever shows it says of when it is.
"""

import frappe

from vet_design_board import task_cover
from vet_design_board.core import finished_design
from vet_design_board.design_board_setup import ROUND, SKU, TASK

LARK_RESULT = "lark_result"
MAX_FILES = 10


def of_skus(skus) -> list[dict]:
	"""`{"sku", "task", "finished_at", "files", "links"}` for each of `skus` with a finished design that has a result to
	show, the latest one: `files` are names of File, `links` are http(s) links. Only reads, with three queries whatever
	the number of SKUs."""
	wanted = {sku.strip().casefold(): sku for sku in skus if isinstance(sku, str) and sku.strip()}
	if not wanted:
		return []
	tasks = frappe.db.sql(
		f"""select t.name, t.sku, t.legacy_data, coalesce(t.done_at, t.done_day) as finished_at
		from `tab{TASK}` t left join `tab{SKU}` s on s.name = t.sku_ref
		where t.sku in %(skus)s and t.work_type = 'design' and t.status = 'done' and t.personalized = 0
			and coalesce(s.status, 'active') != 'void' and coalesce(s.personalized, 0) = 0
			and not exists (select 1 from `tabFile` f where f.attached_to_doctype = %(task)s
				and f.attached_to_name = t.name and f.attached_to_field = %(photo)s)
		order by coalesce(t.done_at, t.done_day, t.creation) desc, t.creation desc, t.name desc""",
		{"skus": tuple(sorted(set(wanted.values()))), "task": TASK, "photo": task_cover.CUSTOMER_FIELD},
		as_dict=True,
	)
	if not tasks:
		return []
	names = [task.name for task in tasks]
	approved, files = _approved_rounds(names), _files(names)
	found = {}
	for task in tasks:
		key = (task.sku or "").strip().casefold()
		if key not in wanted or key in found:
			continue
		if task.name in approved:
			urls, text = approved[task.name]
			shown = [file.name for file in files.get(task.name, []) if file.file_url in urls]
		else:
			text = finished_design.lark_result(task.legacy_data)
			shown = [file.name for file in files.get(task.name, []) if file.attached_to_field == LARK_RESULT]
		links = finished_design.links_of(text)
		if shown or links:
			found[key] = {
				"sku": wanted[key],
				"task": task.name,
				"finished_at": task.finished_at,
				"files": shown[:MAX_FILES],
				"links": links,
			}
	return list(found.values())


def _approved_rounds(names: list[str]) -> dict[str, tuple[set[str], str | None]]:
	"""task → (the URLs of the result files, the links as typed) of its newest approved round."""
	rounds = frappe.get_all(
		ROUND,
		filters={"parenttype": TASK, "parent": ["in", names], "decision": "approved"},
		fields=["parent", "result_files", "result_links"],
		order_by="round_no asc",
		limit_page_length=0,
	)
	return {
		row.parent: (set((row.result_files or "").split("\n")) - {""}, row.result_links) for row in rounds
	}


def _files(names: list[str]) -> dict[str, list]:
	"""task → its private Files that may be a result, the oldest first, one per stored file. A mockup, an original or a
	reference of Lark is none, whatever bytes it shares with one."""
	found: dict[str, list] = {}
	for file in frappe.get_all(
		"File",
		filters={
			"attached_to_doctype": TASK,
			"attached_to_name": ["in", names],
			"is_folder": 0,
			"is_private": 1,
		},
		fields=["name", "attached_to_name", "attached_to_field", "file_url"],
		order_by="creation asc, name asc",
		limit_page_length=0,
	):
		known = found.setdefault(file.attached_to_name, [])
		if file.attached_to_field in (None, "", LARK_RESULT) and file.file_url not in [
			f.file_url for f in known
		]:
			known.append(file)
	return found
