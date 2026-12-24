"""The one module that writes a design task, and the old method paths; read from the source alone (no site, no
Frappe), by pytest. What this app may use of vet_erp is checked by vet_erp's `scripts/child_app_contract.py`, which
the CI runs before these tests."""

import ast
import re
from pathlib import Path

APP = Path(__file__).resolve().parents[2]  # the vet_design_board package
TASK_SERVICE = APP / "design_task.py"

DESIGN_TASK = "VET Design Task"
DESIGN_TASK_SQL = re.compile(r"\bupdate\s+`tabVET Design Task`", re.IGNORECASE)


def sources(tests: bool):
	for path in sorted(APP.rglob("*.py")):
		if ("tests" in path.relative_to(APP).parts) == tests:
			yield path, ast.parse(path.read_text(encoding="utf-8"))


def is_task(node, names: set[str]) -> bool:
	return any(
		(isinstance(c, ast.Constant) and c.value == DESIGN_TASK)
		or (isinstance(c, ast.Name) and c.id in names)
		for c in ast.walk(node)
	)


def task_writes(tree) -> list[int]:
	"""An UPDATE of the task table, a `set_value` or `qb.update` of the DocType, or a `save`/`db_set` of a document
	read from it; a call over several lines included. A save through a variable is beyond a static check: the
	DocType's write flag stays the guard at run time."""
	names = {"TASK"}
	for node in ast.walk(tree):
		if (
			isinstance(node, ast.Assign)
			and isinstance(node.value, ast.Constant)
			and node.value.value == DESIGN_TASK
		):
			names.update(t.id for t in node.targets if isinstance(t, ast.Name))
	lines = set()
	for node in ast.walk(tree):
		if (
			isinstance(node, ast.Constant)
			and isinstance(node.value, str)
			and DESIGN_TASK_SQL.search(node.value)
		):
			lines.add(node.lineno)
		if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
			continue
		func, first = node.func, node.args[0] if node.args else None
		if (
			func.attr == "set_value" or (func.attr == "update" and getattr(func.value, "attr", "") == "qb")
		) and (first is not None and is_task(first, names)):
			lines.add(node.lineno)
		elif func.attr in ("save", "db_set") and is_task(func.value, names):
			lines.add(node.lineno)
	return sorted(lines)


def test_only_the_task_service_writes_a_design_task():
	found = [
		f"{path.relative_to(APP)}:{line}"
		for path, tree in sources(tests=False)
		if path != TASK_SERVICE
		for line in task_writes(tree)
	]
	assert not found, "a design task is written only by design_task.py:\n" + "\n".join(found)


def test_the_task_check_finds_each_kind_of_write():
	source = (
		'frappe.db.sql("update `tabVET Design Task` set status = 1")\n'
		'frappe.db.set_value("VET Design Task", name, "status", 1)\n'
		"frappe.get_doc(TASK, name).save()\n"
		'frappe.db.sql("update `tabVET Design Task Round` set x = 1")\n'
	)
	assert task_writes(ast.parse(source)) == [1, 2, 3]


def whitelisted() -> set[str]:
	found = set()
	for path, tree in sources(tests=False):
		if "doctype" in path.relative_to(APP).parts:
			continue
		module = ".".join(path.relative_to(APP.parent).with_suffix("").parts)
		found.update(
			f"{module}.{node.name}"
			for node in tree.body
			if isinstance(node, ast.FunctionDef)
			and any("whitelist" in ast.unparse(d) for d in node.decorator_list)
		)
	return found


# Whitelisted methods added after the move: they never had a path in vet_erp.
ADDED_AFTER_MOVE = {
	"vet_design_board.screens.design_catalog.set_product_code",
	"vet_design_board.screens.design_catalog.stores",
	"vet_design_board.screens.design_catalog.set_store_channel",
	"vet_design_board.screens.design_board.palette",
	"vet_design_board.screens.design_board.suggest",
	"vet_design_board.design_task.unclaim",
	"vet_design_board.design_task.cancel_fix",
	"vet_design_board.design_task.withdraw_approval",
	"vet_design_board.design_task.edit_submission",
	"vet_design_board.design_task.recall_submission",
	"vet_design_board.screens.design_board.changed",
	"vet_design_board.screens.design_board.brief_picture",
	"vet_design_board.screens.design_board.mockup",
	"vet_design_board.screens.design_board.grid",
	"vet_design_board.screens.design_board.filter_totals",
	"vet_design_board.screens.design_overview.lead_stats",
	"vet_design_board.screens.design_queue.claimable_count",
	"vet_design_board.screens.design_queue.menu_count",
	"vet_design_board.screens.design_queue.summary",
}


def test_every_whitelisted_method_keeps_its_old_path_for_one_release():
	from vet_design_board.old_paths import OLD_PATHS

	assert set(OLD_PATHS.values()) == whitelisted() - ADDED_AFTER_MOVE
	for old, new in OLD_PATHS.items():
		tail = new.removeprefix("vet_design_board.")
		area = "vet_workspace" if tail.startswith("screens.") else "vet_design"
		assert old == ".".join(["vet_erp", area, tail]), old
