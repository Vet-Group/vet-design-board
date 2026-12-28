"""What the design board registers with vet_erp (`vet_erp.contract.registration`). Plain data: it imports nothing but
that module and constants of this app, and loads without Frappe. vet_erp reads it while the site serves; it is outside
the migrate fingerprint, so a release that changes only this file deploys without a migrate."""

from vet_erp.contract.registration import STORE as CHANNEL_STORE

from vet_design_board.design_board_hooks import (
	CATEGORY,
	COMMENT,
	COUNTER,
	EVENT,
	PIN,
	ROUND,
	SKU,
	STORE,
	TASK,
)
from vet_design_board.old_paths import OLD_PATHS

# The lowest version of the vet_erp contract this app needs.
CONTRACT = "1.42"

_BOARD = "vet_design_board.screens.design_board."
_TASK = "vet_design_board.design_task."
# What a design partner may call of the board (`partner_access.allowed_methods`); every one checks the feature matrix
# and the partner's stores itself.
_PARTNER = frozenset(
	{
		*(
			_BOARD + name
			for name in (
				"options",
				"board",
				"column",
				"rows",
				"grid",
				"palette",
				"suggest",
				"task",
				"duplicates",
			)
		),
		# The counts of the board by designer and store, under the same gate and store scope.
		"vet_design_board.screens.design_overview.overview",
		# The SKUs of the partner's stores that a new task may reuse (a list under the store scope).
		"vet_design_board.design_sku.lookup",
		# Reference images of a brief are uploaded unattached, then attached by `design_task.create`.
		*(
			_TASK + name
			for name in (
				"create",
				"update",
				"assign",
				"approve",
				"return_",
				"pause",
				"resume",
				"void",
				"withdraw_approval",
				"revise",
				"annotate",
				# The priority of a task the partner asked for, as for the people of VET who ask.
				"set_priority",
			)
		),
		# Taking back a brief the partner asked for, before any round (`design_withdraw`).
		"vet_design_board.design_withdraw.withdraw",
		# Pins on the images of a round the partner may decide (`design_pins`).
		"vet_design_board.design_pins.add_pin",
		"vet_design_board.design_pins.remove_pin",
		# A comment on a task the partner may read (`design_comment`).
		"vet_design_board.design_comment.add_comment",
	}
)
# The methods a design partner may call, and for one release the same methods by their paths in vet_erp (`old_paths`).
PARTNER_METHODS = _PARTNER | {old for old, new in OLD_PATHS.items() if new in _PARTNER}

# The board's rows in the persona E2E suite (`vet_workspace.tests.e2e_fixture`).
E2E_SEEDS = ("vet_design_board.tests.design_board_testing.seed_e2e",)

# The board's DocTypes in the store register (`store_bound`): (field, DocType the field links to, shared). A board store
# without a channel store, and its SKUs, are seen only by people with every store.
STORE_BOUND = {
	STORE: ("channel_store", CHANNEL_STORE, False),
	SKU: ("design_store", STORE, False),
	COUNTER: ("design_store", STORE, False),
	TASK: ("design_store", STORE, False),
	ROUND: ("parent", TASK, False),
	EVENT: ("parent", TASK, False),
	PIN: ("task", TASK, False),
	COMMENT: ("task", TASK, False),
}

# A design partner opens a File attached to a record of these that they read (`api.files`).
PARTNER_FILES = frozenset({TASK})
# A File attached to a record of these is deleted by no one but an admin (`kept_files`): a round's results, its pins
# and the cover of a task hold the File by its URL, and so does the picture of a category.
KEPT_FILES = frozenset({TASK, CATEGORY})
# A ToDo on a record of these is work of this kind in My Work (`my_work`). The board writes none now; the name stays
# registered so a ToDo someone adds by hand still lists as design work.
MY_WORK_KINDS = {TASK: "design_task"}
# Notices in the bell (`notifications`): the feature that hears of them, and the route of the record in the SPA.
NOTICE_SUBJECTS = {
	TASK: ("design.board.read", "vet_design_board.design_board_hooks.task_link"),
	# The order item of an order task, for a Fulfillment person who asked for its file and may not read the board.
	"VET Order Line": ("fulfillment.design_task", "vet_design_board.design_order.line_route"),
}
# The SKUs the board made personalized, which turn an item Customize (`custom_design`).
PERSONALIZED_SKUS = ("vet_design_board.design_sku.personalized",)

