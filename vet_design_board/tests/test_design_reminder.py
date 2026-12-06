"""The reminder of a designer's due work: when it runs, whose tasks it lists, that a designer is reminded once per slot,
and what it sends through the egress guard (`requests.request` is replaced by a recorder, below `http.request`)."""

import json
from datetime import datetime
from unittest.mock import patch

import frappe

from vet_erp import hooks
from vet_erp.core import design_lark_card
from vet_erp.vet_connect import shadow
from vet_erp.vet_design import design_lark, design_reminder, design_task
from vet_erp.vet_design.design_board_setup import TASK
from vet_erp.vet_design.tests.design_board_testing import DRAWER, SELLER_A
from vet_erp.vet_design.tests.test_design_lark import HOST, TENANT_TOKEN, LarkCase, answer
from vet_erp.vet_design.tests.test_design_task_flow import DRAWER_2
from vet_erp.vet_supplier.tests.helpers import set_conf

# A Tuesday. The week after has its own days: Saturday 12/12 and Sunday 12/13.
TUESDAY_14 = datetime(2026, 12, 8, 14, 0)
BELL = "Task thiết kế cần làm"
USER_URL = design_lark.API + design_lark.USER_MESSAGE_PATH


def at(day: int, hour: int) -> datetime:
	return datetime(2026, 12, day, hour, 0)


class ReminderCase(LarkCase):
	def setUp(self):
		super().setUp()
		patcher = patch("vet_erp.vet_design.design_reminder.get_url", side_effect=lambda path: HOST + path)
		patcher.start()
		self.addCleanup(patcher.stop)
		self.configure(test_chats=[DRAWER, DRAWER_2])
		self.addCleanup(self.forget_claims)
		self.forget_claims()

	def forget_claims(self):
		for day in range(7, 14):
			for hour in (9, 14):
				for user in (DRAWER, DRAWER_2):
					frappe.cache.delete_value(
						f"{design_reminder.CLAIM_PREFIX}{at(day, hour):%Y-%m-%d-%H}:{user}"
					)

	def late(self, designer=DRAWER, deadline="2026-12-07 10:00:00", **values) -> str:
		return self.new(designer=designer, deadline=deadline, **values)["task"]

	def replies_for(self, cards: int) -> None:
		self.replies = [answer(200, {"code": 0, "tenant_access_token": TENANT_TOKEN})] + [
			answer(200, {"code": 0}) for _ in range(cards)
		]

	def cards(self) -> list[tuple[str, dict]]:
		"""(receive_id, card) of each message sent."""
		found = []
		for _method, url, kwargs in self.calls:
			if url == USER_URL:
				body = json.loads(kwargs["data"])
				found.append((body["receive_id"], json.loads(body["content"])))
		return found

	def bells(self, user=DRAWER) -> list[str]:
		return frappe.get_all(
			"Notification Log",
			filters={"for_user": user, "document_type": TASK, "subject": ["like", f"{BELL}%"]},
			order_by="creation asc",
			pluck="subject",
		)

	def run_job(self, now) -> None:
		design_reminder.run(now)


class TestSlots(ReminderCase):
	def test_a_weekday_has_two_slots_and_a_saturday_one(self):
		for day in range(7, 12):
			for hour in (9, 14):
				self.assertEqual(design_reminder.slot_of(at(day, hour)), f"2026-12-{day:02d}-{hour:02d}")
		self.assertEqual(design_reminder.slot_of(at(12, 9)), "2026-12-12-09")

	def test_no_other_hour_is_a_slot_and_a_saturday_afternoon_and_a_sunday_have_none(self):
		self.assertEqual(
			[design_reminder.slot_of(at(8, hour)) for hour in (0, 8, 10, 13, 15, 23)], [None] * 6
		)
		self.assertIsNone(design_reminder.slot_of(at(12, 14)))
		self.assertIsNone(design_reminder.slot_of(at(13, 9)))
		self.assertIsNone(design_reminder.slot_of(at(13, 14)))

	def test_the_scheduler_runs_the_job_at_those_hours_and_never_on_a_sunday(self):
		crons = [
			cron for cron, jobs in hooks.scheduler_events["cron"].items() if "design_reminder" in str(jobs)
		]
		self.assertEqual(crons, ["0 9,14 * * 1-6"])
		self.assertIn("vet_erp.vet_design.design_reminder.run", hooks.scheduler_events["cron"][crons[0]])

	def test_a_weekday_afternoon_sends_and_a_saturday_afternoon_and_a_sunday_send_nothing(self):
		self.late()
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		self.assertEqual([receive for receive, _card in self.cards()], [DRAWER])
		self.assertEqual(len(self.bells()), 1)
		self.calls.clear()
		for now in (at(12, 14), at(13, 9), at(13, 14)):
			with self.subTest(now=now):
				self.run_job(now)
				self.assertEqual(self.calls, [])
		self.assertEqual(len(self.bells()), 1)


