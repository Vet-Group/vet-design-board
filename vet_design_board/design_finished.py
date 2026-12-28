"""The result of a finished design by its SKU, for an order item that lacks its print file: vet_erp may show it to a person
who works on that item and may not read the board. `vet_contract.py` does not name it yet, so nothing calls it today: the
registration comes once a release of vet_erp knows it (contract 1.42).

It is no way into the board. Nothing here is whitelisted: vet_erp checked the item, its store and that it is stopped for
its file, and says who opens a File (it logs that). The answer names the task, when it was finished, the Files of its result
and the links of its result. Never the brief, a reference, a comment, a pin, points, a designer or who asked. Beside it
stands whether a design of the same SKU is under way (`UNDER_WAY`), and since when, so that nobody asks for a second one:
of such a task neither the name nor a File is told. Left out:

- a task that is void or that nobody started, and one whose SKU was voided;
- a video, and an order task (`design_order.of_designs` is asked for that one);
- a personalized design, and any task with a customer's photo from Lark: its result may show the customer;
- a task of another store than the item's (`core.finished_design.of_store`): a SKU typed into an order by hand may be one
  of another store or of a partner. The answer then lacks the item, as it does without any finished design.

A link of the result is told only when the task has no file: a link to a folder may show more than the result.

The match is by SKU, so the design may be older than what the item needs: whoever shows it says of when it is.
"""

import frappe

from vet_design_board import task_cover
from vet_design_board.core import finished_design
from vet_design_board.design_board_setup import ROUND, SKU, STORE, TASK

LARK_RESULT = "lark_result"
UNDER_WAY = ("in_progress", "submitted", "returned", "paused")
MAX_FILES = 10


def of_items(items) -> list[dict]:
	"""`{"sku", "store", "task", "finished_at", "files", "links", "under_way"}` for each of `items`, pairs (SKU, VET Channel
	Store of the order), with a design of that store that is finished and has a result to show, or that is under way. Of the
	latest finished one: `files` are names of File, `links` are http(s) links; `task` is None without one. `under_way` is
	None or `{"paused", "since"}` of the design under way, one at work before one that is paused, then the latest. Only
	reads, with four queries whatever the number of items."""
	wanted: dict[str, dict[str, tuple[str, str]]] = {}
	for sku, store in items:
		if isinstance(sku, str) and isinstance(store, str) and sku.strip() and store.strip():
			wanted.setdefault(sku.strip().casefold(), {})[store.casefold()] = (sku, store)
	if not wanted:
		return []
	tasks = frappe.db.sql(
		f"""select t.name, t.sku, t.status, t.legacy_data, coalesce(t.done_at, t.done_day) as finished_at,
			coalesce(t.started_at, t.requested_at) as since,
			coalesce(nullif(t.design_store, ''), nullif(s.design_store, '')) as design_store
		from `tab{TASK}` t left join `tab{SKU}` s on s.name = t.sku_ref
		where t.sku in %(skus)s and t.work_type = 'design' and t.status in %(told)s and t.personalized = 0
			and coalesce(s.status, 'active') != 'void' and coalesce(s.personalized, 0) = 0
			and not exists (select 1 from `tabFile` f where f.attached_to_doctype = %(task)s
				and f.attached_to_name = t.name and f.attached_to_field = %(photo)s)
		order by t.status = 'paused', coalesce(t.done_at, t.done_day, t.started_at, t.requested_at, t.creation) desc,
			t.creation desc, t.name desc""",
		{
			"skus": tuple(sorted({sku for asked in wanted.values() for sku, _ in asked.values()})),
			"told": ("done", *UNDER_WAY),
			"task": TASK,
			"photo": task_cover.CUSTOMER_FIELD,
		},
		as_dict=True,
	)
	if not tasks:
		return []
	stores = {
		row.name.casefold(): row
		for row in frappe.get_all(
			STORE, fields=["name", "channel_store", "partner", "internal"], limit_page_length=0
		)
	}
	partners = {(row.channel_store or "").casefold() for row in stores.values() if row.partner}
	names = [task.name for task in tasks if task.status == "done"]
	approved, files = (_approved_rounds(names), _files(names)) if names else ({}, {})
	found: dict[tuple[str, str], dict] = {}
	under_way: dict[tuple[str, str], dict] = {}
	for task in tasks:
		key = (task.sku or "").strip().casefold()
		owner = stores.get(task.design_store.casefold(), {}) if task.design_store else None
		told = [
			store
			for store in wanted.get(key, ())
			if (key, store) not in (found if task.status == "done" else under_way)
			and finished_design.of_store(owner, store, store in partners)
		]
		if not told:
			continue
		if task.status != "done":
			state = {"paused": task.status == "paused", "since": task.since}
			under_way.update({(key, store): state for store in told})
			continue
		if task.name in approved:
			urls, text = approved[task.name]
			shown = [file.name for file in files.get(task.name, []) if file.file_url in urls]
			text = None if urls else text  # also when its File is gone
		else:
			text = finished_design.lark_result(task.legacy_data)
			shown = [file.name for file in files.get(task.name, []) if file.attached_to_field == LARK_RESULT]
		links = [] if shown else finished_design.links_of(text)
		if not shown and not links:
			continue
		for store in told:
			found[key, store] = {
				"task": task.name,
				"finished_at": task.finished_at,
				"files": shown[:MAX_FILES],
				"links": links,
			}
	nothing = {"task": None, "finished_at": None, "files": [], "links": []}
	return [
		dict(zip(("sku", "store"), wanted[key][store], strict=True))
		| found.get((key, store), nothing)
		| {"under_way": under_way.get((key, store))}
		for key, store in dict.fromkeys([*found, *under_way])
	]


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
