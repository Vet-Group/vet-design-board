"""The design overview: per designer and store, the tasks in each column of the board, done in the month and overdue,
counted under the person's store scope; the Lark rows apart, as on the board; a partner sees its own stores, and the
people by name only. The performance of each designer in a month is for `design.points.read` only, under the same
store scope."""

import json
from datetime import datetime, timedelta

import frappe
from frappe.utils import add_months, getdate, now_datetime
from vet_erp.contract import testing
from vet_erp.contract.testing import PARTNER_ROLE

from vet_design_board import design_task
from vet_design_board.design_board_setup import CREATIVE_LEAD, TASK
from vet_design_board.screens import design_overview
from vet_design_board.tests.design_board_testing import (
	CHANNEL_A,
	DRAWER,
	HR_USER,
	LEAD,
	LEAD_SELLER,
	OUTSIDER,
	SELLER_A,
	channel_store,
)
from vet_design_board.tests.test_design_board_screen import BoardCase
from vet_design_board.tests.test_design_task_flow import DRAWER_2, LINK

PARTNER, CHANNEL_P = testing.email("desboard-ov-partner"), "DESBOARD-OVP"
LIMITED_LEAD = testing.email("desboard-ov-limited-lead")
MARCH = "2026-03"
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
		self.assertEqual(self.counts(SELLER_A, legacy="all")[(None, "ABC")], ZERO | {"paused": 1, "todo": 1})
		for wrong in (2, "x", ""):
			with self.subTest(legacy=wrong):
				self.assertRaises(frappe.ValidationError, self.counts, SELLER_A, legacy=wrong)
		self.assertRaises(frappe.ValidationError, self.as_user, SELLER_A, design_overview.overview, None, "x")