# The saved filter views of the board (`saved_views`): the parameters of its address that a view keeps. Left out: the
# search `q`, the page and the task open in the sheet. The grid's own are kept too: its group, its columns (`cols`, their
# widths `csize`) and its row height (`rowh`). Each screen of the board (`design_board_<scope>`) has a list of its own with
# the same filters but the work type, which the screen locks, so a view applies inside the screen it was saved on.
SAVED_VIEW_LISTS = (
	{
		"key": "design_board",
		"params": [
			"view",
			"lanes",
			"group",
			"cols",
			"csize",
			"rowh",
			"store",
			"designer",
			"unassigned",
			"assigned",
			"asked",
			"open",
			"type",
			"due",
			"priority",
			"mine",
			"legacy",
			"done",
			"cover",
			"status",
			"sort",
			"theme",
			"from",
			"to",
			"done_from",
			"done_to",
			"category",
			"product",
			"by",
			"cond",
		],
		"gate": "vet_design_board.screens.design_board.require_read",
		# The Creative Lead runs the board, so may set its company default besides the Operations Lead.
		"default_roles": ["VET Creative Lead"],
	},
	{
		"key": "design_board_templates",
		"params": [
			"view",
			"lanes",
			"group",
			"cols",
			"csize",
			"rowh",
			"store",
			"designer",
			"unassigned",
			"assigned",
			"asked",
			"open",
			"due",
			"priority",
			"mine",
			"legacy",
			"done",
			"cover",
			"status",
			"sort",
			"theme",
			"from",
			"to",
			"done_from",
			"done_to",
			"category",
			"product",
			"by",
			"cond",
		],
		"gate": "vet_design_board.screens.design_board.require_read",
		# The Creative Lead runs the board, so may set its company default besides the Operations Lead.
		"default_roles": ["VET Creative Lead"],
	},
	{
		"key": "design_board_video",
		"params": [
			"view",
			"lanes",
			"group",
			"cols",
			"csize",
			"rowh",
			"store",
			"designer",
			"unassigned",
			"assigned",
			"asked",
			"open",
			"due",
			"priority",
			"mine",
			"legacy",
			"done",
			"cover",
			"status",
			"sort",
			"theme",
			"from",
			"to",
			"done_from",
			"done_to",
			"category",
			"product",
			"by",
			"cond",
		],
		"gate": "vet_design_board.screens.design_board.require_read",
		# The Creative Lead runs the board, so may set its company default besides the Operations Lead.
		"default_roles": ["VET Creative Lead"],
	},
	{
		"key": "design_board_order",
		"params": [
			"view",
			"lanes",
			"group",
			"cols",
			"csize",
			"rowh",
			"store",
			"designer",
			"unassigned",
			"assigned",
			"asked",
			"open",
			"due",
			"priority",
			"mine",
			"legacy",
			"done",
			"cover",
			"status",
			"sort",
			"theme",
			"from",
			"to",
			"done_from",
			"done_to",
			"category",
			"product",
			"by",
			"cond",
		],
		"gate": "vet_design_board.screens.design_board.require_read",
		# The Creative Lead runs the board, so may set its company default besides the Operations Lead.
		"default_roles": ["VET Creative Lead"],
	},
	{
		"key": "design_board_internal",
		"params": [
			"view",
			"lanes",
			"group",
			"cols",
			"csize",
			"rowh",
			"store",
			"designer",
			"unassigned",
			"assigned",
			"asked",
			"open",
			"due",
			"priority",
			"mine",
			"legacy",
			"done",
			"cover",
			"status",
			"sort",
			"theme",
			"from",
			"to",
			"done_from",
			"done_to",
			"category",
			"product",
			"by",
			"cond",
		],
		"gate": "vet_design_board.screens.design_board.require_read",
		# The Creative Lead runs the board, so may set its company default besides the Operations Lead.
		"default_roles": ["VET Creative Lead"],
	},
)

# The tasks of order items, kept by this app for the order page of vet_erp (`vet_design.order_design`): make or find the
# task of a design and placement, read the tasks (only reads), and send the latest done one back to its designer.
ORDER_DESIGN_OPEN = ("vet_design_board.design_order.open_for_line",)
ORDER_DESIGN_TASKS = ("vet_design_board.design_order.of_designs",)
ORDER_DESIGN_FIX = ("vet_design_board.design_order.request_fix",)
# The same tasks by the order items they were made from, read without a lock: what order number a list may show.
ORDER_DESIGN_LINE_TASKS = ("vet_design_board.design_order.of_lines",)
# The result of a finished design by SKU and channel store, for an order item that lacks its print file (only reads).
ORDER_DESIGN_FINISHED = ("vet_design_board.design_finished.of_items",)
