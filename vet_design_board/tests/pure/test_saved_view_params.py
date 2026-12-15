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


def test_the_gallery_keeps_its_pictures_only_choice_in_a_saved_view():
	assert "cover" in board_params()