class TestSelection(ReminderCase):
	def test_only_open_tasks_of_that_designer_that_are_late_or_due_today_are_listed(self):
		overdue = self.late()
		earlier_today = self.late(deadline="2026-12-08 11:00:00")
		later_today = self.late(deadline="2026-12-08 17:30:00")
		working = self.late(deadline="2026-12-06 10:00:00")
		self.as_user(DRAWER, design_task.claim, working, "todo")
		submitted = self.submitted(deadline="2026-12-07 08:00:00")
		other = self.late(designer=DRAWER_2)
		for deadline, setup in (
			("2026-12-09 09:00:00", None),
			(None, None),
			("2026-12-07 10:00:00", lambda t: self.as_user(SELLER_A, design_task.pause, t, "todo", "Chờ")),
			("2026-12-07 10:00:00", lambda t: self.as_user(SELLER_A, design_task.void, t, "todo", "Huỷ")),
		):
			task = self.new(designer=DRAWER, deadline=deadline)["task"]
			if setup:
				setup(task)
		self.done_task(deadline="2026-12-07 10:00:00")
		self.new(deadline="2026-12-07 10:00:00")  # nobody's
		legacy = self.legacy_task()
		frappe.db.set_value(TASK, legacy, {"designer": DRAWER, "deadline": "2026-12-07 10:00:00"})

		found = design_reminder.due_tasks(TUESDAY_14)
		names = {
			user: {kind: [task.name for task in tasks] for kind, tasks in kinds.items()}
			for user, kinds in found.items()
		}
		self.assertEqual(
			names,
			{
				DRAWER: {
					design_lark_card.OVERDUE: [working, submitted, overdue, earlier_today],
					design_lark_card.TODAY: [later_today],
				},
				DRAWER_2: {design_lark_card.OVERDUE: [other], design_lark_card.TODAY: []},
			},
		)

	def test_a_designer_with_nothing_due_gets_nothing(self):
		self.late(deadline="2026-12-09 09:00:00")
		self.late(designer=DRAWER_2, deadline=None)
		self.run_job(TUESDAY_14)
		self.assertEqual(self.calls, [])
		self.assertEqual((self.bells(), self.bells(DRAWER_2)), ([], []))

	def test_each_designer_gets_their_own_card_and_a_disabled_one_none(self):
		self.late()
		self.late(designer=DRAWER_2)
		self.replies_for(1)
		frappe.db.set_value("User", DRAWER_2, "enabled", 0)
		self.run_job(TUESDAY_14)
		self.assertEqual([receive for receive, _card in self.cards()], [DRAWER])
		self.assertEqual(self.bells(DRAWER_2), [])


class TestOnce(ReminderCase):
	def test_a_second_run_of_the_same_slot_sends_nothing_more(self):
		self.late()
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		self.run_job(TUESDAY_14)
		self.assertEqual(len(self.cards()), 1)
		self.assertEqual(len(self.bells()), 1)

	def test_the_next_slot_and_the_next_day_remind_again(self):
		self.late()
		self.replies_for(3)
		for now in (at(8, 9), at(8, 14), at(9, 9)):
			self.run_job(now)
		self.assertEqual(len(self.cards()), 3)
		self.assertEqual(len(self.bells()), 3)

	def test_a_retry_after_a_failed_card_does_not_send_it_again(self):
		self.late()
		self.replies = [answer(200, {"code": 0, "tenant_access_token": TENANT_TOKEN}), answer(500, {})]
		self.run_job(TUESDAY_14)
		self.assertEqual(
			[e["title"] for e in self.errors],
			["design lark reminder 2026-12-08-14 not sent: HTTP 500 code None"],
		)
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		self.assertEqual(len(self.cards()), 1)
		self.assertEqual(len(self.bells()), 1)


