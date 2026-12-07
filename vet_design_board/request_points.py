"""Order-bound requests scored on the design board: the category a design request of an order is worth, its points
(the category's, quantity 1, as on Lark), and whether the customer confirmed the design. The confirmation only
informs: accepting a request does not wait for it.

The points count on the day the request was accepted (`design_points.points_by_day`). Scoring an accepted request
takes its month row first (`design_points.open_month`), as every write of a month does, so a month that is closed or
that Lark paid (its order-return table scored that work) keeps its points. `design_request` stays the writer of a
request's workflow; this file writes only the three points fields, with the person's read of the request checked
through its order's store."""

import frappe
from frappe import _
from vet_erp.vet_design import design_request
from vet_erp.vet_governance import feature_access
from vet_erp.vet_governance.sensitive import log_sensitive_action

from vet_design_board import design_points, design_task
from vet_design_board.core import design_points as core
from vet_design_board.design_board_setup import CATEGORY, MONTH, REQUEST

SCORE = "design.request.score"
CONFIRMATIONS = ("not_needed", "needed", "waiting", "confirmed")


def _month_state(doc) -> tuple[bool, bool]:
	"""(closed, frozen) of the month an accepted request counts in: frozen when ERP may not change its points."""
	if doc.status != design_request.ACCEPTED or not doc.decided_at:
		return False, False
	year_month = design_points.month_of(doc.decided_at)
	month = frappe.db.get_value(MONTH, year_month, ["status", "source"], as_dict=True)
	closed = bool(month and month.status == "closed")
	lark = bool(month and month.source == "lark") or bool(design_points.fence(year_month))
	return closed, closed or lark


@frappe.whitelist()
def extra(request: str) -> dict:
	"""The points fields of a request the person may read, and whether they may score it now."""
	doc = design_request.load(request)
	closed, frozen = _month_state(doc)
	return {
		"category": doc.category,
		"category_name": frappe.db.get_value(CATEGORY, doc.category, "category_name")
		if doc.category
		else None,
		"points": doc.points or 0,
		"customer_confirmation": doc.customer_confirmation or "",
		"month_closed": closed,
		"can_edit": feature_access.allows(SCORE)
		and bool(doc.designer)
		and not _drew(doc)
		and doc.status != design_request.CANCELLED
		and not frozen,
	}


def _drew(doc) -> bool:
	return (doc.designer or "").strip().casefold() == frappe.session.user.casefold()


def _scored(request: str) -> frappe._dict:
	"""The request, for a person who may score it: someone other than its designer, like whoever decides on it. A
	request nobody claimed yet waits: its designer is fixed once claimed, so the one who scores it never draws it."""
	feature_access.require(SCORE)
	doc = design_request.load(request)
	if not doc.designer:
		frappe.throw(_("Chưa có designer nhận yêu cầu này, nên chưa chấm điểm được."))
	if _drew(doc):
		raise frappe.PermissionError(_("Bạn vẽ file này, nên người khác chấm điểm."))
	return doc


@frappe.whitelist(methods=["POST"])
def set_category(request: str, category: str) -> dict:
	"""Score a request with a category: its points are the category's. An accepted request is scored only while its
	month is open and not Lark's."""
	doc = _scored(request)
	if doc.status == design_request.CANCELLED:
		frappe.throw(_("Yêu cầu đã huỷ."))
	cat = design_task._category(category)
	if doc.status == design_request.ACCEPTED:
		design_points.open_month(design_points.month_of(doc.decided_at))
	# A Float field: its text is the number the person typed, so no float arithmetic reaches the points.
	points = core.task_points(str(cat.points or 0), 1)
	frappe.db.set_value(REQUEST, doc.name, {"category": cat.name, "points": float(points)})
	log_sensitive_action(
		"design_request_scored", f"{REQUEST}/{doc.name}", f"{doc.category or '-'} -> {cat.name}: {points}"
	)
	return extra(doc.name)


@frappe.whitelist(methods=["POST"])
def set_customer_confirmation(request: str, value: str | None) -> dict:
	"""Note whether the customer confirmed the design: one of `CONFIRMATIONS`, or empty."""
	doc = _scored(request)
	value = value or ""
	if value not in ("", *CONFIRMATIONS):
		frappe.throw(_("Giá trị không hợp lệ."))
	frappe.db.set_value(REQUEST, doc.name, "customer_confirmation", value)
	return extra(doc.name)
