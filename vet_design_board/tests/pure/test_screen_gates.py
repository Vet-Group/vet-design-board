"""Every endpoint of the board's screens checks a gate of its own before it reads anything; read from the source alone
(no site, no Frappe), by pytest. These endpoints were listed with their gates in vet_erp's screen test before the move."""

import ast
from pathlib import Path

SCREENS = Path(__file__).resolve().parents[2] / "screens"
OWN_GATE_ENDPOINTS = {
	# The design board: the people the feature matrix lets read it (`design.board.read`), then the store scope of every
	# query; its moves are `vet_design_board.design_task`, each with its own gate.
	*(
		("design_board.py", name)
		for name in (
			"options",
			"board",
			"changed",
			"column",
			"rows",
			"grid",
			"filter_totals",
			"palette",
			"suggest",
			"task",
			"mockup",
			"brief_picture",
		)
	),
	# The duplicate brief warning: the people who may create a task (`design.task.create`), then the store scope.
	("design_board.py", "duplicates"),
	# A designer's queue: the people who work design tasks (`design.task.work`), then the store scope of every count.
	("design_queue.py", "claimable_count"),
	("design_queue.py", "menu_count"),
	("design_queue.py", "summary"),
	# The design points screen: `design.points.read` reads every designer and exports, a designer
	# (`design.task.work`) reads their own row (`_require_reader`); the month writes are `vet_design_board.design_points`.
	*(("design_points.py", name) for name in ("month", "designer_month", "export_month")),
	# The design catalog: the board's readers and the product owners read it (`_require_reader`, never a partner); the
	# categories and their points and the channel store of a design store need `design.catalog.manage`, the product codes
	# `design.product.manage`, then the DocPerm of the DocType.
	*(
		("design_catalog.py", name)
		for name in (
			"options",
			"categories",
			"points_impact",
			"save_category",
			"save_product",
			"set_product_code",
			"stores",
			"set_store_channel",
		)
	),
	# The design overview: the board's readers, then the store scope of every count; the performance of the designers is
	# for `design.points.read` (`access.require`), as it judges people.
	("design_overview.py", "overview"),
	("design_overview.py", "designer_stats"),
	("design_overview.py", "lead_stats"),
}
OWN_GATE_MARKERS = ("require_reader(", "access.require(", "_require_reader(")
# The gate of an order task for a Fulfillment person who reads its line, beside the board's own read: for the sheet of that
# task and its mockup only. The picture of a brief asks for the board's own read of its task, and nothing else.
FULFILLMENT_GATE = {
	("design_board.py", "task"): "_reader(doc)",
	("design_board.py", "mockup"): "_may_see_mockup(doc)",
	("design_board.py", "brief_picture"): "brief_image.copy_of(doc) if _reads(doc) else None",
}


def whitelisted_endpoints():
	for path in sorted(SCREENS.glob("*.py")):
		for node in ast.parse(path.read_text(encoding="utf-8")).body:
			if isinstance(node, ast.FunctionDef) and any(
				"whitelist" in ast.unparse(d) for d in node.decorator_list
			):
				yield path.name, node


ENDPOINTS = list(whitelisted_endpoints())


def test_every_endpoint_of_the_screens_is_listed_with_its_gate():
	assert {(file, node.name) for file, node in ENDPOINTS} == OWN_GATE_ENDPOINTS


def test_an_endpoint_listed_as_exempt_exists_and_has_a_gate_of_its_own():
	by_key = {(file, node.name): node for file, node in ENDPOINTS}
	assert OWN_GATE_ENDPOINTS <= set(by_key), OWN_GATE_ENDPOINTS - set(by_key)
	for key in OWN_GATE_ENDPOINTS:
		source = ast.unparse(by_key[key])
		assert "require_fulfillment" not in source, key
		markers = (FULFILLMENT_GATE[key],) if key in FULFILLMENT_GATE else OWN_GATE_MARKERS
		assert any(marker in source for marker in markers), key


def test_the_two_gates_of_an_order_task_ask_the_board_and_fulfillment():
	tree = ast.parse((SCREENS / "design_board.py").read_text(encoding="utf-8"))
	source = {node.name: ast.unparse(node) for node in tree.body if isinstance(node, ast.FunctionDef)}
	assert "access.allows(READ)" in source["_reads"] and "has_permission(TASK, 'read'" in source["_reads"]
	assert "_reads(doc)" in source["_reader"] and "design_order.holds(" in source["_reader"]
	seen = source["_may_see_mockup"]
	assert all(
		part in seen for part in ("_reads(doc)", "access.allows(FULFILLMENT)", "order_numbers_of_tasks(")
	)
