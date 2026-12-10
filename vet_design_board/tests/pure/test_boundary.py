"""What this app may use of vet_erp, the one module that writes a design task, and the old method paths; read from the
source alone (no site, no Frappe), by pytest.

vet_erp's guard BOARD-01 keeps vet_erp from naming this app; these keep the other direction one way: the app's code
imports from vet_erp only ENTRY_POINTS, and none of their private names; its tests may also use TEST_HELPERS. A
change in vet_erp to one of these breaks this app, so the erp CI tests the app at its pinned tag.
"""

import ast
import importlib.util
import re
from pathlib import Path

APP = Path(__file__).resolve().parents[2]  # the vet_design_board package
VET_ERP = Path(importlib.util.find_spec("vet_erp").submodule_search_locations[0]).parent
TASK_SERVICE = APP / "design_task.py"
OLD_PATHS_FILE = APP / "old_paths.py"  # names the old paths in vet_erp on purpose

ENTRY_POINTS = frozenset(
	{
		"vet_erp.core.egress",  # the Lark cards go out through the egress gate
		"vet_erp.core.fulfillment_cost",  # csv_text: a cell of a CSV export
		"vet_erp.core.line_state",
		"vet_erp.core.print_preflight",  # MAX_PIXELS of an image the board reads
		"vet_erp.error_log",
		"vet_erp.files",  # stored files of a task: removal queue and the URLs that point at a file
		"vet_erp.install",  # require_disposable_site of the Lark import and the rehearsal seed
		"vet_erp.integrations.http",
		"vet_erp.secrets",
		"vet_erp.storage",
		"vet_erp.vet_connect.shadow",
		"vet_erp.vet_design.binding",  # a design for the SKU a task made
		"vet_erp.vet_design.design_request",  # the requests whose points the board scores
		"vet_erp.vet_design.thumb_store",
		"vet_erp.vet_fulfillment.blocker",  # notify: a web push
		"vet_erp.vet_governance.feature_access",
		"vet_erp.vet_governance.partner_access",
		"vet_erp.vet_governance.permissions",
		"vet_erp.vet_governance.sensitive",
		"vet_erp.vet_governance.store_bound",
		"vet_erp.vet_governance.store_bound_register",  # wire: the permission hooks of the board's DocTypes
		"vet_erp.vet_stock.make_requests",  # one_at_a_time
		"vet_erp.vet_workspace.notifications",
		"vet_erp.vet_workspace.screens.base",
	}
)
# What the board's tests take from vet_erp besides the entry points: its test helpers and the modules they check.
TEST_HELPERS = frozenset(
	{
		"vet_erp.api.files",
		"vet_erp.tests.test_files_r2",
		"vet_erp.vet_design.custom_design",
		"vet_erp.vet_design.doctype.vet_design_request.vet_design_request",
		"vet_erp.vet_design.tests.design_testing",
		"vet_erp.vet_design.tests.test_custom_design",
		"vet_erp.vet_design.tests.test_design_request",
		"vet_erp.vet_design.tests.test_upload",
		"vet_erp.vet_fulfillment.tests.blocker_testing",
		"vet_erp.vet_governance.tests.store_bound_testing",
		"vet_erp.vet_governance.tests.store_limited_matrix",
		"vet_erp.vet_governance.tests.test_store_limited_staff",
		"vet_erp.vet_fulfillment.transition",
		"vet_erp.vet_workspace.saved_views",  # the saved views the board registers through its hook
		"vet_erp.vet_governance.my_work",
		"vet_erp.vet_governance.sso",
		"vet_erp.vet_governance.store_bound_frappe",
		"vet_erp.vet_governance.tests.governance_testing",
		"vet_erp.vet_governance.tests.test_store_limit_races",
		"vet_erp.vet_supplier.tests.helpers",
	}
)
DOTTED_PATH = re.compile(r"^vet_erp(\.\w+)+\.?$")
DESIGN_TASK = "VET Design Task"
DESIGN_TASK_SQL = re.compile(r"\bupdate\s+`tabVET Design Task`", re.IGNORECASE)