class TestCard(ReminderCase):
	def test_the_card_holds_the_sku_the_deadline_and_the_links_and_no_text_of_the_task(self):
		overdue = self.late(theme="chu-de-rieng-tu", request_text="yeu-cau-rieng-tu")
		today = self.late(deadline="2026-12-08 17:30:00")
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		((_receive, card),) = self.cards()

		def sku_of(name):
			return frappe.db.get_value(TASK, name, "sku")

		lines = [e["text"]["content"] for e in card["body"]["elements"] if e["tag"] == "div"]
		self.assertEqual(
			lines,
			[
				"Quá hạn: 1 task",
				f"{sku_of(overdue)} · Hạn 07/12/2026 (trễ 2 ngày)",
				"Đến hạn hôm nay: 1 task",
				f"{sku_of(today)} · Hạn hôm nay 17:30",
			],
		)
		buttons = [e["behaviors"][0]["default_url"] for e in card["body"]["elements"] if e["tag"] == "button"]
		self.assertEqual(
			buttons,
			[f"{HOST}/workspace/design/board?mine=1&due={due}" for due in ("overdue", "today")],
		)
		everything = json.dumps(card, ensure_ascii=False)
		for text in ("chu-de-rieng-tu", "yeu-cau-rieng-tu", DRAWER):
			self.assertNotIn(text, everything)

	def test_the_bell_says_how_many_and_opens_the_first_task(self):
		self.late()
		self.late(deadline="2026-12-08 17:30:00")
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		self.assertEqual(self.bells(), [f"{BELL}: 1 quá hạn, 1 đến hạn hôm nay"])


class TestGuards(ReminderCase):
	def test_the_kill_switch_stops_the_card_and_the_bell_stays(self):
		self.late()
		with patch.object(shadow, "kill_switch_on", return_value=True):
			self.run_job(TUESDAY_14)
		self.assertEqual(self.calls, [])
		self.assertEqual(len(self.bells()), 1)

	def test_without_the_bot_there_is_only_the_bell(self):
		self.late()
		set_conf(self, design_lark.SECRET_REF_KEY, "")
		self.run_job(TUESDAY_14)
		self.assertEqual(self.calls, [])
		self.assertEqual(len(self.bells()), 1)

	def test_outside_production_an_address_off_the_test_list_is_refused_before_any_request(self):
		self.configure(test_chats=["someone-else@example.test"])
		self.late()
		self.run_job(TUESDAY_14)
		self.assertEqual(self.calls, [])
		self.assertEqual(
			[e["title"] for e in self.errors], ["design lark reminder 2026-12-08-14 not sent: EgressDenied"]
		)
		self.assertEqual(len(self.bells()), 1)

	def test_nothing_is_logged_that_names_a_person_or_holds_a_secret(self):
		self.late()
		self.replies = [answer(200, {"code": 99}), answer(200, {})]
		self.run_job(TUESDAY_14)
		self.assertTrue(self.errors)
		self.no_secret_logged()
		self.assertNotIn(DRAWER, json.dumps(self.errors))

	def test_a_designer_who_fails_does_not_stop_the_next(self):
		self.late()
		self.late(designer=DRAWER_2)
		with (
			patch.object(design_lark, "send_to_user", side_effect=[RuntimeError("boom"), None]) as send,
			patch.object(design_reminder, "log_error_without_locals") as log,
		):
			self.run_job(TUESDAY_14)
		self.assertEqual(send.call_count, 2)
		self.assertEqual(
			[c.args[0] for c in log.call_args_list], ["design reminder 2026-12-08-14 not sent: RuntimeError"]
		)
