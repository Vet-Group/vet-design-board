"""The design overview: per designer and store, the tasks in each column of the board, done in the month and overdue,
counted under the person's store scope; the Lark rows apart, as on the board; a partner sees its own stores, and the
people by name only."""

import json
from datetime import timedelta

import frappe
from frappe.utils import add_months, getdate, now_datetime

from vet_erp.vet_design.design_board_setup import TASK
from vet_erp.vet_design.tests.design_board_testing import DRAWER, LEAD, OUTSIDER, SELLER_A, channel_store
from vet_erp.vet_design.tests.test_design_board_screen import BoardCase
from vet_erp.vet_governance.partner_access import PARTNER_ROLE
from vet_erp.vet_governance.tests import governance_testing as gt
from vet_erp.vet_workspace.screens import design_overview

PARTNER, CHANNEL_P = gt.email("desboard-ov-partner"), "DESBOARD-OVP"
ZERO = dict.fromkeys(design_overview.COUNTS, 0)


class TestOverview(BoardCase):
	def setUp(self):
		super().setUp()
		# The month of the approval made above, not of the clock: a run across midnight at a month's end counts the same.
		self.month = str(frappe.db.get_value(TASK, self.done, "done_day"))[:7]

	def counts(self, user, **kwargs) -> dict[tuple, dict]:
		kwargs.setdefault("month", self.month)
		cells = self.as_user(user, design_overview.overview, **kwargs)["cells"]
		return {(c["designer"], c["design_store"]): {k: c[k] for k in design_overview.COUNTS} for c in cells}

	def test_a_seller_counts_the_tasks_of_their_stores_by_designer_and_status(self):
		drawer = ZERO | {"todo": 1, "in_progress": 1, "submitted": 1, "returned": 1, "done": 1}
		self.assertEqual(
			self.counts(SELLER_A), {(DRAWER, "ABC"): drawer, (None, "ABC"): ZERO | {"paused": 1}}
		)
		lead = self.counts(LEAD)
		self.assertEqual(lead[(None, "XYZ")], ZERO | {"todo": 1})
		self.assertEqual(lead[(DRAWER, "ABC")], drawer)
		self.assertRaises(frappe.PermissionError, self.as_user, OUTSIDER, design_overview.overview)

	def test_done_counts_in_the_month_of_its_approval_and_overdue_as_the_board_says(self):
		earlier = add_months(getdate(self.month + "-01"), -1)
		frappe.db.set_value(TASK, self.done, "done_day", earlier)
		yesterday = now_datetime() - timedelta(days=1)
		frappe.db.set_value(TASK, self.todo, "deadline", yesterday)
		frappe.db.set_value(TASK, self.paused, "deadline", yesterday)
		cell = self.counts(SELLER_A)[(DRAWER, "ABC")]
		self.assertEqual((cell["done"], cell["overdue"]), (0, 1))
		self.assertEqual(self.counts(SELLER_A, month=earlier.strftime("%Y-%m"))[(DRAWER, "ABC")]["done"], 1)
		# A paused task is not late, nor is one without a deadline: the board's list finds the same single task.
		self.assertEqual(self.counts(SELLER_A)[(None, "ABC")]["overdue"], 0)
		late = self.cards(SELLER_A, {"due": "overdue"})
		self.assertEqual([name for names in late.values() for name in names], [self.todo])
		self.assertRaises(frappe.ValidationError, self.as_user, SELLER_A, design_overview.overview, "2026-13")

	def test_the_filters_narrow_the_counts_and_the_lark_rows_count_apart(self):
		self.assertEqual(self.counts(SELLER_A, work_type="video"), {})
		self.assertEqual(self.counts(LEAD, design_store="XYZ"), {(None, "XYZ"): ZERO | {"todo": 1}})
		self.legacy_task()
		self.assertEqual(self.counts(SELLER_A, legacy=1), {(None, "ABC"): ZERO | {"todo": 1}})
		self.assertEqual(self.counts(SELLER_A)[(None, "ABC")], ZERO | {"paused": 1})
		self.assertRaises(frappe.ValidationError, self.as_user, SELLER_A, design_overview.overview, None, "x")


class TestPartnerOverview(BoardCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		channel_store(CHANNEL_P)
		gt.make_user(PARTNER, (PARTNER_ROLE,))
		frappe.get_doc(
			{
				"doctype": "User Permission",
				"user": PARTNER,
				"allow": "VET Channel Store",
				"for_value": CHANNEL_P,
			}
		).insert(ignore_permissions=True)

	def test_a_partner_counts_its_own_stores_and_names_people_without_their_e_mail(self):
		self.store("PTO", CHANNEL_P, partner=1)
		self.submitted(user=PARTNER, design_store="PTO")
		answer = self.as_user(PARTNER, design_overview.overview)
		self.assertEqual({c["design_store"] for c in answer["cells"]}, {"PTO"})
		[cell] = answer["cells"]
		self.assertEqual(
			(cell["submitted"], cell["designer_name"]), (1, frappe.db.get_value("User", DRAWER, "full_name"))
		)
		self.assertNotEqual(cell["designer"], DRAWER)
		self.assertNotIn("@", json.dumps(answer, default=str))
