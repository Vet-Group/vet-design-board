"""The reminder of due design work: when it runs, whose tasks it lists, that each designer is told once per slot in the
bell and each designers group gets one card per slot, and what it sends through the egress guard (`requests.request` is
replaced by a recorder, below `http.request`)."""

import json
from datetime import datetime
from unittest.mock import patch

import frappe
from vet_erp.contract import egress, notices
from vet_erp.contract.testing import set_conf

from vet_design_board import design_lark, design_reminder, design_task, hooks
from vet_design_board.core import design_lark_card
from vet_design_board.design_board_setup import STORE, TASK
from vet_design_board.tests.design_board_testing import DRAWER, SELLER_A
from vet_design_board.tests.test_design_lark import (
	HOST,
	NEW_CHAT,
	TENANT_TOKEN,
	LarkCase,
	answer,
)
from vet_design_board.tests.test_design_task_flow import DRAWER_2

# A Tuesday. The week after has its own days: Saturday 12/12 and Sunday 12/13.
TUESDAY_14 = datetime(2026, 12, 8, 14, 0)
BELL = "Task thiết kế cần làm"
OTHER_CHAT = "oc_otherstore"
MESSAGE_URL = design_lark.API + design_lark.MESSAGE_PATH


def at(day: int, hour: int) -> datetime:
	return datetime(2026, 12, day, hour, 0)


