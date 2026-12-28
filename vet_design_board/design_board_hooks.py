"""Names the design board shares with its registration file (`vet_contract.py`) and its hooks. Pure data: no `frappe`,
no `vet_erp`."""

from urllib.parse import quote

STORE, SKU, COUNTER = "VET Design Store", "VET Design SKU", "VET Design Counter"
TASK, ROUND, EVENT = "VET Design Task", "VET Design Task Round", "VET Design Task Event"
PIN, COMMENT = "VET Design Pin", "VET Design Task Comment"
BRIEF = "VET Design Brief Picture"
CATEGORY = "VET Design Category"

# Records whose store scope also limits Customer Support and HR (`permissions.design_scope`). Read by vet_erp through
# the hook `vet_design_scope_doctypes` of `hooks.py`.
DESIGN_SCOPE = frozenset({STORE, SKU, COUNTER, TASK, ROUND, EVENT, PIN, COMMENT, BRIEF})
# The DocType of the design stores: the `store-*` groups of Customer Support and HR grant its stores (`sso`), and its
# `partner` and `channel_store` fields mark the stores of a design partner (`permissions.design_scope`). Read by vet_erp
# through the hook `vet_design_store_doctype` of `hooks.py`.
DESIGN_STORE = STORE


def task_link(name: str) -> str:
	"""Where the SPA opens a design task: its sheet over the design board."""
	return f"/design/board?task={quote(name, safe='')}"
