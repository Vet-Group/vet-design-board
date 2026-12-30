"""Who may claim a design task by its work type: a general design task nobody was given waits for the Creative Lead,
who hears of it in the bell; an order or video task nobody holds is any designer's; an order task nobody claims for four
hours reaches the bell of the Creative Leads once."""

from datetime import datetime, timedelta
from unittest.mock import patch

import frappe
from redis.exceptions import RedisError
from vet_erp.contract import testing

from vet_design_board import design_reminder, design_task
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import CREATIVE_LEAD, EVENT, TASK, TASK_WRITE, writing
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import (
	CHANNEL_A,
	CHANNEL_B,
	DRAWER,
	LEAD,
	LEAD_SELLER,
	SELLER_A,
)
from vet_design_board.tests.test_design_lark import LarkCase
from vet_design_board.tests.test_design_order import OrderTaskCase
from vet_design_board.tests.test_design_reminder import ReminderCase, at
from vet_design_board.tests.test_design_task_flow import DRAWER_2, VIDEO, TaskCase

# A Creative Lead who reads the stores of channel A only.
LIMITED_LEAD = testing.email("desboard-claim-limited-lead")
WAITING = "Chờ giao việc"
UNCLAIMED = "Task trả đơn chưa ai nhận quá 4 giờ"
# A Tuesday inside the hours of the order nudge.
TUESDAY_10 = datetime(2026, 12, 8, 10, 0)


class TestClaim(TaskCase):
	def test_a_general_design_task_nobody_was_given_waits_for_the_lead(self):
		task = self.new()["task"]
		with self.assertRaisesRegex(frappe.ValidationError, "chờ Creative Lead giao việc"):
			self.as_user(DRAWER, design_task.claim, task, "todo")
		self.assertEqual((self.field(task, "status"), self.field(task, "designer")), ("todo", None))
		self.as_user(LEAD, design_task.assign, task, DRAWER, "todo")
		self.assertEqual(self.as_user(DRAWER, design_task.claim, task, "todo"), "in_progress")

	def test_a_video_task_nobody_holds_is_any_designers(self):
		task = self.new(**VIDEO)["task"]
		self.assertEqual(self.as_user(DRAWER_2, design_task.claim, task, "todo"), "in_progress")
		self.assertEqual(self.field(task, "designer"), DRAWER_2)

	def test_the_card_and_the_sheet_say_the_same_as_the_claim(self):
		waiting = self.new()["task"]
		given = self.new(designer=DRAWER)["task"]
		video = self.new(**VIDEO)["task"]
		cases = (
			(DRAWER, {waiting: False, given: True, video: True}),
			(DRAWER_2, {waiting: False, given: False, video: True}),
			# No `design.task.work`: nothing to claim.
			(SELLER_A, {waiting: False, given: False, video: False}),
		)
		for user, expected in cases:
			with self.subTest(user=user):
				rows = self.as_user(user, design_board.rows, {}, 0, 100)["rows"]
				self.assertEqual({row.name: row.claimable for row in rows if row.name in expected}, expected)
				grid = self.as_user(user, design_board.grid, None)["rows"]
				self.assertEqual({row.name: row.claimable for row in grid if row.name in expected}, expected)
		reason = self.as_user(DRAWER, design_board.task, waiting)["actions"]["claim"]
		self.assertEqual(reason, {"allowed": False, "reason": flow.WAITS_FOR_LEAD})
		self.assertTrue(self.as_user(DRAWER, design_board.task, video)["actions"]["claim"]["allowed"])


