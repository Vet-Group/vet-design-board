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

# Read by vet_erp: the methods a design partner may call (`partner_access.allowed_methods`) and the seed of the board
# for the persona E2E suite (`vet_workspace.tests.e2e_fixture`).
vet_partner_methods = ["vet_design_board.design_board_setup.PARTNER_METHODS"]
vet_e2e_seeds = ["vet_design_board.tests.design_board_testing.seed_e2e"]

# The paths of the board's methods while it lived in vet_erp, for one release (`old_paths.py`).
override_whitelisted_methods = dict(_OLD_PATHS)
