"""Checks the space file that `npm run build` wrote against the code that will read it (ADR-14).

Run after the build, with VET_ERP_DIR set to an erp checkout: `python3 -I scripts/check-space-file.py`. The Workspace
server (`vet_erp/vet_workspace/app_spaces.py`) leaves out a space that breaks one of its rules, and the sidebar then has
no Design space; this fails here first. It also checks that the Ctrl+K method and the menu counts named in the file are
whitelisted functions of this app. Standard library only; the server's checks run as they are, with no site.
"""

import ast
import importlib.util
import json
import os
import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPACE = ROOT / "vet_design_board" / "public" / "workspace" / "space.json"
RESOLVER = Path(os.environ["VET_ERP_DIR"]) / "vet_erp" / "vet_workspace" / "app_spaces.py"

# The resolver imports frappe to read the site; its checks of a file need none of it.
sys.modules.setdefault("frappe", types.ModuleType("frappe"))
spec = importlib.util.spec_from_file_location("app_spaces", RESOLVER)
app_spaces = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app_spaces)

# Raises ValueError naming the first thing that is wrong.
space = app_spaces._valid("vet_design_board", json.loads(SPACE.read_text(encoding="utf-8")))


def whitelisted(method: str) -> bool:
	module, _, name = method.rpartition(".")
	source = ROOT / "vet_design_board" / (module.removeprefix("vet_design_board.").replace(".", "/") + ".py")
	return source.is_file() and any(
		isinstance(node, ast.FunctionDef)
		and node.name == name
		and any("whitelist" in ast.unparse(d) for d in node.decorator_list)
		for node in ast.parse(source.read_text(encoding="utf-8")).body
	)


# Read from the file, not from the checked space: an older erp drops the key `count`, which it does not know.
written = json.loads(SPACE.read_text(encoding="utf-8"))
methods = [space["palette"]["method"]]
for screen in written["sub"]:
	if "count" not in screen:
		continue
	count = screen["count"]
	if not isinstance(count, dict) or set(count) != {"method"} or not isinstance(count["method"], str):
		sys.exit(f'{screen["id"]}: count is not {{"method": "dotted.path"}}')
	methods.append(count["method"])
for method in methods:
	if not method.startswith("vet_design_board.") or not whitelisted(method):
		sys.exit(f"{method} is not a whitelisted function of this app")
print(f"{SPACE.relative_to(ROOT)} is a valid space; whitelisted: {', '.join(methods)}")