class TestWaitingBell(TaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		testing.make_user(LIMITED_LEAD, (CREATIVE_LEAD,))
		frappe.get_doc(
			{
				"doctype": "User Permission",
				"user": LIMITED_LEAD,
				"allow": "VET Channel Store",
				"for_value": CHANNEL_A,
			}
		).insert(ignore_permissions=True)

	def bells(self, user: str, task: str) -> list[str]:
		return frappe.get_all(
			"Notification Log",
			filters={"for_user": user, "document_type": TASK, "document_name": task},
			pluck="subject",
		)

	def test_each_lead_who_reads_the_store_hears_of_a_task_with_no_designer_once(self):
		self.store("XYZ", CHANNEL_B)
		task = self.new(user=LEAD_SELLER, design_store="XYZ")["task"]
		sku = self.field(task, "sku")
		self.assertEqual(self.bells(LEAD, task), [f"{WAITING}: {sku}"])
		# The lead who made it is not told, and the one of channel A does not read the store of channel B.
		self.assertEqual(self.bells(LEAD_SELLER, task), [])
		self.assertEqual(self.bells(LIMITED_LEAD, task), [])
		mine = self.new()["task"]
		self.assertEqual(self.bells(LIMITED_LEAD, mine), [f"{WAITING}: {self.field(mine, 'sku')}"])

	def test_a_task_with_a_designer_or_any_designers_task_tells_no_lead(self):
		given = self.new(designer=DRAWER)["task"]
		video = self.new(**VIDEO)["task"]
		for task in (given, video):
			self.assertEqual(self.bells(LEAD, task), [])
		self.assertEqual(self.bells(DRAWER, given), [f"Được giao việc: {self.field(given, 'sku')}"])


class TestWaitingCard(LarkCase):
	def test_no_designers_group_card_for_a_task_the_lead_gives_out(self):
		self.configure()
		self.assertEqual(self.queued(lambda: self.new()), [])
		created = []
		jobs = self.queued(lambda: created.append(self.new(**VIDEO)["task"]))
		self.assertEqual([(job["task"], job["kind"]) for job in jobs], [(created[0], "created")])


class TestLeadQueue(ReminderCase):
	def setUp(self):
		super().setUp()
		for day, hour in ((8, 9), (8, 14), (9, 9)):
			self.addCleanup(
				frappe.cache.delete_value,
				f"{design_reminder.CLAIM_PREFIX}{at(day, hour):%Y-%m-%d-%H}:queue:{LEAD}",
			)

	def queue_bells(self) -> list[str]:
		return frappe.get_all(
			"Notification Log",
			filters={
				"for_user": LEAD,
				"document_type": TASK,
				"subject": ["like", f"{design_reminder.QUEUE_BELL}%"],
			},
			order_by="creation asc",
			pluck="subject",
		)

	def test_the_morning_run_tells_each_lead_how_many_design_tasks_wait_to_be_given_out(self):
		oldest = self.new()["task"]
		frappe.db.set_value(TASK, oldest, "requested_at", at(1, 7), update_modified=False)
		self.new()
		self.new(designer=DRAWER)
		self.new(**VIDEO)
		self.run_job(at(8, 9))
		self.run_job(at(8, 9))
		self.run_job(at(8, 14))
		self.assertEqual(self.queue_bells(), [f"{design_reminder.QUEUE_BELL}: 2"])
		opened = frappe.get_all(
			"Notification Log",
			filters={"for_user": LEAD, "subject": ["like", f"{design_reminder.QUEUE_BELL}%"]},
			pluck="document_name",
		)
		self.assertEqual(opened, [oldest])
		self.run_job(at(9, 9))
		self.assertEqual(len(self.queue_bells()), 2)


class TestUnclaimedOrders(OrderTaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		testing.make_user(LEAD, (CREATIVE_LEAD,))

	def asked(self, hours: float) -> str:
		"""The order task of the line, asked for `hours` before Tuesday 10:00."""
		task = self.open()["task"]
		self.age(task, hours)
		self.addCleanup(frappe.cache.delete_value, f"{design_reminder.CLAIM_PREFIX}unclaimed:{task}")
		return task

	def age(self, task: str, hours: float) -> None:
		frappe.db.set_value(
			TASK, task, "requested_at", TUESDAY_10 - timedelta(hours=hours), update_modified=False
		)

	def nudges(self) -> list[str]:
		return frappe.get_all(
			"Notification Log",
			filters={"for_user": LEAD, "document_type": TASK, "subject": ["like", f"{UNCLAIMED}%"]},
			pluck="subject",
		)

	def test_a_task_nobody_claimed_for_four_hours_is_told_once(self):
		task = self.asked(4 + 1 / 60)
		for _run in range(3):
			design_reminder.unclaimed_orders(TUESDAY_10)
		self.assertEqual(self.nudges(), [f"{UNCLAIMED}: 1"])
		opened = frappe.get_all(
			"Notification Log",
			filters={"for_user": LEAD, "subject": ["like", f"{UNCLAIMED}%"]},
			pluck="document_name",
		)
		self.assertEqual(opened, [task])

	def test_a_young_or_claimed_task_and_the_hours_off_tell_nothing(self):
		task = self.asked(4 - 1 / 60)
		design_reminder.unclaimed_orders(TUESDAY_10)
		self.age(task, 5)
		frappe.db.set_value(TASK, task, {"designer": DRAWER, "status": "in_progress"})
		design_reminder.unclaimed_orders(TUESDAY_10)
		self.assertEqual(self.nudges(), [])
		frappe.db.set_value(TASK, task, {"designer": None, "status": "todo"})
		# A quarter past six, seven in the morning and a Sunday are off the hours; the task is told at the next run
		# inside, six in the evening itself included.
		for off in (
			TUESDAY_10.replace(hour=18, minute=15),
			TUESDAY_10.replace(hour=7),
			datetime(2026, 12, 13, 10, 0),
		):
			design_reminder.unclaimed_orders(off)
		self.assertEqual(self.nudges(), [])
		design_reminder.unclaimed_orders(TUESDAY_10.replace(hour=18))
		self.assertEqual(self.nudges(), [f"{UNCLAIMED}: 1"])

	def test_the_wait_counts_again_from_a_give_back(self):
		task = self.asked(5)
		self.as_user(DRAWER, design_task.claim, task, "todo", self.category)
		self.as_user(DRAWER, design_task.unclaim, task, "in_progress")
		given_back = frappe.get_all(EVENT, filters={"parent": task, "event": "unclaimed"}, pluck="name")[0]
		frappe.db.set_value(EVENT, given_back, "at", TUESDAY_10 - timedelta(hours=1), update_modified=False)
		design_reminder.unclaimed_orders(TUESDAY_10)
		self.assertEqual(self.nudges(), [])
		design_reminder.unclaimed_orders(TUESDAY_10 + timedelta(hours=3, minutes=15))
		self.assertEqual(self.nudges(), [f"{UNCLAIMED}: 1"])

	def test_a_task_no_lead_reads_waits_for_one_instead_of_being_counted(self):
		self.asked(5)
		with patch.object(design_reminder, "_leads", return_value=[]):
			design_reminder.unclaimed_orders(TUESDAY_10)
		design_reminder.unclaimed_orders(TUESDAY_10)
		self.assertEqual(self.nudges(), [f"{UNCLAIMED}: 1"])

	def test_a_cache_that_cannot_be_reached_stops_the_run_with_one_log(self):
		task = self.asked(5)
		# A second waiting task, so that a log per task would show.
		twin = frappe.copy_doc(frappe.get_doc(TASK, task))
		twin.order_key = None
		with writing(TASK_WRITE):
			twin.insert(ignore_permissions=True)
		self.age(twin.name, 5)
		write = frappe.cache.set

		def claims_fail(*args, **kwargs):
			# Only the claim: the permission check of vet_erp writes a 60-second cache of its own, which may expire here.
			if kwargs.get("nx"):
				raise RedisError("down")
			return write(*args, **kwargs)

		with (
			patch.object(frappe.cache, "set", side_effect=claims_fail),
			patch.object(design_reminder, "log_error_without_locals") as logged,
		):
			design_reminder.unclaimed_orders(TUESDAY_10)
		self.assertEqual(logged.call_count, 1)
		self.assertEqual(self.nudges(), [])


class TestHook(TaskCase):
	def test_the_order_nudge_runs_every_quarter_hour(self):
		cron = frappe.get_hooks("scheduler_events")["cron"]
		self.assertIn("vet_design_board.design_reminder.unclaimed_orders", cron["*/15 * * * *"])
