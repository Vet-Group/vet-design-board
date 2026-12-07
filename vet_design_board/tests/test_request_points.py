"""Order-bound requests scored on the design board: who scores a request and of which store, the points it gets, the
month it counts in, and the customer's confirmation, which accepting a request does not wait for. The requests are
those of the request tests, made and moved through their whitelisted functions."""

from decimal import Decimal

import frappe
from frappe.utils import getdate

from vet_erp.vet_design import design_points, request_points
from vet_erp.vet_design import design_request as dr
from vet_erp.vet_design.design_board_setup import CATEGORY, CREATIVE_LEAD, PRODUCT, REQUEST, SETTINGS
from vet_erp.vet_design.tests.design_testing import APPROVER, COORDINATOR_B, DRAWER, DUAL, OUTSIDER
from vet_erp.vet_design.tests.test_design_request import DesignRequestCase
from vet_erp.vet_design.tests.test_upload import SKU
from vet_erp.vet_fulfillment.tests.blocker_testing import OTHER_STORE
from vet_erp.vet_governance.sensitive import LOG_DOCTYPE
from vet_erp.vet_governance.tests import governance_testing as gt

CATEGORY_NAME = "Trả đơn thường"
CREATIVE = gt.email("reqpoints-creative")


class RequestPointsCase(DesignRequestCase):
	def setUp(self):
		super().setUp()
		if not frappe.db.exists(PRODUCT, "MUG"):
			frappe.get_doc({"doctype": PRODUCT, "product_code": "MUG"}).insert(ignore_permissions=True)
		self.category = (
			frappe.db.get_value(CATEGORY, {"category_name": CATEGORY_NAME})
			or frappe.get_doc(
				{"doctype": CATEGORY, "category_name": CATEGORY_NAME, "product": "MUG", "points": 1.5}
			)
			.insert(ignore_permissions=True)
			.name
		)
		settings = frappe.get_single(SETTINGS)
		settings.last_lark_month = "2026-05"
		settings.save(ignore_permissions=True)

	def accepted(self) -> str:
		name = self.submitted()
		self.as_user(APPROVER, dr.accept, name, self.seen(SKU))
		return name


