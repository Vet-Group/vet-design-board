from vet_design_board.old_paths import OLD_PATHS as _OLD_PATHS

app_name = "vet_design_board"
app_title = "VET Design Board"
app_publisher = "VET Group"
app_description = "Design board of VET Group, a Frappe app on top of ERPNext and vet_erp"
app_email = ""
app_license = "gpl-3.0"

# Frappe installs these first. `bench init --apps_path` does not fetch them, so the erp image lists every app.
required_apps = ["erpnext", "vet_erp"]

# Lark cards at 09:00 (site time): the digest of each live store; 09:00 and 14:00 Mon-Sat the reminder of due work
# (it refuses Saturday 14:00 itself); every 15 minutes the bell of the Creative Leads for order tasks nobody claimed
# (it keeps to its own hours); every hour the has-sales mark of the tasks whose SKU has an order. Frappe adds these to
# the cron table of the other apps.
scheduler_events = {
	"cron": {
		"0 * * * *": ["vet_design_board.design_sales.mark_sold_tasks"],
		"0 9 * * *": ["vet_design_board.design_lark.send_digests"],
		"0 9,14 * * 1-6": ["vet_design_board.design_reminder.run"],
		"*/15 * * * *": ["vet_design_board.design_reminder.unclaimed_orders"],
	}
}

# The board's fields on vet_erp's VET Design Request, as Custom Fields once vet_erp drops them (`request_fields`):
# after a migrate, and after `install-app`, which runs no migrate hook.
after_install = ["vet_design_board.request_fields.ensure"]
after_migrate = ["vet_design_board.request_fields.ensure"]

# The paths of the board's methods while it lived in vet_erp, for one release (`old_paths.py`).
override_whitelisted_methods = dict(_OLD_PATHS)

# Read by vet_erp's store rule (`design_board_hooks`): the board's DocTypes whose store scope also limits Customer
# Support and HR, and the DocType of its design stores. What else the board registers with vet_erp is in
# `vet_contract.py`.
vet_design_scope_doctypes = ["vet_design_board.design_board_hooks.DESIGN_SCOPE"]
vet_design_store_doctype = ["vet_design_board.design_board_hooks.DESIGN_STORE"]

# The store rule of vet_erp on the board's DocTypes of the store register (`STORE_BOUND` of `vet_contract.py`):
# `registration.QUERY_CONDITIONS` and `registration.HAS_PERMISSION` of the contract, written as strings because this
# file imports nothing of vet_erp.
permission_query_conditions = {
	"VET Design Store": "vet_erp.vet_governance.store_bound.query_conditions",
	"VET Design SKU": "vet_erp.vet_governance.store_bound.query_conditions",
	"VET Design Counter": "vet_erp.vet_governance.store_bound.query_conditions",
	"VET Design Task": "vet_erp.vet_governance.store_bound.query_conditions",
	"VET Design Task Round": "vet_erp.vet_governance.store_bound.query_conditions",
	"VET Design Task Event": "vet_erp.vet_governance.store_bound.query_conditions",
	"VET Design Pin": "vet_erp.vet_governance.store_bound.query_conditions",
	"VET Design Task Comment": "vet_erp.vet_governance.store_bound.query_conditions",
	"VET Design Brief Picture": "vet_erp.vet_governance.store_bound.query_conditions",
}
has_permission = {
	"VET Design Store": "vet_erp.vet_governance.store_bound.has_permission",
	"VET Design SKU": "vet_erp.vet_governance.store_bound.has_permission",
	"VET Design Counter": "vet_erp.vet_governance.store_bound.has_permission",
	"VET Design Task": "vet_erp.vet_governance.store_bound.has_permission",
	"VET Design Task Round": "vet_erp.vet_governance.store_bound.has_permission",
	"VET Design Task Event": "vet_erp.vet_governance.store_bound.has_permission",
	"VET Design Pin": "vet_erp.vet_governance.store_bound.has_permission",
	"VET Design Task Comment": "vet_erp.vet_governance.store_bound.has_permission",
	"VET Design Brief Picture": "vet_erp.vet_governance.store_bound.has_permission",
}
