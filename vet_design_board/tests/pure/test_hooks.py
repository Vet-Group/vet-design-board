"""The board as vet_erp's guards see it: it reacts to a record of vet_erp, ERPNext or Frappe only through the queue
(scripts/child_app_hooks.py, also run by the erp CI on every app of infra/image/apps.json), and BOARD-01 of
scripts/check_guards.py knows every DocType of the board, which vet_erp's own code never names."""

import importlib.util
from pathlib import Path

from vet_design_board.tests.pure.test_boundary import APP

VET_ERP = Path(importlib.util.find_spec("vet_erp").submodule_search_locations[0]).parent


def _script(name: str):
	spec = importlib.util.spec_from_file_location(name, VET_ERP / "scripts" / f"{name}.py")
	module = importlib.util.module_from_spec(spec)
	spec.loader.exec_module(module)
	return module


def test_no_event_of_the_board_runs_inside_the_save_of_another_apps_record():
	assert _script("child_app_hooks").problems(APP.parent) == []


def test_vet_erps_guard_knows_every_doctype_of_the_board():
	# vet_erp is released first, so its guard may name a DocType that is still to come here.
	assert _script("child_app_hooks").own_doctypes(APP) - _script("check_guards").BOARD_DOCTYPES == set()
