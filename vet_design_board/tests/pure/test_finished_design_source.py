"""What keeps the result of a finished design narrow, read from the source alone (no site, no Frappe), by pytest: the
module is no command, writes nothing, and names no column of the task that says more than its result."""

import ast
from pathlib import Path

SOURCE = (Path(__file__).resolve().parents[2] / "design_finished.py").read_text(encoding="utf-8")


def code() -> str:
	"""The module without its docstrings."""
	tree = ast.parse(SOURCE)
	for node in ast.walk(tree):
		if isinstance(node, ast.Module | ast.FunctionDef) and ast.get_docstring(node):
			node.body = node.body[1:]
	return ast.unparse(tree)


def test_it_is_no_command_and_writes_nothing():
	for word in (
		"whitelist",
		"set_value",
		".insert(",
		".save(",
		"db_set",
		"delete",
		"update `",
		"for update",
	):
		assert word not in code(), word


def test_no_brief_person_points_or_customer_is_read():
	for word in (
		"request_text",
		"reference_links",
		"note",
		"designer",
		"requested_by",
		"points",
		"legacy_order_code",
		"legacy_url",
		"comment",
	):
		assert word not in code().lower(), word


def test_the_contract_registers_the_read_for_the_version_that_knows_it():
	tree = ast.parse((Path(__file__).resolve().parents[2] / "vet_contract.py").read_text(encoding="utf-8"))
	found = {
		node.targets[0].id: ast.literal_eval(node.value)
		for node in tree.body
		if isinstance(node, ast.Assign)
		and isinstance(node.targets[0], ast.Name)
		and node.targets[0].id in ("CONTRACT", "ORDER_DESIGN_FINISHED")
	}
	assert found["ORDER_DESIGN_FINISHED"] == ("vet_design_board.design_finished.of_items",)
	assert tuple(map(int, found["CONTRACT"].split("."))) >= (1, 42)
