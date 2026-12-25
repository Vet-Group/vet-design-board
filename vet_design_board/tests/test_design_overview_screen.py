"""The design overview: per designer and store, the tasks in each column of the board, done in the month and overdue,
counted under the person's store scope; the Lark rows apart, as on the board; a partner sees its own stores, and the
people by name only. The performance of each designer in a month is for `design.points.read` only, under the same
store scope. The Creative Lead's dashboard (`lead_stats`) reads the same people, under the board's store scope."""

import json
from datetime import datetime, timedelta
from unittest.mock import patch

import frappe
from frappe.utils import add_months, getdate, now_datetime
from vet_erp.contract import testing
from vet_erp.contract.testing import PARTNER_ROLE

from vet_design_board import design_task
from vet_design_board.design_board_setup import CATEGORY, CREATIVE_LEAD, ROUND, STORE, TASK
from vet_design_board.screens import design_board, design_overview
from vet_design_board.tests.design_board_testing import (
	CHANNEL_A,
	DRAWER,
	HR_USER,
	LEAD,
	LEAD_SELLER,
	OUTSIDER,
	SELLER_A,
	SELLER_B,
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

	def test_a_fix_asked_of_a_done_task_counts_for_who_holds_it_now(self):
		# An order task the first designer handed in, done in an earlier month, whose fix was given to another.
		earlier = add_months(getdate(self.month + "-01"), -1)
		values = {"work_type": "order", "fix_requested": 1, "designer": DRAWER_2, "first_designer": DRAWER}
		frappe.db.set_value(TASK, self.done, values)

		def fixing(user, **kwargs) -> dict:
			cells = self.as_user(user, design_overview.overview, month=self.month, **kwargs)["cells"]
			return {(c["designer"], c["design_store"]): c["fixing"] for c in cells if c["fixing"]}

		self.assertEqual(fixing(SELLER_A), {(DRAWER_2, "ABC"): 1})
		# Whom the points are paid to, and the month they fall in, stay as they were.
		self.assertEqual(self.counts(SELLER_A)[(DRAWER, "ABC")]["done"], 1)
		self.assertEqual(self.counts(SELLER_A)[(DRAWER_2, "ABC")], ZERO)
		frappe.db.set_value(TASK, self.done, "done_day", earlier)
		self.assertEqual(fixing(SELLER_A), {(DRAWER_2, "ABC"): 1})
		# With the tasks sent back it is the board's column "Cần sửa", in the stores of the person who reads.
		column = self.cards(SELLER_A)["returned"]
		cells = self.as_user(SELLER_A, design_overview.overview, month=self.month)["cells"]
		self.assertEqual(sum(c["returned"] + c["fixing"] for c in cells), len(column))
		self.assertEqual(fixing(SELLER_B), {})
		self.assertEqual(fixing(LEAD, work_type="video"), {})


class TestOverviewScopes(BoardCase):
	"""Each screen of the board is a scope of the overview: what it counts is what the board lists for that screen."""

	def setUp(self):
		super().setUp()
		self.month = str(frappe.db.get_value(TASK, self.done, "done_day"))[:7]
		frappe.db.set_value(STORE, "XYZ", "internal", 1)
		self.video = self.new(work_type="video", product="VMUG")["task"]
		# An order task sits in an internal store in production; here its work type is all that tells it apart.
		self.order = self.new()["task"]
		frappe.db.set_value(TASK, self.order, "work_type", "order")

	def cells(self, user, **kwargs) -> list[dict]:
		return self.as_user(user, design_overview.overview, month=self.month, **kwargs)["cells"]

	def test_a_screen_counts_the_cards_the_board_lists_in_each_column_for_it(self):
		frappe.db.set_value(TASK, self.video, "deadline", now_datetime() - timedelta(days=1))
		for scope in sorted(design_board.SCOPES):
			with self.subTest(scope=scope):
				cards = self.cards(LEAD, {"scope": scope})
				cells = self.cells(LEAD, scope=scope)
				for status in (*design_overview.OPEN, "done"):
					self.assertEqual(sum(cell[status] for cell in cells), len(cards[status]), status)
		late = {
			scope: sum(cell["overdue"] for cell in self.cells(LEAD, scope=scope))
			for scope in design_board.SCOPES
		}
		self.assertEqual(late, {"templates": 0, "internal": 0, "video": 1, "order": 0})

	def test_no_screen_is_every_screen_together(self):
		everything = self.counts_of(self.cells(LEAD))
		self.assertEqual(self.counts_of(self.cells(LEAD, scope="")), everything)
		together = dict.fromkeys(design_overview.COUNTS, 0)
		for scope in design_board.SCOPES:
			for key, n in self.counts_of(self.cells(LEAD, scope=scope)).items():
				together[key] += n
		self.assertEqual(together, everything)

	def counts_of(self, cells) -> dict:
		return {key: sum(cell[key] for cell in cells) for key in design_overview.COUNTS}

	def test_a_screen_never_widens_what_the_person_may_read(self):
		self.assertEqual(self.cells(SELLER_A, scope="internal"), [])
		self.assertEqual(
			[(c["design_store"], c["todo"]) for c in self.cells(SELLER_B, scope="internal")], [("XYZ", 1)]
		)
		self.assertEqual(self.cells(SELLER_B, scope="templates"), [])

	def test_a_work_type_beside_a_screen_narrows_it_and_cannot_leave_it(self):
		self.assertEqual(self.cells(LEAD, scope="video", work_type="design"), [])
		self.assertEqual([c["todo"] for c in self.cells(LEAD, scope="video", work_type="video")], [1])

	def test_a_scope_that_is_none_of_the_screens_is_refused(self):
		for wrong in ("nope", "design", "all"):
			with self.subTest(scope=wrong):
				self.assertRaises(frappe.ValidationError, self.cells, LEAD, scope=wrong)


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
		task = self.new(user=LEAD_SELLER, design_store=store, designer=designer)["task"]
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

	def test_a_screen_counts_only_its_own_done_tasks_and_a_wrong_one_is_refused(self):
		self.seed()
		frappe.db.set_value(STORE, "XYZ", "internal", 1)
		self.finished(store="XYZ", started=at(2), done=at(3), deadline=at(4))
		clip = self.finished(started=at(2), done=at(3), deadline=at(4))
		frappe.db.set_value(TASK, clip, "work_type", "video")
		# HR, granted no store on the board, still places each task on its screen: the internal stores are read whole.
		for user in (LEAD, HR_USER):
			for scope, done in (("templates", 3), ("internal", 1), ("video", 1)):
				with self.subTest(user=user, scope=scope):
					self.assertEqual(self.stats(user, scope=scope)[DRAWER]["done"], done)
		self.assertEqual(self.stats(scope="order"), {})
		self.assertEqual(self.stats(scope="")[DRAWER]["done"], 5)
		self.assertEqual(self.stats(scope="video", work_type="design"), {})
		self.assertRaises(
			frappe.ValidationError, self.as_user, LEAD, design_overview.designer_stats, scope="nope"
		)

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


LIMITED_LEAD_2 = testing.email("desboard-ov-limited-lead-2")
LEAD_PARTNER = testing.email("desboard-ov-lead-partner")


class TestLeadStats(BoardCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		# A Creative Lead who sees one store only.
		testing.make_user(LIMITED_LEAD_2, (CREATIVE_LEAD,))
		testing.make_user(LEAD_PARTNER, (PARTNER_ROLE,))
		frappe.get_doc(
			{
				"doctype": "User Permission",
				"user": LIMITED_LEAD_2,
				"allow": "VET Channel Store",
				"for_value": CHANNEL_A,
			}
		).insert(ignore_permissions=True)

	def decided(
		self, *, designer=DRAWER, store="ABC", wait=2.0, decision="approved", at_=None, category=None
	) -> str:
		"""A task whose one round `designer` handed in `wait` hours before it was decided at `at_` (March 3 at noon),
		with the moments set to the made-up ones: the flow stamps the clock, which a month of March cannot use."""
		decided_at = at_ or at(3, 12)
		task = self.new(
			user=LEAD_SELLER, design_store=store, category=category or self.mug, designer=designer
		)["task"]
		self.as_user(designer, design_task.claim, task, "todo")
		self.as_user(designer, design_task.submit, task, "in_progress", result_links=LINK)
		if decision == "approved":
			self.as_user(LEAD_SELLER, design_task.approve, task, 1)
			frappe.db.set_value(TASK, task, {"done_at": decided_at, "done_day": decided_at.date()})
		else:
			self.as_user(LEAD_SELLER, design_task.return_, task, 1, "Chữ chưa rõ")
		frappe.db.set_value(
			ROUND,
			{"parent": task},
			{"submitted_at": decided_at - timedelta(hours=wait), "decided_at": decided_at},
		)
		return task

	def lead(self, user=LEAD, **kwargs) -> dict:
		kwargs.setdefault("month", MARCH)
		answer = self.as_user(user, design_overview.lead_stats, **kwargs)
		self.assertEqual(answer["month"], kwargs["month"])
		return answer

	def test_only_a_person_with_the_points_right_reads_it(self):
		for user in (SELLER_A, DRAWER, OUTSIDER, LEAD_PARTNER):
			with self.subTest(user=user):
				self.assertRaises(frappe.PermissionError, self.as_user, user, design_overview.lead_stats)
		for user in (LEAD, HR_USER, "Administrator"):
			with self.subTest(user=user):
				self.lead(user)
		# HR reads the board's own stores, of which none is granted to it: the answer is empty, not refused.
		self.decided()
		self.assertEqual(self.lead(HR_USER)["review"]["decided"], 0)

	def test_the_wait_for_a_decision_is_the_mean_of_the_decided_rounds_of_the_month(self):
		for wait in (2, 10, 30):
			self.decided(wait=wait)
		review = self.lead()["review"]
		self.assertEqual(review["decided"], 3)
		self.assertEqual(review["avg_hours"], 14.0)
		self.assertEqual(review["buckets"], {"le4h": 1, "h4_24": 1, "over24h": 1})

	def test_the_groups_are_cut_at_four_and_twenty_four_hours_and_the_month_at_its_edges(self):
		self.decided(wait=4, at_=at(1))  # the first moment of the month; four hours is in the first group
		self.decided(
			wait=24, at_=datetime(2026, 3, 31, 23, 59, 59)
		)  # the last second; 24 hours is in the second
		self.decided(wait=4.5, at_=datetime(2026, 4, 1))  # April
		self.decided(wait=4.5, at_=datetime(2026, 2, 28, 23, 59, 59))  # February
		review = self.lead()["review"]
		self.assertEqual((review["decided"], review["avg_hours"]), (2, 14.0))
		self.assertEqual(review["buckets"], {"le4h": 1, "h4_24": 1, "over24h": 0})

	def test_a_round_not_decided_a_void_task_and_a_lark_row_count_nowhere(self):
		self.decided(wait=2)
		voided = self.decided(wait=2)
		frappe.db.set_value(TASK, voided, "status", "void")
		# A round handed in but not decided, and one that the clock says was decided before it was handed in.
		open_round = self.decided(wait=2)
		frappe.db.set_value(ROUND, {"parent": open_round}, "decided_at", None)
		self.decided(wait=-3)
		legacy = self.legacy_task("done")
		frappe.db.set_value(TASK, legacy, {"done_at": at(3), "done_day": at(3).date()})
		frappe.get_doc(
			{
				"doctype": ROUND,
				"parent": legacy,
				"parenttype": TASK,
				"parentfield": "rounds",
				"idx": 1,
				"designer": DRAWER,
				"submitted_at": at(3, 6),
				"decided_at": at(3, 12),
				"decision": "returned",
			}
		).db_insert()
		answer = self.lead()
		self.assertEqual(answer["review"]["decided"], 1)
		self.assertEqual(answer["returns"]["total"], {"decided": 1, "returned": 0, "rate": 0.0})
		# Done tasks count by their approval day, whatever their rounds say; the void task and the Lark row do not.
		done = {row["day"]: row["n"] for row in answer["throughput"]["days"]}
		self.assertEqual(done["2026-03-03"], 3)

	def test_returns_by_design_kind_and_by_the_designer_who_handed_the_round_in(self):
		frappe.db.set_value(CATEGORY, self.mug, "design_kind", "Mug")
		frappe.db.set_value(CATEGORY, self.tee, "design_kind", "  ")
		self.decided(decision="returned")
		self.decided()
		self.decided()
		self.decided(designer=DRAWER_2, category=self.tee, decision="returned")
		moved = self.decided(decision="returned")
		# The task is now another designer's: the return stays with the one who handed the round in.
		frappe.db.set_value(TASK, moved, "designer", DRAWER_2)
		returns = self.lead()["returns"]
		self.assertEqual(returns["total"], {"decided": 5, "returned": 3, "rate": 0.6})
		self.assertEqual(
			[(row["kind"], row["decided"], row["returned"], row["rate"]) for row in returns["by_kind"]],
			[(None, 1, 1, 1.0), ("Mug", 4, 2, 0.5)],
		)
		self.assertEqual(
			[(row["designer"], row["decided"], row["returned"]) for row in returns["by_designer"]],
			[(DRAWER_2, 1, 1), (DRAWER, 4, 2)],
		)
		self.assertEqual(
			returns["by_designer"][0]["designer_name"], frappe.db.get_value("User", DRAWER_2, "full_name")
		)

	def test_the_waiting_tasks_are_the_submitted_column_of_the_board_for_the_same_person(self):
		self.submitted()
		self.submitted(user=LEAD_SELLER, design_store="XYZ")
		for user in (LEAD, LIMITED_LEAD_2):
			with self.subTest(user=user):
				self.assertEqual(self.lead(user)["pending"]["count"], len(self.cards(user)["submitted"]))
		self.assertGreater(self.lead(LEAD)["pending"]["count"], self.lead(LIMITED_LEAD_2)["pending"]["count"])
		# The months do not matter: what waits, waits now.
		self.assertEqual(self.lead(month="2020-01")["pending"]["count"], self.lead()["pending"]["count"])

	def test_the_oldest_waiting_task_is_told_in_clock_hours(self):
		frappe.db.set_value(TASK, self.handed_in, "last_submitted_at", datetime(2026, 3, 1, 8))
		with patch.object(design_overview, "now_datetime", return_value=datetime(2026, 3, 2, 10)):
			pending = self.lead()["pending"]
		self.assertEqual(pending["oldest_at"], datetime(2026, 3, 1, 8))
		self.assertEqual(pending["oldest_hours"], 26.0)
		# Nothing waits: no oldest.
		for name in frappe.get_all(TASK, filters={"status": "submitted"}, pluck="name"):
			frappe.db.set_value(TASK, name, "status", "todo")
		pending = self.lead()["pending"]
		self.assertEqual((pending["count"], pending["oldest_at"], pending["oldest_hours"]), (0, None, None))

	def test_the_done_tasks_per_day_and_per_week_of_the_month(self):
		for day in (1, 2, 2, 31):
			self.decided(at_=at(day, 9))
		self.decided(at_=datetime(2026, 2, 28, 9))
		self.decided(at_=datetime(2026, 4, 1, 9))
		with patch.object(design_overview, "now_datetime", return_value=datetime(2026, 4, 10)):
			shown = self.lead()["throughput"]
		days = {row["day"]: row["n"] for row in shown["days"]}
		self.assertEqual(
			(len(days), days["2026-03-01"], days["2026-03-02"], days["2026-03-31"]), (31, 1, 2, 1)
		)
		self.assertEqual(shown["total"], 4)
		# March 1 is a Sunday, March 31 a Tuesday: the month cuts the first and the last week.
		self.assertEqual(
			[(w["week_start"], w["n"], w["partial"]) for w in shown["weeks"]],
			[
				("2026-02-23", 1, True),
				("2026-03-02", 2, False),
				("2026-03-09", 0, False),
				("2026-03-16", 0, False),
				("2026-03-23", 0, False),
				("2026-03-30", 1, True),
			],
		)
		self.assertEqual(shown["per_day"], round(4 / 31, 1))

	def test_a_person_who_sees_some_stores_counts_only_those(self):
		self.decided()
		self.decided(store="XYZ", wait=30, decision="returned")
		self.assertEqual(self.lead(LEAD)["review"]["decided"], 2)
		self.assertEqual(self.lead(LIMITED_LEAD_2)["review"]["decided"], 1)
		self.assertEqual(self.lead(LEAD, design_store="XYZ")["review"]["decided"], 1)
		self.assertEqual(self.lead(LIMITED_LEAD_2, design_store="XYZ")["review"]["decided"], 0)

	def test_a_screen_counts_only_its_own_tasks_and_the_board_lists_its_waiting_ones(self):
		frappe.db.set_value(STORE, "XYZ", "internal", 1)
		self.decided()
		self.decided(store="XYZ")
		clip = self.decided()
		frappe.db.set_value(TASK, clip, "work_type", "video")
		frappe.db.set_value(TASK, self.handed_in, "work_type", "video")
		for scope, decided in (("templates", 1), ("internal", 1), ("video", 1), ("order", 0)):
			with self.subTest(scope=scope):
				answer = self.lead(scope=scope)
				self.assertEqual(answer["review"]["decided"], decided)
				self.assertEqual(
					answer["pending"]["count"], len(self.cards(LEAD, {"scope": scope})["submitted"])
				)
		self.assertEqual(self.lead(scope="video")["pending"]["count"], 1)
		self.assertEqual(self.lead(scope="")["review"]["decided"], 3)
		self.assertRaises(
			frappe.ValidationError, self.as_user, LEAD, design_overview.lead_stats, scope="nope"
		)

	def test_the_filters_narrow_the_figures_and_a_wrong_one_is_refused(self):
		self.decided()
		self.assertEqual(self.lead(work_type="video")["review"]["decided"], 0)
		self.assertEqual(self.lead(work_type="design")["review"]["decided"], 1)
		for bad in ({"month": "2026-13"}, {"work_type": "x"}):
			with self.subTest(bad=bad):
				self.assertRaises(
					frappe.ValidationError, self.as_user, LEAD, design_overview.lead_stats, **bad
				)
		self.assertRaises(
			frappe.FrappeTypeError, self.as_user, LEAD, design_overview.lead_stats, design_store=["ABC"]
		)
		# A month with nothing decided answers zeros and no rate, not an error.
		empty = self.lead(month="2020-01")
		self.assertEqual(empty["review"]["decided"], 0)
		self.assertIsNone(empty["review"]["avg_hours"])
		self.assertIsNone(empty["returns"]["total"]["rate"])
		self.assertEqual(empty["returns"]["by_kind"], [])
