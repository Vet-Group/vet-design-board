"""The board reacts to a record of vet_erp, ERPNext or Frappe only through the queue: vet_erp's guard of child apps
(scripts/child_app_hooks.py, also run by the erp CI on every app of infra/image/apps.json) reads this app's hooks."""

import importlib.util

from vet_design_board.tests.pure.test_boundary import APP, VET_ERP


def test_no_event_of_the_board_runs_inside_the_save_of_another_apps_record():
	spec = importlib.util.spec_from_file_location(
		"child_app_hooks", VET_ERP / "scripts" / "child_app_hooks.py"
	)
	guard = importlib.util.module_from_spec(spec)
	spec.loader.exec_module(guard)
	assert guard.problems(APP.parent) == []
