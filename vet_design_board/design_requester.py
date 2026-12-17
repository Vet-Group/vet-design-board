"""Who may change or decide a task of an internal design store (the company's own work, which every department asks
for): only its requester, or a person with a role that sees every store; a right held only as staff (`STAFF_ROLE`)
is used on internal stores alone; and a right is used only in the stores where vet_erp lets the person use it
(`access.feature_stores`), so a person who sees every store yet is a Seller of some stores acts in those alone."""

from collections.abc import Iterable

import frappe
from frappe.utils import cint
from vet_erp.contract import access
from vet_erp.contract.access import DESIGN_OPEN_ROLES, STAFF_ROLE

from vet_design_board.core.design_refusal import refusal
from vet_design_board.design_board_setup import CREATIVE_LEAD, STORE

# The rights over one task of an internal store kept to the person who asked for it; reading and commenting stay open.
OWN_ONLY = frozenset({"design.task.create", "design.task.manage", "design.task.decide"})


def is_creative_lead(user: str | None = None) -> bool:
	"""The person holds the Creative Lead role itself (or System Manager), not only a role that sees every store."""
	return bool({CREATIVE_LEAD, "System Manager"} & set(frappe.get_roles(user or frappe.session.user)))


def staff_only(feature: str, user: str | None = None) -> bool:
	"""True when the person holds `feature` through `STAFF_ROLE` alone: a Designer or Operations Lead who is also staff
	asks for designs only as staff, in the internal stores."""
	roles = set(frappe.get_roles(user or frappe.session.user))
	return STAFF_ROLE in roles and not roles & (access.roles_of(feature) - {STAFF_ROLE})


def not_theirs(feature: str, doc, user: str | None = None) -> bool:
	"""True when `feature` (of `OWN_ONLY`) on the task `doc` is refused to the person. One who holds it only as staff
	uses it on internal tasks they asked for. An internal store is shared by every department, so there only the person
	who asked, or one with a role of `DESIGN_OPEN_ROLES` (the Creative Lead among them), changes or decides a task,
	whatever other role (Seller, CS, HR) the person holds."""
	return refuser(feature, user)(doc.design_store, doc.requested_by)


def refuser(feature: str, user: str | None = None):
	"""`not_theirs` for many tasks: the person's roles, the stores where vet_erp lets them use `feature` and the design
	stores are read once, and the answer is a function of a task's store and requester that reads nothing."""
	if feature not in OWN_ONLY:
		return lambda store, requested_by: False
	user = user or frappe.session.user
	stores = _stores()
	staff = staff_only(feature, user)
	opens = bool(set(frappe.get_roles(user)) & set(DESIGN_OPEN_ROLES))
	limited = access.feature_stores(feature, user)

	def refused(store: str, requested_by: str) -> bool:
		return refusal(
			limited=limited,
			opens=opens,
			staff=staff,
			stores=stores,
			store=store,
			requested_by=requested_by,
			user=user,
		)

	return refused


def askable(stores: Iterable[str]) -> set[str]:
	"""The design stores among `stores` where the person may ask for a design: the ones of the stores where vet_erp lets
	them use `design.task.create`, and, for one who asks only as staff, the internal ones. Whether they see a store is
	checked by the caller."""
	names = sorted(set(stores))
	if not names:
		return set()
	limited = access.feature_stores("design.task.create")
	staff = staff_only("design.task.create")
	rows = frappe.get_all(
		STORE, filters={"name": ["in", names]}, fields=["name", "internal", "channel_store"]
	)
	return {
		row.name
		for row in rows
		if (limited is None or row.channel_store in limited) and (not staff or cint(row.internal))
	}


def may_ask_in(store: str) -> bool:
	"""The person may ask for a design in `store`: they see it, it is in the stores where they may use the feature, and
	one who asks only as staff asks in an internal store."""
	return frappe.has_permission(STORE, "read", store) and bool(askable([store]))


def _stores() -> dict[str, tuple[bool, str | None]]:
	"""Every design store by name (casefolded, as the database compares a store's name): whether it is internal, and its
	channel store."""
	rows = frappe.get_all(STORE, fields=["name", "internal", "channel_store"])
	return {row.name.casefold(): (bool(cint(row.internal)), row.channel_store) for row in rows}
