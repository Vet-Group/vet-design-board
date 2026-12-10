from vet_design_board.design_board_hooks import add_hooks as _add_hooks
from vet_design_board.old_paths import OLD_PATHS as _OLD_PATHS

app_name = "vet_design_board"
app_title = "VET Design Board"
app_publisher = "VET Group"
app_description = "Design board of VET Group, a Frappe app on top of ERPNext and vet_erp"
app_email = ""
app_license = "proprietary"

# Frappe installs these first. `bench init --apps_path` does not fetch them, so the erp image lists every app.
required_apps = ["erpnext", "vet_erp"]

# Lark cards at 09:00 (site time): the digest of each live store; 09:00 and 14:00 Mon-Sat the reminder of due work
# (it refuses Saturday 14:00 itself). Frappe adds these to the cron table of the other apps.
scheduler_events = {
	"cron": {
		"0 9 * * *": ["vet_design_board.design_lark.send_digests"],
		"0 9,14 * * 1-6": ["vet_design_board.design_reminder.run"],
	}
}

# Read by vet_erp (`design_board_hooks`): the methods a design partner may call, the board's E2E seed, its DocTypes in
# the store register with their permission hooks, and the rest vet_erp reads of the board without naming it.
_add_hooks(globals())

# The paths of the board's methods while it lived in vet_erp, for one release (`old_paths.py`).
override_whitelisted_methods = dict(_OLD_PATHS)

# The saved filter views of the board (`vet_erp.vet_workspace.saved_views`): the parameters of its address that a view
# keeps. Left out: the searches `q` and `theme`, the page and the task open in the sheet.
vet_saved_view_lists = [
	{
		"key": "design_board",
		"params": [
			"view",
			"store",
			"designer",
			"unassigned",
			"type",
			"due",
			"priority",
			"mine",
			"legacy",
			"done",
			"status",
			"sort",
			"theme",
			"from",
			"to",
			"category",
			"product",
			"by",
			"cond",
		],
		"gate": "vet_design_board.screens.design_board.require_read",
		# The Creative Lead runs the board, so may set its company default besides the Operations Lead.
		"default_roles": ["VET Creative Lead"],
	}
]
