"""vet_erp's migrate check imports the module of each `vet_contract.E2E_SEEDS` path on every site, production too, so
the import itself must call nothing: no top-level statement of that module may run code of vet_erp's test helpers
(`vet_erp.contract.testing`), which refuse a site that runs no tests. Read from the source alone, by pytest."""

import ast
from pathlib import Path

APP = Path(__file__).resolve().parents[2]  # the vet_design_board package


def seed_modules() -> list[Path]:
	tree = ast.parse((APP / "vet_contract.py").read_text(encoding="utf-8"))
	seeds = next(
		node.value
		for node in tree.body
		if isinstance(node, ast.Assign) and any(getattr(t, "id", None) == "E2E_SEEDS" for t in node.targets)
	)
	paths = [ast.literal_eval(element).rpartition(".")[0] for element in seeds.elts]
	return [APP.parent.joinpath(*path.split(".")).with_suffix(".py") for path in paths]


def calls_at_import(path: Path) -> list[int]:
	"""The lines of calls a top-level statement makes when the module is imported (bodies of functions and classes
	run later; a class body and decorators run at import, so they count)."""
	found = []
	for node in ast.parse(path.read_text(encoding="utf-8")).body:
		if isinstance(node, (ast.Import, ast.ImportFrom, ast.FunctionDef, ast.AsyncFunctionDef)):
			parts = getattr(node, "decorator_list", [])
		elif isinstance(node, ast.ClassDef):
			parts = [
				*node.decorator_list,
				*node.bases,
				*(n for n in node.body if not isinstance(n, ast.FunctionDef)),
			]
		else:
			parts = [node]
		found += [call.lineno for part in parts for call in ast.walk(part) if isinstance(call, ast.Call)]
	return found


def test_the_board_lists_its_e2e_seeds():
	assert seed_modules(), "vet_contract.E2E_SEEDS names no seed"


def test_importing_a_seed_module_calls_nothing():
	for path in seed_modules():
		assert calls_at_import(path) == [], f"{path.name} calls code at import, lines {calls_at_import(path)}"
