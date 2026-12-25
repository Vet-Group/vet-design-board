"""What keeps the order tasks narrow, read from the source alone (no site, no Frappe), by pytest: the functions
vet_erp calls are registered, not whitelisted, and `of_designs` only reads; the file of a designer is put in use by one
call, made before the task is done; no other module of the app makes that call."""

import ast
from pathlib import Path

APP = Path(__file__).resolve().parents[2]  # the vet_design_board package
REGISTERED = {
	"ORDER_DESIGN_OPEN": "open_for_line",
	"ORDER_DESIGN_TASKS": "of_designs",
	"ORDER_DESIGN_FIX": "request_fix",
	"ORDER_DESIGN_LINE_TASKS": "of_lines",
}
WRITES = ("write(", "set_value", ".insert(", ".save(", "db_set", "delete", "_attach(")


def source() -> ast.Module:
	return ast.parse((APP / "design_order.py").read_text(encoding="utf-8"))


def function(name: str) -> ast.FunctionDef:
	return next(n for n in source().body if isinstance(n, ast.FunctionDef) and n.name == name)


def test_the_contract_registers_the_functions_of_the_module():
	tree = ast.parse((APP / "vet_contract.py").read_text(encoding="utf-8"))
	found = {
		t.id: ast.literal_eval(node.value)
		for node in tree.body
		if isinstance(node, ast.Assign)
		for t in node.targets
		if isinstance(t, ast.Name) and t.id in REGISTERED
	}
	assert found == {key: (f"vet_design_board.design_order.{name}",) for key, name in REGISTERED.items()}
	for name in REGISTERED.values():
		function(name)


def test_no_function_of_the_module_is_whitelisted():
	"""vet_erp checked the feature and the line before it calls; a whitelisted copy would be a way around that."""
	for node in source().body:
		if isinstance(node, ast.FunctionDef):
			assert not any("whitelist" in ast.unparse(d) for d in node.decorator_list), node.name


def test_the_task_reader_only_reads():
	text = ast.unparse(function("of_designs"))
	assert not [word for word in WRITES if word in text]
	assert "select " in text and "insert" not in text and "update `" not in text


def test_the_task_reader_locks_the_rows_it_reads():
	"""vet_erp calls it under the lock of the design row: a plain read would miss a task committed after its snapshot."""
	reader = function("of_designs")
	assert " for update" in ast.unparse(reader)
	# Unless the caller says otherwise.
	assert [
		(a.arg, ast.literal_eval(d)) for a, d in zip(reader.args.args[1:], reader.args.defaults, strict=True)
	] == [("lock", True)]


def test_the_reader_by_order_item_is_one_plain_read():
	"""A list and a search call it: they write nothing and wait for nobody (`test_design_order_numbers` holds a row)."""
	text = ast.unparse(function("of_lines"))
	assert not [word for word in WRITES if word in text]
	assert " for update" not in text and text.count("frappe.db.sql(") == 1


def test_the_file_is_taken_in_before_the_task_is_done_and_by_this_module_alone():
	text = ast.unparse(function("submit_order"))
	assert 0 < text.index("take_in_board_file(") < text.index("design_task.write(")
	assert "rollback(save_point" in text
	callers = [
		path.name
		for path in sorted(APP.rglob("*.py"))
		if "tests" not in path.relative_to(APP).parts
		and "take_in_board_file" in path.read_text(encoding="utf-8")
	]
	assert callers == ["design_order.py"]


def test_the_functions_vet_erp_writes_through_check_the_fulfillment_feature_themselves():
	for name in ("open_for_line", "request_fix"):
		assert "access.require(FULFILLMENT)" in ast.unparse(function(name)), name


def test_the_same_bytes_do_not_close_a_fix_round():
	text = ast.unparse(function("submit_order"))
	assert "fix and state == 'duplicate'" in text and "SAME_FILE" in text


def test_the_bell_of_the_order_item_is_registered_with_a_route_of_the_module():
	tree = ast.parse((APP / "vet_contract.py").read_text(encoding="utf-8"))
	subjects = next(
		node.value
		for node in tree.body
		if isinstance(node, ast.Assign)
		and any(getattr(t, "id", None) == "NOTICE_SUBJECTS" for t in node.targets)
	)
	routes = {
		ast.unparse(k).strip("'\""): ast.literal_eval(v)[1]
		for k, v in zip(subjects.keys, subjects.values, strict=True)
		if isinstance(k, ast.Constant)
	}
	assert routes == {"VET Order Line": "vet_design_board.design_order.line_route"}
	function("line_route")
