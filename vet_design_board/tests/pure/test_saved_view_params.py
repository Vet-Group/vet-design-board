"""A filter of the board's address that a saved view must keep is listed in `vet_contract.SAVED_VIEW_LISTS`; read from
the source alone (no site, no Frappe), by pytest."""

import ast
from pathlib import Path

CONTRACT = Path(__file__).resolve().parents[2] / "vet_contract.py"


def board_params() -> list[str]:
	tree = ast.parse(CONTRACT.read_text(encoding="utf-8"))
	for node in tree.body:
		if isinstance(node, ast.Assign) and any(
			getattr(t, "id", "") == "SAVED_VIEW_LISTS" for t in node.targets
		):
			for entry in ast.literal_eval(node.value):
				if entry["key"] == "design_board":
					return entry["params"]
	raise AssertionError("the design_board saved-view list is gone")


def board_lists() -> dict[str, dict]:
	tree = ast.parse(CONTRACT.read_text(encoding="utf-8"))
	for node in tree.body:
		if isinstance(node, ast.Assign) and any(
			getattr(t, "id", "") == "SAVED_VIEW_LISTS" for t in node.targets
		):
			return {entry["key"]: entry for entry in ast.literal_eval(node.value)}
	raise AssertionError("the saved-view lists are gone")


def test_each_screen_of_the_board_has_a_list_of_its_own_with_the_filters_of_the_board_but_the_work_type():
	lists = board_lists()
	board = lists["design_board"]
	assert "type" in board["params"]
	for scope in ("templates", "video", "order", "internal"):
		screen = lists[f"design_board_{scope}"]
		assert screen["params"] == [name for name in board["params"] if name != "type"], scope
		assert screen["gate"] == board["gate"] and screen["default_roles"] == board["default_roles"], scope


def test_the_gallery_keeps_its_pictures_only_choice_in_a_saved_view():
	assert "cover" in board_params()
