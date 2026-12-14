"""Who may change or decide a task of an internal design store (the company's own work, which every department asks
for): only its requester, or a person with a role that sees every store; and a right held only as staff
(`STAFF_ROLE`) is used on internal stores alone."""

import frappe
from frappe.utils import cint
from vet_erp.contract import access
from vet_erp.contract.access import DESIGN_OPEN_ROLES, STAFF_ROLE

from vet_design_board.design_board_setup import STORE

# The rights over one task of an internal store kept to the person who asked for it; reading and commenting stay open.
OWN_ONLY = frozenset({"design.task.create", "design.task.manage", "design.task.decide"})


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
	"""`not_theirs` for many tasks: the person's roles and the internal stores are read once, and the answer is a function of
	a task's store and requester that reads nothing."""
	if feature not in OWN_ONLY:
		return lambda store, requested_by: False
	user = user or frappe.session.user
	# Compared without case, as the database compared a store's name when each task read its own store.
	internal = {name.casefold() for name in frappe.get_all(STORE, filters={"internal": 1}, pluck="name")}
	staff = staff_only(feature, user)
	opens = bool(set(frappe.get_roles(user)) & set(DESIGN_OPEN_ROLES))

	def refused(store: str, requested_by: str) -> bool:
		store = (store or "").casefold()
		if staff:
			return store not in internal or requested_by != user
		return store in internal and not opens and requested_by != user

	return refused


def may_ask_in(store: str) -> bool:
	"""The person may ask for a design in `store`: they see it, and one who asks only as staff asks in an internal store."""
	if not frappe.has_permission(STORE, "read", store):
		return False
	return not staff_only("design.task.create") or bool(cint(frappe.db.get_value(STORE, store, "internal")))