class TestScoring(RequestPointsCase):
	def test_a_coordinator_of_the_store_scores_its_request_and_another_store_is_refused(self):
		name = self.claimed()
		store = frappe.db.get_value("VET Order", frappe.db.get_value(REQUEST, name, "order"), "store")
		self.scope_to(APPROVER, store)
		out = self.as_user(APPROVER, request_points.set_category, name, self.category)
		self.assertEqual(
			(out["category"], out["category_name"], out["points"], out["can_edit"]),
			(self.category, CATEGORY_NAME, 1.5, True),
		)
		self.assertEqual(frappe.db.get_value(REQUEST, name, ["category", "points"]), (self.category, 1.5))
		self.assertTrue(
			frappe.db.exists(LOG_DOCTYPE, {"action": "design_request_scored", "target": f"{REQUEST}/{name}"})
		)
		self.scope_to(COORDINATOR_B, OTHER_STORE)
		for call, args in (
			(request_points.extra, ()),
			(request_points.set_category, (self.category,)),
			(request_points.set_customer_confirmation, ("confirmed",)),
		):
			with self.subTest(call=call.__name__), self.assertRaises(frappe.PermissionError):
				self.as_user(COORDINATOR_B, call, name, *args)
		for user in (DRAWER, OUTSIDER):
			with self.subTest(user=user), self.assertRaises(frappe.PermissionError):
				self.as_user(user, request_points.set_category, name, self.category)
		self.assertFalse(self.as_user(DRAWER, request_points.extra, name)["can_edit"])
		self.assertEqual(frappe.db.get_value(REQUEST, name, "customer_confirmation"), "")

	def test_the_designer_never_scores_the_request_they_drew(self):
		# A designer who is also Fulfillment Staff, and so may score the requests of others.
		name = self.submitted(user=DUAL)
		for call, args in (
			(request_points.set_category, (self.category,)),
			(request_points.set_customer_confirmation, ("confirmed",)),
		):
			with self.subTest(call=call.__name__), self.assertRaises(frappe.PermissionError):
				self.as_user(DUAL, call, name, *args)
		self.assertFalse(self.as_user(DUAL, request_points.extra, name)["can_edit"])
		self.assertEqual(
			frappe.db.get_value(REQUEST, name, ["category", "customer_confirmation"]), (None, "")
		)
		out = self.as_user(APPROVER, request_points.set_category, name, self.category)
		self.assertEqual((out["points"], out["can_edit"]), (1.5, True))

	def test_a_request_nobody_claimed_yet_is_not_scored(self):
		# Its designer is not known yet: whoever scores it now could claim it and draw it next.
		name = self.ask()["name"]
		for call, args in (
			(request_points.set_category, (self.category,)),
			(request_points.set_customer_confirmation, ("confirmed",)),
		):
			with self.subTest(call=call.__name__), self.assertRaisesRegex(frappe.ValidationError, "designer"):
				self.as_user(APPROVER, call, name, *args)
		self.assertFalse(self.as_user(APPROVER, request_points.extra, name)["can_edit"])
		self.assertEqual(
			frappe.db.get_value(REQUEST, name, ["category", "customer_confirmation"]), (None, "")
		)

	def test_the_creative_lead_scores_a_request_of_any_store(self):
		name = self.claimed()
		gt.make_user(CREATIVE, (CREATIVE_LEAD,))
		out = self.as_user(CREATIVE, request_points.set_category, name, self.category)
		self.assertEqual((out["category"], out["points"], out["can_edit"]), (self.category, 1.5, True))

	def test_an_accepted_request_counts_on_its_day_until_its_month_closes(self):
		name = self.accepted()
		self.as_user(APPROVER, request_points.set_category, name, self.category)
		today = getdate()
		self.assertEqual(
			design_points.points_by_day(today.strftime("%Y-%m"), DRAWER), [(DRAWER, today, Decimal("1.50"))]
		)
		frappe.db.set_value(REQUEST, name, "decided_at", "2026-06-15 10:00:00")
		design_points.close_month("2026-06")
		with self.assertRaisesRegex(frappe.ValidationError, "đã chốt"):
			self.as_user(APPROVER, request_points.set_category, name, self.category)
		extra = self.as_user(APPROVER, request_points.extra, name)
		self.assertEqual((extra["month_closed"], extra["can_edit"]), (True, False))
		frappe.db.set_value(REQUEST, name, "decided_at", "2026-05-15 10:00:00")
		with self.assertRaisesRegex(frappe.ValidationError, "tháng của Lark"):
			self.as_user(APPROVER, request_points.set_category, name, self.category)

	def test_a_cancelled_request_is_not_scored(self):
		name = self.claimed()
		self.as_user(APPROVER, dr.cancel, name, "Khách huỷ đơn")
		with self.assertRaisesRegex(frappe.ValidationError, "đã huỷ"):
			self.as_user(APPROVER, request_points.set_category, name, self.category)
		self.assertIsNone(frappe.db.get_value(REQUEST, name, "category"))


class TestConfirmation(RequestPointsCase):
	def test_the_confirmation_takes_a_known_value_and_accepting_does_not_wait_for_it(self):
		name = self.submitted()
		with self.assertRaisesRegex(frappe.ValidationError, "không hợp lệ"):
			self.as_user(APPROVER, request_points.set_customer_confirmation, name, "maybe")
		out = self.as_user(APPROVER, request_points.set_customer_confirmation, name, "waiting")
		self.assertEqual(out["customer_confirmation"], "waiting")
		self.as_user(APPROVER, dr.accept, name, self.seen(SKU))
		self.assertEqual(self.status(name), dr.ACCEPTED)
		self.as_user(APPROVER, request_points.set_customer_confirmation, name, "")
		self.assertEqual(frappe.db.get_value(REQUEST, name, "customer_confirmation"), "")
