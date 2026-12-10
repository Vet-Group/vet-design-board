"""The points screen: a designer reads their own row and days; a reader of every designer (Creative Lead, HR) reads
every row, the leader's bonus and the file; HR changes nothing; anyone else is refused."""

import csv
import io
from datetime import date
from types import SimpleNamespace
from unittest.mock import patch

import frappe
from vet_erp.contract.testing import SENSITIVE_LOG as LOG_DOCTYPE

from vet_design_board import design_points
from vet_design_board.design_board_setup import MONTH
from vet_design_board.screens import design_points as screen
from vet_design_board.tests.design_board_testing import CHANNEL_A, DRAWER, HR_USER, LEAD, OUTSIDER, SELLER_A
from vet_design_board.tests.test_design_points import DESIGNER_B, FENCE, PointsCase

JUNE = "2026-06"


class TestPointsScreen(PointsCase):
	def setUp(self):
		super().setUp()
		self.settings(last_lark_month=FENCE, team_leader=LEAD)
		self.designers((DRAWER, 0), (DESIGNER_B, 0))
		self.done("2026-06-10", 180, DRAWER, rounds_count=1)
		self.done("2026-06-11", 20, DRAWER, rounds_count=3)
		self.done("2026-06-11", 5, DESIGNER_B, rounds_count=5)
		self.request(DRAWER, decided_at="2026-06-12 09:00:00", points=1.5, category=self.mug)
		self.unscored = self.request(DRAWER, decided_at="2026-06-12 09:30:00")  # accepted, nobody scored it
		self.request(DESIGNER_B, decided_at="2026-07-01 09:00:00")  # unscored, but of the next month

	def test_a_designer_reads_their_own_row_and_days_only(self):
		month = self.as_user(DRAWER, screen.month, JUNE)
		self.assertEqual([row["designer"] for row in month["rows"]], [DRAWER])
		self.assertEqual(month["rows"][0]["points"], 201.5)
		self.assertEqual(set(month["names"]), {DRAWER})
		self.assertNotIn("leader", month)
		self.assertNotIn("unscored_requests", month)
		self.assertNotIn("unscored_rows", month)
		self.assertEqual(
			month["can"], {"set_inputs": False, "close": False, "reopen": False, "export": False}
		)
		mine = self.as_user(DRAWER, screen.designer_month, JUNE, DRAWER)
		self.assertEqual(
			[(row["day"], row["points"]) for row in mine["days"]],
			[(date(2026, 6, 10), 180.0), (date(2026, 6, 11), 20.0), (date(2026, 6, 12), 1.5)],
		)
		self.assertEqual((len(mine["tasks"]), len(mine["requests"])), (2, 1))
		self.assertEqual(mine["quality"], {"first": 1, "few": 1, "many": 0})
		with self.assertRaises(frappe.PermissionError):
			self.as_user(DRAWER, screen.designer_month, JUNE, DESIGNER_B)
		with self.assertRaises(frappe.PermissionError):
			self.as_user(DRAWER, screen.export_month, JUNE)
		for user in (SELLER_A, OUTSIDER):
			for call, args in ((screen.month, ()), (screen.designer_month, (user,))):
				with self.subTest(user=user, call=call.__name__), self.assertRaises(frappe.PermissionError):
					self.as_user(user, call, JUNE, *args)

	def test_hr_reads_every_row_and_exports_but_changes_nothing(self):
		month = self.as_user(HR_USER, screen.month, JUNE)
		self.assertEqual([row["designer"] for row in month["rows"]], sorted([DRAWER, DESIGNER_B]))
		self.assertEqual(month["leader"]["leader"], LEAD)
		# HR reads no design board, so the month names its people itself.
		self.assertEqual(
			month["names"],
			{u: frappe.db.get_value("User", u, "full_name") for u in (DRAWER, DESIGNER_B, LEAD)},
		)
		self.assertNotIn("unscored_requests", month)
		self.assertNotIn("unscored_rows", month)
		self.assertEqual(month["can"], {"set_inputs": False, "close": False, "reopen": False, "export": True})
		theirs = self.as_user(HR_USER, screen.designer_month, JUNE, DESIGNER_B)
		self.assertEqual(theirs["quality"], {"first": 0, "few": 0, "many": 1})
		self.addCleanup(frappe.local.flags.pop, "commit", None)
		self.as_user(HR_USER, screen.export_month, JUNE)
		self.assertTrue(frappe.local.flags.commit)  # a GET keeps the log row of the export
		lines = list(csv.reader(io.StringIO(frappe.local.response["filecontent"].decode("utf-8-sig"))))
		table = lines[1 : lines.index([])]
		self.assertEqual(lines[0][:2], ["Designer", "Ngày công"])
		self.assertEqual(len(table), len(month["rows"]))
		self.assertEqual(lines[-4], ["Trưởng nhóm", LEAD])
		self.assertEqual(
			frappe.db.count(LOG_DOCTYPE, {"action": "design_points_exported", "target": f"{MONTH}/{JUNE}"}), 1
		)
		for call, args in (
			(design_points.set_inputs, (JUNE, DRAWER)),
			(design_points.close_month, (JUNE,)),
		):
			with self.subTest(call=call.__name__), self.assertRaises(frappe.PermissionError):
				self.as_user(HR_USER, call, *args)
		self.assertFalse(frappe.db.exists(MONTH, JUNE))

	def test_a_creative_lead_limited_to_one_store_reads_and_changes_no_month(self):
		frappe.get_doc(
			{"doctype": "User Permission", "user": LEAD, "allow": "VET Channel Store", "for_value": CHANNEL_A}
		).insert(ignore_permissions=True)
		self.addCleanup(frappe.clear_cache, user=LEAD)  # Frappe caches user permissions past the rollback
		for call, args in (
			(screen.month, (JUNE,)),
			(screen.designer_month, (JUNE, DESIGNER_B)),
			(screen.export_month, (JUNE,)),
			(design_points.set_inputs, (JUNE, DRAWER)),
			(design_points.close_month, (JUNE,)),
		):
			with self.subTest(call=call.__name__), self.assertRaises(frappe.PermissionError):
				self.as_user(LEAD, call, *args)
		self.assertFalse(frappe.db.exists(MONTH, JUNE))

	def test_an_export_opened_from_another_site_is_refused_and_logs_nothing(self):
		logged = {"action": "design_points_exported", "target": f"{MONTH}/{JUNE}"}
		for site in ("cross-site", "same-site"):
			with (
				self.subTest(site=site),
				self.request_from(site),
				self.assertRaises(frappe.PermissionError),
			):
				self.as_user(HR_USER, screen.export_month, JUNE)
		self.assertEqual(frappe.db.count(LOG_DOCTYPE, logged), 0)
		for site in ("same-origin", "none", None):
			with self.subTest(site=site), self.request_from(site):
				self.as_user(HR_USER, screen.export_month, JUNE)
		self.assertEqual(frappe.db.count(LOG_DOCTYPE, logged), 3)

	@staticmethod
	def request_from(site: str | None):
		"""A request whose browser says `site` in Sec-Fetch-Site, or says nothing."""
		headers = {"Sec-Fetch-Site": site} if site else {}
		return patch.object(frappe.local, "request", SimpleNamespace(headers=headers), create=True)

	def test_the_creative_lead_sees_unscored_requests_and_may_close_a_past_month(self):
		month = self.as_user(LEAD, screen.month, JUNE)
		self.assertEqual(month["unscored_requests"], 1)
		self.assertEqual(
			month["unscored_rows"],
			[
				{
					"name": self.unscored,
					"order": "TEST-ORDER",
					"design": "TEST-DESIGN",
					"day": date(2026, 6, 12),
					"designer": DRAWER,
					"designer_name": frappe.db.get_value("User", DRAWER, "full_name"),
				}
			],
		)
		self.assertEqual(self.as_user(LEAD, screen.month, "2026-08")["unscored_rows"], [])
		self.assertEqual(month["can"], {"set_inputs": True, "close": True, "reopen": False, "export": True})
		self.assertFalse(self.as_user(LEAD, screen.month, FENCE)["can"]["set_inputs"])
		self.as_user(LEAD, design_points.close_month, JUNE)
		closed = self.as_user(LEAD, screen.month, JUNE)
		self.assertEqual((closed["status"], closed["closed_by"]), ("closed", LEAD))
		self.assertEqual(
			closed["can"], {"set_inputs": False, "close": False, "reopen": False, "export": True}
		)
