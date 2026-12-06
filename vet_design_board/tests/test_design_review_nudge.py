"""The nudge to the Creative Leads: a task handed in more than a day ago and still waiting for a decision is counted in
one bell notice a lead a slot, never one a task, never on a Sunday, never twice in a slot, and it sends no card."""

from datetime import timedelta

import frappe

from vet_erp.vet_design import design_reminder, design_task
from vet_erp.vet_design.design_board_setup import CREATIVE_LEAD, TASK
from vet_erp.vet_design.tests.design_board_testing import DRAWER, LEAD, SELLER_A
from vet_erp.vet_design.tests.test_design_reminder import TUESDAY_14, ReminderCase, at
from vet_erp.vet_governance.tests import governance_testing as gt

LEAD_2, OFF_LEAD = (gt.email(f"desboard-{n}") for n in ("lead-2", "lead-off"))
NUDGE = "Task thiết kế chờ duyệt quá 24 giờ"


class NudgeCase(ReminderCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		gt.make_user(LEAD_2, (CREATIVE_LEAD,))
		gt.make_user(OFF_LEAD, (CREATIVE_LEAD,), enabled=0)

	def setUp(self):
		super().setUp()
		self.addCleanup(self.forget_nudges)

	def forget_nudges(self):
		for day in (8, 9, 12, 13):
			for hour in (9, 14):
				for lead in (LEAD, LEAD_2, OFF_LEAD):
					frappe.cache.delete_value(
						f"{design_reminder.CLAIM_PREFIX}{at(day, hour):%Y-%m-%d-%H}:review:{lead}"
					)

	def waiting(self, hours: float, now=TUESDAY_14) -> str:
		"""A task handed in `hours` before `now`, still waiting for the seller."""
		task = self.submitted()
		frappe.db.set_value(
			TASK, task, "last_submitted_at", now - timedelta(hours=hours), update_modified=False
		)
		return task

	def nudges(self, user=LEAD) -> list[str]:
		return frappe.get_all(
			"Notification Log",
			filters={"for_user": user, "document_type": TASK, "subject": ["like", f"{NUDGE}%"]},
			order_by="creation asc",
			pluck="subject",
		)


class TestNudge(NudgeCase):
	def test_each_lead_gets_one_grouped_notice_with_the_count_of_the_tasks_over_a_day(self):
		for hours in (25, 30, 49):
			self.waiting(hours)
		self.waiting(23)  # not a day yet
		self.run_job(TUESDAY_14)
		self.assertEqual(self.nudges(LEAD), [f"{NUDGE}: 3"])
		self.assertEqual(self.nudges(LEAD_2), [f"{NUDGE}: 3"])
		self.assertEqual(self.calls, [])  # no card

	def test_a_task_of_a_day_or_less_gives_nothing(self):
		self.waiting(24)
		self.waiting(2)
		self.run_job(TUESDAY_14)
		self.assertEqual((self.nudges(LEAD), self.nudges(LEAD_2)), ([], []))

	def test_a_second_run_in_the_same_slot_sends_nothing_and_the_next_slot_sends_again(self):
		self.waiting(25)
		self.run_job(TUESDAY_14)
		self.run_job(TUESDAY_14)
		self.assertEqual(len(self.nudges(LEAD)), 1)
		self.run_job(at(9, 9))
		self.assertEqual(self.nudges(LEAD), [f"{NUDGE}: 1", f"{NUDGE}: 1"])

	def test_a_sunday_gives_nothing(self):
		self.waiting(30, now=at(13, 9))
		self.run_job(at(13, 9))
		self.assertEqual(self.nudges(LEAD), [])

	def test_only_tasks_still_waiting_for_a_decision_count(self):
		decided = self.waiting(30)
		self.as_user(SELLER_A, design_task.approve, decided, 1)
		returned = self.waiting(30)
		self.as_user(SELLER_A, design_task.return_, returned, 1, "Sửa màu")
		working = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, working, "todo")
		frappe.db.set_value(TASK, working, "last_submitted_at", TUESDAY_14 - timedelta(hours=30))
		legacy = self.legacy_task("submitted")
		frappe.db.set_value(TASK, legacy, "last_submitted_at", TUESDAY_14 - timedelta(hours=30))
		self.run_job(TUESDAY_14)
		self.assertEqual(self.nudges(LEAD), [])

	def test_the_notice_goes_to_enabled_leads_only(self):
		self.waiting(30)
		self.run_job(TUESDAY_14)
		self.assertEqual(self.nudges(OFF_LEAD), [])
		for user in (SELLER_A, DRAWER):
			with self.subTest(user=user):
				self.assertEqual(self.nudges(user), [])

	def test_the_notice_opens_the_task_that_waits_longest(self):
		oldest = self.waiting(70)
		self.waiting(30)
		self.run_job(TUESDAY_14)
		self.assertEqual(
			frappe.get_all(
				"Notification Log",
				filters={"for_user": LEAD, "subject": ["like", f"{NUDGE}%"]},
				pluck="document_name",
			),
			[oldest],
		)