class ReminderCase(LarkCase):
	def setUp(self):
		super().setUp()
		patcher = patch("vet_design_board.design_reminder.get_url", side_effect=lambda path: HOST + path)
		patcher.start()
		self.addCleanup(patcher.stop)
		# The test users are named after their e-mail address, which the card never shows.
		frappe.db.set_value("User", DRAWER, "full_name", "Trần An")
		frappe.db.set_value("User", DRAWER_2, "full_name", "Lê Bình")
		self.configure(test_chats=[NEW_CHAT, OTHER_CHAT])
		self.addCleanup(self.forget_claims)
		self.forget_claims()

	def forget_claims(self):
		for day in range(7, 14):
			for hour in (9, 14):
				for who in (DRAWER, DRAWER_2, NEW_CHAT, OTHER_CHAT):
					frappe.cache.delete_value(
						f"{design_reminder.CLAIM_PREFIX}{at(day, hour):%Y-%m-%d-%H}:{who}"
					)

	def new(self, *args, **values) -> dict:
		# The fixed deadlines here are past by now, which `design_task._brief` refuses: make the tasks before them.
		with patch.object(design_task, "now_datetime", return_value=datetime(2026, 12, 1, 8, 0)):
			return super().new(*args, **values)

	def late(self, designer=DRAWER, deadline="2026-12-07 10:00:00", **values) -> str:
		return self.new(designer=designer, deadline=deadline, **values)["task"]

	def replies_for(self, cards: int) -> None:
		self.replies = [answer(200, {"code": 0, "tenant_access_token": TENANT_TOKEN})] + [
			answer(200, {"code": 0}) for _ in range(cards)
		]

	def cards(self) -> list[tuple[str, dict]]:
		"""(chat, card) of each message sent."""
		found = []
		for _method, url, kwargs in self.calls:
			if url == MESSAGE_URL:
				body = json.loads(kwargs["data"])
				found.append((body["receive_id"], json.loads(body["content"])))
		return found

	def lines(self, card: dict) -> list[str]:
		return [e["text"]["content"] for e in card["body"]["elements"] if e["tag"] == "div"]

	def name_of(self, user: str) -> str:
		return frappe.db.get_value("User", user, "full_name")

	def sku_of(self, task: str) -> str:
		return frappe.db.get_value(TASK, task, "sku")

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

	def test_a_run_off_the_slots_says_so_in_the_log_and_sends_nothing(self):
		self.late()
		with patch.object(frappe, "logger") as logger:
			self.run_job(at(8, 10))
		logger.assert_called_with("vet_design")
		self.assertIn("outside a reminder slot", logger.return_value.info.call_args.args[0])
		self.assertEqual((self.calls, self.bells()), ([], []))

	def test_the_scheduler_runs_the_job_at_those_hours_and_never_on_a_sunday(self):
		crons = [
			cron
			for cron, jobs in hooks.scheduler_events["cron"].items()
			if "design_reminder.run" in str(jobs)
		]
		self.assertEqual(crons, ["0 9,14 * * 1-6"])
		self.assertIn("vet_design_board.design_reminder.run", hooks.scheduler_events["cron"][crons[0]])

	def test_a_weekday_afternoon_sends_and_a_saturday_afternoon_and_a_sunday_send_nothing(self):
		self.late()
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		self.assertEqual([chat for chat, _card in self.cards()], [NEW_CHAT])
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
		self.submitted(deadline="2026-12-07 08:00:00")  # waits on the requester: not listed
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
					design_lark_card.OVERDUE: [working, overdue, earlier_today],
					design_lark_card.TODAY: [later_today],
				},
				DRAWER_2: {design_lark_card.OVERDUE: [other], design_lark_card.TODAY: []},
			},
		)

	def test_a_task_handed_in_waits_on_the_requester_and_is_never_reminded(self):
		self.submitted(deadline="2026-12-07 08:00:00")
		self.run_job(TUESDAY_14)
		self.assertNotIn(DRAWER, design_reminder.due_tasks(TUESDAY_14))
		self.assertEqual(self.calls, [])
		self.assertEqual(self.bells(), [])

	def test_a_task_its_designer_paused_is_reminded_again_once_taken_up(self):
		task = self.late()
		self.as_user(DRAWER, design_task.pause, task, "todo", "Chờ ảnh")
		self.assertNotIn(DRAWER, design_reminder.due_tasks(TUESDAY_14))
		self.as_user(DRAWER, design_task.resume, task)
		late = design_reminder.due_tasks(TUESDAY_14)[DRAWER][design_lark_card.OVERDUE]
		self.assertEqual([row.name for row in late], [task])

	def test_a_designer_with_nothing_due_gets_nothing(self):
		self.late(deadline="2026-12-09 09:00:00")
		self.late(designer=DRAWER_2, deadline=None)
		self.run_job(TUESDAY_14)
		self.assertEqual(self.calls, [])
		self.assertEqual((self.bells(), self.bells(DRAWER_2)), ([], []))

	def test_a_disabled_designer_is_neither_notified_nor_named_on_the_card(self):
		self.late()
		self.late(designer=DRAWER_2)
		self.replies_for(1)
		frappe.db.set_value("User", DRAWER_2, "enabled", 0)
		self.run_job(TUESDAY_14)
		self.assertEqual(self.bells(DRAWER_2), [])
		((_chat, card),) = self.cards()
		self.assertEqual(len(self.bells()), 1)
		self.assertNotIn(self.name_of(DRAWER_2), json.dumps(card, ensure_ascii=False))