class TestPartnerOverview(BoardCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		channel_store(CHANNEL_P)
		testing.make_user(PARTNER, (PARTNER_ROLE,))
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
		# A name of its own: one made from the e-mail is shown to a partner as no name (test_design_partner_scope).
		frappe.db.set_value("User", DRAWER, {"first_name": "Lan", "full_name": "Lan"})
		self.submitted(user=PARTNER, design_store="PTO")
		answer = self.as_user(PARTNER, design_overview.overview)
		self.assertEqual({c["design_store"] for c in answer["cells"]}, {"PTO"})
		[cell] = answer["cells"]
		self.assertEqual((cell["submitted"], cell["designer_name"]), (1, "Lan"))
		self.assertNotEqual(cell["designer"], DRAWER)
		self.assertNotIn("@", json.dumps(answer, default=str))


def at(day: int, hour: int = 0) -> datetime:
	return datetime(2026, 3, day, hour)


class TestDesignerStats(BoardCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		# A Creative Lead who sees one store only.
		testing.make_user(LIMITED_LEAD, (CREATIVE_LEAD,))
		frappe.get_doc(
			{
				"doctype": "User Permission",
				"user": LIMITED_LEAD,
				"allow": "VET Channel Store",
				"for_value": CHANNEL_A,
			}
		).insert(ignore_permissions=True)

	def finished(self, designer=DRAWER, *, store="ABC", started=None, done, deadline=None, rounds=1) -> str:
		"""A task `designer` took through the flow and the Lead approved, with the moments (and the submissions it took)
		set to the made-up ones: the flow stamps the clock, which a month of March cannot use."""
		task = self.new(user=LEAD_SELLER, design_store=store)["task"]
		self.as_user(designer, design_task.claim, task, "todo")
		self.as_user(designer, design_task.submit, task, "in_progress", result_links=LINK)
		self.as_user(LEAD_SELLER, design_task.approve, task, 1)
		frappe.db.set_value(
			TASK,
			task,
			{
				"started_at": started,
				"done_at": done,
				"done_day": done.date(),
				"deadline": deadline,
				"rounds_count": rounds,
			},
		)
		return task

	def stats(self, user=LEAD, **kwargs) -> dict[str, dict]:
		kwargs.setdefault("month", MARCH)
		answer = self.as_user(user, design_overview.designer_stats, **kwargs)
		self.assertEqual(answer["month"], kwargs["month"])
		return {row["designer"]: row for row in answer["rows"]}

	def seed(self):
		# DRAWER: 3 done in March. Lead times 1.5, 3 and 1.25 days; revisions 0, 2 and 1; one on time, one late, one
		# without a deadline.
		self.finished(started=at(2, 9), done=at(3, 21), deadline=at(4), rounds=1)
		self.finished(started=at(5), done=at(8), deadline=at(7), rounds=3)
		self.finished(started=at(10), done=at(11, 6), rounds=2)
		# Done outside March: nobody counts them.
		self.finished(started=at(1), done=datetime(2026, 2, 28, 10), deadline=at(1))
		self.finished(started=at(1), done=datetime(2026, 4, 1, 10), deadline=at(2))
		# DRAWER_2: one done task with no deadline and no claim time.
		self.finished(DRAWER_2, done=at(12))

	def test_each_designer_gets_the_done_tasks_on_time_rate_revisions_and_lead_time_of_the_month(self):
		self.seed()
		stats = self.stats()
		self.assertEqual(
			{k: stats[DRAWER][k] for k in ("done", "with_deadline", "on_time", "on_time_rate")},
			{"done": 3, "with_deadline": 2, "on_time": 1, "on_time_rate": 0.5},
		)
		self.assertEqual(stats[DRAWER]["avg_revisions"], 1.0)
		# (1.5 + 3 + 1.25) / 3 = 1.9166...
		self.assertEqual(stats[DRAWER]["avg_lead_days"], 1.9)
		self.assertEqual(stats[DRAWER_2]["done"], 1)
		self.assertEqual(stats[DRAWER_2]["avg_revisions"], 0.0)
		self.assertEqual(
			[
				row["designer_name"]
				for row in self.as_user(LEAD, design_overview.designer_stats, MARCH)["rows"]
			],
			[
				frappe.db.get_value("User", DRAWER, "full_name"),
				frappe.db.get_value("User", DRAWER_2, "full_name"),
			],
		)

	def test_the_on_time_rate_counts_only_tasks_that_had_a_deadline(self):
		self.finished(done=at(3, 12), deadline=at(3, 12))  # at the deadline is on time
		self.assertEqual(self.stats()[DRAWER]["on_time_rate"], 1.0)
		self.finished(done=at(4, 12), deadline=at(4, 11))
		self.assertEqual(self.stats()[DRAWER]["on_time_rate"], 0.5)
		# Without any deadline there is no rate to show, nor a lead time without a claim moment.
		self.finished(DRAWER_2, done=at(6))
		row = self.stats()[DRAWER_2]
		self.assertEqual((row["done"], row["with_deadline"]), (1, 0))
		self.assertEqual((row["on_time_rate"], row["avg_lead_days"]), (None, None))

	def test_a_task_that_ended_before_it_started_gives_no_lead_time(self):
		self.finished(started=at(9), done=at(8), deadline=at(10))
		self.assertIsNone(self.stats()[DRAWER]["avg_lead_days"])

	def test_the_lark_rows_follow_the_legacy_filter_and_show_a_dash_for_what_they_lack(self):
		self.seed()
		kept = self.legacy_task("done")
		# Taken over from Lark: a deadline and an approval moment, but no claim moment and no submissions counted.
		frappe.db.set_value(
			TASK,
			kept,
			{
				"designer": DRAWER,
				"done_at": at(9),
				"done_day": at(9).date(),
				"deadline": at(10),
				"rounds_count": 0,
			},
		)
		self.assertEqual(self.stats()[DRAWER]["done"], 3)
		legacy = self.stats(legacy=1)
		self.assertEqual(list(legacy), [DRAWER])
		self.assertEqual(
			(legacy[DRAWER]["done"], legacy[DRAWER]["on_time_rate"]),
			(1, 1.0),
		)
		self.assertEqual((legacy[DRAWER]["avg_revisions"], legacy[DRAWER]["avg_lead_days"]), (None, None))
		# Both sources: the Lark row adds its done task and drops out of the metrics it has nothing for.
		both = self.stats(legacy="all")[DRAWER]
		self.assertEqual(both["done"], 4)
		self.assertEqual(both["avg_lead_days"], self.stats()[DRAWER]["avg_lead_days"])

	def test_only_a_person_with_the_points_right_reads_it(self):
		self.seed()
		for user in (SELLER_A, DRAWER, OUTSIDER):
			with self.subTest(user=user):
				self.assertRaises(frappe.PermissionError, self.as_user, user, design_overview.designer_stats)
		# The Lead and HR read it; HR judges every designer, though the board shows it only the stores granted to it.
		for user in (LEAD, HR_USER):
			with self.subTest(user=user):
				self.assertEqual(self.stats(user)[DRAWER]["done"], 3)
		# The overview's counts are the board's: HR with no store granted counts nothing.
		self.assertEqual(self.as_user(HR_USER, design_overview.overview)["cells"], [])

	def test_a_person_who_sees_some_stores_counts_only_those(self):
		self.seed()
		self.finished(store="XYZ", started=at(2), done=at(3), deadline=at(4))
		self.assertEqual(self.stats(LEAD)[DRAWER]["done"], 4)
		self.assertEqual(self.stats(LIMITED_LEAD)[DRAWER]["done"], 3)
		self.assertEqual(self.stats(LEAD, design_store="XYZ")[DRAWER]["done"], 1)
		self.assertEqual(self.stats(LIMITED_LEAD, design_store="XYZ"), {})

	def test_the_filters_narrow_the_rows_and_a_wrong_one_is_refused(self):
		self.seed()
		self.assertEqual(self.stats(work_type="video"), {})
		self.assertEqual(self.stats(work_type="design")[DRAWER]["done"], 3)
		self.assertEqual(self.stats(design_store="ABC")[DRAWER]["done"], 3)
		for bad in ({"month": "2026-13"}, {"work_type": "x"}):
			with self.subTest(bad=bad):
				self.assertRaises(
					frappe.ValidationError, self.as_user, LEAD, design_overview.designer_stats, **bad
				)
		# A store that is not text never reaches the endpoint: its type hints refuse it first.
		self.assertRaises(
			frappe.FrappeTypeError, self.as_user, LEAD, design_overview.designer_stats, design_store=["ABC"]
		)