def sources(tests: bool):
	for path in sorted(APP.rglob("*.py")):
		if ("tests" in path.relative_to(APP).parts) == tests:
			yield path, ast.parse(path.read_text(encoding="utf-8"))


def is_module(dotted: str) -> bool:
	path = VET_ERP / dotted.replace(".", "/")
	return path.with_suffix(".py").exists() or path.is_dir()


def module_of(dotted: str) -> str | None:
	"""The longest vet_erp module that a dotted path such as `vet_erp.core.egress.request` names."""
	parts = dotted.rstrip(".").split(".")
	return next(
		(".".join(parts[:i]) for i in range(len(parts), 0, -1) if is_module(".".join(parts[:i]))), None
	)


def imports(tree):
	"""(line, module, imported name or None, alias) of each vet_erp import."""
	for node in ast.walk(tree):
		if isinstance(node, ast.Import):
			yield from ((node.lineno, a.name, None, a.asname or a.name) for a in node.names)
		elif isinstance(node, ast.ImportFrom) and not node.level and node.module:
			yield from ((node.lineno, node.module, a.name, a.asname or a.name) for a in node.names)


def problems(tree, allowed: frozenset[str], code: bool):
	"""Imports outside `allowed`; in the app's code also private names of them and dotted paths in strings."""
	modules = {}  # alias -> entry point module, for `module._private`
	for line, module, imported, alias in imports(tree):
		if not module.startswith("vet_erp"):
			continue
		full = f"{module}.{imported}" if imported else module
		target = full if not imported or is_module(full) else module
		if target not in allowed:
			yield line, f"{target} is no entry point of the board"
		elif code and imported and target == module and imported.startswith("_"):
			yield line, f"private name {target}.{imported}"
		elif target == full:
			modules[alias] = target
	for node in ast.walk(tree):
		if isinstance(node, ast.Attribute) and (owner := ast.unparse(node.value)) in modules:
			if code and node.attr.startswith("_") and not node.attr.startswith("__"):
				yield node.lineno, f"private name {modules[owner]}.{node.attr}"
		elif (
			code
			and isinstance(node, ast.Constant)
			and isinstance(node.value, str)
			and DOTTED_PATH.match(node.value)
		):
			target = module_of(node.value)
			if target and target not in allowed:
				yield node.lineno, f"{target} is no entry point of the board"


def test_its_code_uses_only_the_entry_points_of_vet_erp_and_none_of_their_private_names():
	found = [
		f"{path.relative_to(APP)}:{line}: {message}"
		for path, tree in sources(tests=False)
		if path != OLD_PATHS_FILE
		for line, message in problems(tree, ENTRY_POINTS, code=True)
	]
	assert not found, "\n".join(found)


def test_its_tests_use_only_the_entry_points_and_the_listed_helpers_of_vet_erp():
	found = [
		f"{path.relative_to(APP)}:{line}: {message}"
		for path, tree in sources(tests=True)
		for line, message in problems(tree, ENTRY_POINTS | TEST_HELPERS, code=False)
	]
	assert not found, "\n".join(found)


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
	"vet_design_board.screens.design_board.palette",
	"vet_design_board.screens.design_board.suggest",
}


def test_every_whitelisted_method_keeps_its_old_path_for_one_release():
	from vet_design_board.old_paths import OLD_PATHS

	assert set(OLD_PATHS.values()) == whitelisted() - ADDED_AFTER_MOVE
	for old, new in OLD_PATHS.items():
		before = "vet_erp.vet_workspace.screens." if ".screens." in new else "vet_erp.vet_design."
		after = "vet_design_board.screens." if ".screens." in new else "vet_design_board."
		assert old == before + new.removeprefix(after), old


def test_the_import_check_finds_a_module_outside_the_list_and_a_private_name():
	source = (
		"from vet_erp.vet_governance.permissions import store_scope, _cached\n"
		"from vet_erp.vet_governance import sso\n"
		"import vet_erp.vet_governance.permissions as permissions\n"
		"permissions._memo\n"
		'frappe.enqueue("vet_erp.vet_governance.sso.sync")\n'
	)
	found = [line for line, _ in problems(ast.parse(source), ENTRY_POINTS, code=True)]
	assert sorted(found) == [1, 2, 4, 5]
