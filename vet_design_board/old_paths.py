"""The method paths the design board had in vet_erp, kept for one release after its move to this app.

An open page of the old SPA, a saved export link or a partner's client still reaches the method: `hooks.py` hands
these to Frappe as `override_whitelisted_methods`, and `design_board_setup.PARTNER_METHODS` lets a partner call the
old path of a method of theirs. Drop this file the release after."""

# Old module: (new module, its whitelisted methods).
_MOVED = {
	"vet_erp.vet_design.design_board_setup": ("vet_design_board.design_board_setup", "readiness"),
	"vet_erp.vet_design.design_comment": ("vet_design_board.design_comment", "add_comment"),
	"vet_erp.vet_design.design_pins": ("vet_design_board.design_pins", "add_pin remove_pin"),
	"vet_erp.vet_design.design_points": (
		"vet_design_board.design_points",
		"set_inputs close_month reopen_month change_category lock_points",
	),
	"vet_erp.vet_design.design_sku": ("vet_design_board.design_sku", "lookup"),
	"vet_erp.vet_design.design_task": (
		"vet_design_board.design_task",
		"create update set_priority assign claim submit approve return_ pause resume void void_sku revise annotate",
	),
	"vet_erp.vet_design.design_withdraw": ("vet_design_board.design_withdraw", "withdraw"),
	"vet_erp.vet_design.request_points": (
		"vet_design_board.request_points",
		"extra set_category set_customer_confirmation",
	),
	"vet_erp.vet_workspace.screens.design_board": (
		"vet_design_board.screens.design_board",
		"options board column rows task duplicates",
	),
	"vet_erp.vet_workspace.screens.design_catalog": (
		"vet_design_board.screens.design_catalog",
		"options categories points_impact save_category save_product",
	),
	"vet_erp.vet_workspace.screens.design_overview": (
		"vet_design_board.screens.design_overview",
		"overview designer_stats",
	),
	"vet_erp.vet_workspace.screens.design_points": (
		"vet_design_board.screens.design_points",
		"month designer_month export_month",
	),
}
OLD_PATHS = {
	f"{old}.{name}": f"{new}.{name}" for old, (new, names) in _MOVED.items() for name in names.split()
}