class TestCard(ReminderCase):
	def test_one_card_to_the_designers_group_lists_each_designer_with_counts_and_a_few_tasks(self):
		overdue = self.late(theme="chu-de-rieng-tu", request_text="yeu-cau-rieng-tu")
		today = self.late(deadline="2026-12-08 17:30:00")
		other = self.late(designer=DRAWER_2)
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		((chat, card),) = self.cards()
		self.assertEqual(chat, NEW_CHAT)
		first, second = sorted(
			[
				(
					self.name_of(DRAWER),
					[
						f"{self.name_of(DRAWER)}: 1 quá hạn, 1 đến hạn hôm nay",
						f"{self.sku_of(overdue)} · Hạn 07/12/2026 (trễ 2 ngày)",
						f"{self.sku_of(today)} · Hạn hôm nay 17:30",
					],
				),
				(
					self.name_of(DRAWER_2),
					[
						f"{self.name_of(DRAWER_2)}: 1 quá hạn",
						f"{self.sku_of(other)} · Hạn 07/12/2026 (trễ 2 ngày)",
					],
				),
			]
		)
		self.assertEqual(self.lines(card), [*first[1], *second[1]])
		buttons = [e["behaviors"][0]["default_url"] for e in card["body"]["elements"] if e["tag"] == "button"]
		self.assertEqual(
			buttons, [f"{HOST}/workspace/design/board?legacy=0&due={due}" for due in ("overdue", "today")]
		)
		everything = json.dumps(card, ensure_ascii=False)
		for text in ("chu-de-rieng-tu", "yeu-cau-rieng-tu", DRAWER, DRAWER_2):
			self.assertNotIn(text, everything)

	def test_a_designer_with_many_tasks_shows_a_few_and_the_count_of_the_rest(self):
		tasks = [self.late(deadline=f"2026-12-07 0{n}:00:00") for n in range(1, 6)]
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		((_chat, card),) = self.cards()
		self.assertEqual(
			self.lines(card),
			[
				f"{self.name_of(DRAWER)}: 5 quá hạn",
				*(
					f"{self.sku_of(task)} · Hạn 07/12/2026 (trễ 2 ngày)"
					for task in tasks[: design_lark_card.REMINDER_TASKS]
				),
				"và 2 task khác",
			],
		)

	def test_a_designer_without_a_name_is_not_shown_by_e_mail_address(self):
		self.late()
		frappe.db.set_value("User", DRAWER, "full_name", None)
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		((_chat, card),) = self.cards()
		self.assertTrue(self.lines(card)[0].startswith(f"{design_lark.NO_NAME}: "))
		self.assertNotIn(DRAWER, json.dumps(card, ensure_ascii=False))

	def test_a_name_made_from_the_e_mail_address_is_never_shown(self):
		local = DRAWER.split("@")[0]
		for name in (local.upper(), f"  {local} ", DRAWER, "Ann@work", ""):
			with self.subTest(name=name):
				user = frappe._dict(full_name=name, email=DRAWER, name=DRAWER)
				self.assertEqual(design_lark.name_of(user), design_lark.NO_NAME)
		self.assertEqual(
			design_lark.name_of(frappe._dict(full_name="Trần An", email=DRAWER, name=DRAWER)), "Trần An"
		)

	def test_a_card_does_not_show_a_designer_by_the_local_part_of_the_e_mail(self):
		self.late()
		frappe.db.set_value("User", DRAWER, "full_name", DRAWER.split("@")[0].title())
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		((_chat, card),) = self.cards()
		self.assertTrue(self.lines(card)[0].startswith(f"{design_lark.NO_NAME}: "))
		self.assertNotIn(DRAWER.split("@")[0], json.dumps(card, ensure_ascii=False).lower())

	def test_each_store_group_gets_its_own_designers_and_stores_sharing_a_group_make_one_card(self):
		here = self.late()
		there = self.late(designer=DRAWER_2)
		self.store("XYZ", None, new_task_chat_id=OTHER_CHAT, return_chat_id="oc_returns2")
		frappe.db.set_value(TASK, there, "design_store", "XYZ")
		self.replies_for(2)
		self.run_job(TUESDAY_14)
		cards = dict(self.cards())
		self.assertEqual(sorted(cards), sorted([NEW_CHAT, OTHER_CHAT]))
		self.assertIn(self.sku_of(here), "".join(self.lines(cards[NEW_CHAT])))
		self.assertNotIn(self.sku_of(there), "".join(self.lines(cards[NEW_CHAT])))
		self.assertIn(self.sku_of(there), "".join(self.lines(cards[OTHER_CHAT])))
		# The same group for both stores: one card, with both.
		self.calls.clear()
		self.forget_claims()
		frappe.db.set_value(STORE, "XYZ", "new_task_chat_id", NEW_CHAT)
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		((chat, card),) = self.cards()
		self.assertEqual(chat, NEW_CHAT)
		text = " ".join(self.lines(card))
		for user, task in ((DRAWER, here), (DRAWER_2, there)):
			self.assertIn(f"{self.name_of(user)}:", text)
			self.assertIn(self.sku_of(task), text)

	def test_a_store_without_a_group_or_not_live_gets_no_card_and_its_designers_keep_their_bell(self):
		self.late()
		frappe.db.set_value(STORE, "ABC", "new_task_chat_id", None)
		self.run_job(TUESDAY_14)
		self.assertEqual(self.calls, [])
		self.assertEqual(len(self.bells()), 1)
		frappe.db.set_value(STORE, "ABC", {"new_task_chat_id": NEW_CHAT, "status": "legacy"})
		self.forget_claims()
		self.run_job(TUESDAY_14)
		self.assertEqual(self.calls, [])

	def test_nobody_is_messaged_by_e_mail_or_one_by_one(self):
		self.late()
		self.late(designer=DRAWER_2)
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		urls = [url for _method, url, _kwargs in self.calls]
		self.assertEqual([url for url in urls if "/im/v1/messages" in url], [MESSAGE_URL])
		self.assertFalse([url for url in urls if "email" in url])

	def test_the_bell_says_how_many_and_opens_the_first_task(self):
		self.late()
		self.late(deadline="2026-12-08 17:30:00")
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		self.assertEqual(self.bells(), [f"{BELL}: 1 quá hạn, 1 đến hạn hôm nay"])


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
		for now in (at(8, 9), at(8, 14), at(9, 9)):
			# Each run asks for its own token of the bot.
			self.replies_for(1)
			self.run_job(now)
		self.assertEqual(len(self.cards()), 3)
		self.assertEqual(len(self.bells()), 3)

	def test_a_designer_who_gets_work_later_in_a_slot_is_told_once_and_the_group_card_is_not_sent_again(self):
		self.late()
		self.replies_for(1)
		self.run_job(TUESDAY_14)
		self.late(designer=DRAWER_2)
		self.run_job(TUESDAY_14)
		self.run_job(TUESDAY_14)
		self.assertEqual(len(self.cards()), 1)
		self.assertEqual((len(self.bells()), len(self.bells(DRAWER_2))), (1, 1))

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


