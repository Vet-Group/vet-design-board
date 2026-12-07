"""Who may change or decide a task of an internal design store (the company's own work, which every department asks
for): only its requester, or a person with a role that sees every store; and a right held only as staff
(`STAFF_ROLE`) is used on internal stores alone."""

import frappe
from frappe.utils import cint

from vet_erp.vet_design.design_board_setup import STORE
from vet_erp.vet_governance import feature_access
from vet_erp.vet_governance.permissions import DESIGN_OPEN_ROLES, STAFF_ROLE

# The rights over one task of an internal store kept to the person who asked for it; reading and commenting stay open.
OWN_ONLY = frozenset({"design.task.create", "design.task.manage", "design.task.decide"})


def staff_only(feature: str, user: str | None = None) -> bool:
	"""True when the person holds `feature` through `STAFF_ROLE` alone: a Designer or Operations Lead who is also staff
	asks for designs only as staff, in the internal stores."""
	roles = set(frappe.get_roles(user or frappe.session.user))
	return STAFF_ROLE in roles and not roles & (feature_access.roles_of(feature) - {STAFF_ROLE})


def not_theirs(feature: str, doc, user: str | None = None) -> bool:
	"""True when `feature` (of `OWN_ONLY`) on the task `doc` is refused to the person. One who holds it only as staff
	uses it on internal tasks they asked for. An internal store is shared by every department, so there only the person
	who asked, or one with a role of `DESIGN_OPEN_ROLES` (the Creative Lead among them), changes or decides a task,
	whatever other role (Seller, CS, HR) the person holds."""
	if feature not in OWN_ONLY:
		return False
	user = user or frappe.session.user
	internal = cint(frappe.db.get_value(STORE, doc.design_store, "internal"))
	if staff_only(feature, user):
		return not internal or doc.requested_by != user
	if internal and not set(frappe.get_roles(user)) & set(DESIGN_OPEN_ROLES):
		return doc.requested_by != user
	return False


def may_ask_in(store: str) -> bool:
	"""The person may ask for a design in `store`: they see it, and one who asks only as staff asks in an internal store."""
	if not frappe.has_permission(STORE, "read", store):
		return False
	return not staff_only("design.task.create") or bool(cint(frappe.db.get_value(STORE, store, "internal")))
