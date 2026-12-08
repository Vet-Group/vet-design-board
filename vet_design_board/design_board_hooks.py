"""What the design board registers with vet_erp, through hooks that vet_erp reads with `frappe.get_hooks`.

vet_erp keeps each mechanism and names none of the board's DocTypes: without the board every list below is empty there,
and what touches a right refuses (a partner opens no File of a record it does not upload, a Customer Support person
limited on the board sees no board store). The app's `hooks.py` calls `add_hooks`. Pure data (no `import frappe`):
`hooks.py` reads it when the app loads.
"""

from urllib.parse import quote

from vet_erp.vet_governance import store_bound_register

STORE, SKU, COUNTER = "VET Design Store", "VET Design SKU", "VET Design Counter"
TASK, ROUND, EVENT = "VET Design Task", "VET Design Task Round", "VET Design Task Event"
PIN, COMMENT = "VET Design Pin", "VET Design Task Comment"

# The board's DocTypes in the store register (`store_bound`, shaped like `store_bound_register.LINKED`). A board store
# without a channel store, and its SKUs, are seen only by people with every store.
STORE_BOUND = {
	STORE: ("channel_store", store_bound_register.STORE, False),
	SKU: ("design_store", STORE, False),
	COUNTER: ("design_store", STORE, False),
	TASK: ("design_store", STORE, False),
	ROUND: ("parent", TASK, False),
	EVENT: ("parent", TASK, False),
	PIN: ("task", TASK, False),
	COMMENT: ("task", TASK, False),
}
# Records whose store scope also limits Customer Support and HR (`permissions.design_scope`).
DESIGN_SCOPE = frozenset({STORE, SKU, COUNTER, TASK, ROUND, EVENT, COMMENT})
# The DocType of the design stores: the `store-*` groups of Customer Support and HR grant its stores (`sso`), and its
# `partner` and `channel_store` fields mark the stores of a design partner (`permissions.design_scope`).
DESIGN_STORE = STORE
# A design partner opens a File attached to a record of these that they read (`api.files`).
PARTNER_FILE_DOCTYPES = frozenset({TASK})
# A File attached to a record of these is deleted by no one but an admin (`kept_files`): a round's results, its pins
# and the cover of a task hold the File by its URL, and so does the picture of a category.
KEPT_FILE_DOCTYPES = frozenset({TASK, "VET Design Category"})
# A ToDo on a record of these is work of this kind in My Work (`my_work`).
MY_WORK_KINDS = {TASK: "design_task"}
# Notices in the bell (`notifications`): the feature that hears of them, and the route of the record in the SPA.
NOTICES = {TASK: ("design.board.read", "vet_design_board.design_board_hooks.task_link")}

_HERE = "vet_design_board.design_board_hooks"
HOOKS = {
	# The methods a design partner may call (`partner_access.allowed_methods`).
	"vet_partner_methods": "vet_design_board.design_board_setup.PARTNER_METHODS",
	# The board's rows in the persona E2E suite (`vet_workspace.tests.e2e_fixture`).
	"vet_e2e_seeds": "vet_design_board.tests.design_board_testing.seed_e2e",
	"vet_store_bound_linked": f"{_HERE}.STORE_BOUND",
	"vet_design_scope_doctypes": f"{_HERE}.DESIGN_SCOPE",
	"vet_design_store_doctype": f"{_HERE}.DESIGN_STORE",
	"vet_partner_file_doctypes": f"{_HERE}.PARTNER_FILE_DOCTYPES",
	"vet_kept_file_doctypes": f"{_HERE}.KEPT_FILE_DOCTYPES",
	"vet_my_work_kinds": f"{_HERE}.MY_WORK_KINDS",
	"vet_notice_subjects": f"{_HERE}.NOTICES",
	# The SKUs the board made personalized, which turn an item Customize (`custom_design`).
	"vet_personalized_skus": "vet_design_board.design_sku.personalized",
}


def task_link(name: str) -> str:
	"""Where the SPA opens a design task: its sheet over the design board."""
	return f"/design/board?task={quote(name, safe='')}"


def add_hooks(hooks: dict) -> None:
	"""The board's entries in the hooks above, and the permission hooks of its DocTypes of the store register, in the
	globals of `hooks.py`. Added to what is there, never replacing it."""
	for hook, path in HOOKS.items():
		hooks.setdefault(hook, []).append(path)
	store_bound_register.wire(hooks, STORE_BOUND)