class TestGuards(ReminderCase):
	def test_the_kill_switch_stops_the_card_and_the_bell_stays(self):
		self.late()
		with patch.object(egress, "kill_switch_on", return_value=True):
			self.run_job(TUESDAY_14)
		self.assertEqual(self.calls, [])
		self.assertEqual(len(self.bells()), 1)

	def test_without_the_bot_there_is_only_the_bell(self):
		self.late()
		set_conf(self, design_lark.SECRET_REF_KEY, "")
		self.run_job(TUESDAY_14)
		self.assertEqual(self.calls, [])
		self.assertEqual(len(self.bells()), 1)

	def test_outside_production_a_group_off_the_test_list_is_refused_before_any_request(self):
		self.configure(test_chats=["oc_someone_else"])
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
		self.assertNotIn(NEW_CHAT, json.dumps(self.errors))

	def test_a_designer_whose_bell_fails_does_not_stop_the_next_or_the_card(self):
		self.late()
		self.late(designer=DRAWER_2)
		self.replies_for(1)
		with (
			patch.object(notices, "notify_record", side_effect=[RuntimeError("boom"), None]) as bell,
			patch.object(design_reminder, "log_error_without_locals") as log,
		):
			self.run_job(TUESDAY_14)
		self.assertEqual(bell.call_count, 2)
		self.assertEqual(len(self.cards()), 1)
		self.assertEqual(
			[c.args[0] for c in log.call_args_list], ["design reminder 2026-12-08-14 not sent: RuntimeError"]
		)
