"""Counts of the design board's rows before and after a deploy that moves it between apps, and their comparison.

Run on a site, each step its own command:

    bench --site <site> execute vet_design_board.rehearsal.snapshot --kwargs "{'path': '/tmp/before.json'}"
    bench --site <site> execute vet_design_board.rehearsal.compare \
        --kwargs "{'before': '/tmp/before.json', 'after': '/tmp/after.json', 'module': 'VET Design Board'}"

`snapshot` only reads. `compare` raises on any count that differs or on a board DocType whose module is not `module`
(or whose module the Module Def does not place in the app that owns it). `seed` writes rows in every board table, on
a disposable test site only (the CI rehearsal of the move).

The DocType names are written out, not read from this app's files: the rollback runs this file next to an app that
has no DocType of the board.
"""

import json

import frappe

DOCTYPES = (
	"VET Design Board Designer",
	"VET Design Board Settings",
	"VET Design Brief Picture",
	"VET Design Category",
	"VET Design Category Ref",
	"VET Design Counter",
	"VET Design Month",
	"VET Design Month Designer",
	"VET Design Pin",
	"VET Design Product",
	"VET Design SKU",
	"VET Design Store",
	"VET Design Task",
	"VET Design Task Comment",
	"VET Design Task Event",
	"VET Design Task Round",
)
APP_OF_MODULE = {"VET Design Board": "vet_design_board", "VET Design": "vet_erp"}
# Records of other DocTypes that point at a board record or DocType: (DocType, field naming the board DocType).
POINTING = (
	("File", "attached_to_doctype"),
	("Comment", "reference_doctype"),
	("ToDo", "reference_type"),
	("Notification Log", "document_type"),
	("Version", "ref_doctype"),
	("Custom DocPerm", "parent"),
	("Custom Field", "dt"),
	("Property Setter", "doc_type"),
	("User Permission", "allow"),
	("User Permission", "applicable_for"),
)


def counts() -> dict:
	"""Rows of each board DocType (values of a single one), rows of other DocTypes that point at the board, and the
	module of each board DocType with the app its Module Def names."""
	rows = {}
	for doctype in DOCTYPES:
		single = frappe.db.get_value("DocType", doctype, "issingle")
		rows[doctype] = (
			frappe.db.count("Singles", {"doctype": doctype}) if single else frappe.db.count(doctype)
		)
	pointing = {
		f"{doctype}.{field}": frappe.db.count(doctype, {field: ["in", DOCTYPES]})
		for doctype, field in POINTING
	}
	modules = {doctype: frappe.db.get_value("DocType", doctype, "module") for doctype in DOCTYPES}
	apps = {module: frappe.db.get_value("Module Def", module, "app_name") for module in set(modules.values())}
	return {"rows": rows, "pointing": pointing, "modules": modules, "apps": apps}


def snapshot(path: str) -> dict:
	found = counts()
	with open(path, "w", encoding="utf-8") as out:
		json.dump(found, out, indent=1, sort_keys=True)
	return found


def problems(before: dict, after: dict, module: str) -> list[str]:
	"""What differs between two snapshots, and every board DocType not under `module` and its app."""
	found = [
		f"{part} {key}: {before[part].get(key)} before, {after[part].get(key)} after"
		for part in ("rows", "pointing")
		for key in sorted(set(before[part]) | set(after[part]))
		if before[part].get(key) != after[part].get(key)
	]
	found += [
		f"{doctype} is in module {m!r}" for doctype, m in sorted(after["modules"].items()) if m != module
	]
	if after["apps"].get(module) != APP_OF_MODULE.get(module):
		found.append(f"Module Def {module!r} names app {after['apps'].get(module)!r}")
	return found


def compare(before: str, after: str, module: str) -> None:
	with open(before, encoding="utf-8") as one, open(after, encoding="utf-8") as two:
		found = problems(json.load(one), json.load(two), module)
	if found:
		frappe.throw("The design board's rows differ:\n" + "\n".join(found))
	print(f"Same counts; every board DocType is in {module}.")


def seed(per_doctype: int = 2) -> None:
	"""Rows in every table of the board, stored as they are (no controller runs), and a File attached to a task.
	Refused unless the site is a disposable test site. `bench execute` commits them."""
	from vet_erp.contract.ops import require_disposable_site

	require_disposable_site()
	for doctype in DOCTYPES:
		if frappe.db.get_value("DocType", doctype, "issingle"):
			continue
		for i in range(per_doctype):
			name = f"rehearsal-{frappe.scrub(doctype)}-{i}"
			if not frappe.db.exists(doctype, name):
				frappe.get_doc({"doctype": doctype, "name": name}).db_insert()
	file = "rehearsal-file-0"
	if not frappe.db.exists("File", file):
		frappe.get_doc(
			{
				"doctype": "File",
				"name": file,
				"file_name": "rehearsal.txt",
				"file_url": "/private/files/rehearsal.txt",
				"is_private": 1,
				"attached_to_doctype": "VET Design Task",
				"attached_to_name": "rehearsal-vet_design_task-0",
			}
		).db_insert()
