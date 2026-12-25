"""Cards to a store's Lark groups: which moves queue one, and what the job sends through the egress guard.

`requests.request` is replaced by a recorder, below `http.request`, so the guard, the headers and the logging all run.
"""

import hashlib
import json
from unittest.mock import patch

import frappe
import redis
import requests
from frappe.utils import add_to_date, now_datetime
from rq.timeouts import JobTimeoutException
from vet_erp.contract import egress, testing
from vet_erp.contract.testing import set_conf

from vet_design_board import design_board_setup, design_lark, design_task
from vet_design_board.core import design_lark_card
from vet_design_board.design_board_setup import CATEGORY, EVENT, STORE, TASK
from vet_design_board.tests.design_board_testing import DRAWER, LEAD, SELLER_A
from vet_design_board.tests.test_design_task_flow import DRAWER_2, LINK, TaskCase

REF = "design_lark_bot"
APP_ID, SECRET_APP, TENANT_TOKEN = "cli_test_app", "app-secret-value", "t-tenant-token-value"
NEW_CHAT, RETURN_CHAT = "oc_newtasks", "oc_returns"
TRIAL_CHAT = "oc_trial"
HOST = "https://erp.example.test"


def answer(status: int, body: dict) -> requests.Response:
	response = requests.Response()
	response.status_code = status
	response._content = json.dumps(body).encode()
	return response


def lines(card: dict) -> list[str]:
	return [element["text"]["content"] for element in card["body"]["elements"]]


class LarkCase(TaskCase):
	def setUp(self):
		super().setUp()
		frappe.db.set_value(STORE, "ABC", {"new_task_chat_id": NEW_CHAT, "return_chat_id": RETURN_CHAT})
		self.calls, self.errors = [], []
		self.replies = [
			answer(200, {"code": 0, "tenant_access_token": TENANT_TOKEN}),
			answer(200, {"code": 0}),
		]
		for target, value in (
			("vet_design_board.design_lark.get_url", lambda path: HOST + path),
			("requests.request", self.record),
		):
			patcher = patch(target, side_effect=value)
			patcher.start()
			self.addCleanup(patcher.stop)
		patcher = patch.object(frappe, "log_error", side_effect=lambda **kw: self.errors.append(kw))
		patcher.start()
		self.addCleanup(patcher.stop)

	def configure(self, test_chats=(NEW_CHAT, RETURN_CHAT)):
		set_conf(
			self,
			"vet_secrets",
			{**(frappe.conf.get("vet_secrets") or {}), REF: {"app_id": APP_ID, "secret_app": SECRET_APP}},
		)
		set_conf(self, design_lark.SECRET_REF_KEY, REF)
		set_conf(self, design_lark.TEST_CHATS_KEY, list(test_chats))
		set_conf(self, "vet_env", "staging")
		testing.clear_secret_cache()
		self.addCleanup(testing.clear_secret_cache)

	def record(self, method, url, **kwargs):
		self.calls.append((method, url, kwargs))
		return self.replies.pop(0)

	def queued(self, run) -> list[dict]:
		with patch.object(frappe, "enqueue") as enqueue:
			run()
		return [call.kwargs for call in enqueue.call_args_list if call.args == (design_lark.JOB,)]

	def no_secret_logged(self):
		text = json.dumps(self.errors)
		for value in (SECRET_APP, TENANT_TOKEN):
			self.assertNotIn(value, text)


class TestQueue(LarkCase):
	def test_without_the_bot_nothing_is_queued_and_readiness_says_what_is_missing(self):
		set_conf(self, "vet_env", "staging")
		self.assertEqual(self.queued(lambda: self.new()), [])
		gaps = design_board_setup.missing()
		self.assertIn(f"Lark: Chưa cài bot Lark gửi thẻ ({design_lark.SECRET_REF_KEY}).", gaps)
		self.assertIn(f"Lark: Ngoài production chưa có nhóm Lark thử ({design_lark.TEST_CHATS_KEY}).", gaps)

	def test_a_store_without_its_two_groups_gets_no_card(self):
		self.configure()
		frappe.db.set_value(STORE, "ABC", "return_chat_id", None)
		self.assertEqual(self.queued(lambda: self.new()), [])
		self.assertIn(
			"Lark: Store ABC chưa có đủ hai nhóm Lark (task mới, thiết kế đã gửi).",
			design_board_setup.missing(),
		)

	def test_a_create_and_each_submission_queue_one_card_and_decisions_none(self):
		self.configure()
		self.assertNotIn("Lark", " ".join(design_board_setup.missing()))
		created = []
		jobs = self.queued(lambda: created.append(self.new(designer=DRAWER)["task"]))
		task = created[0]
		self.assertEqual(
			jobs,
			[
				{
					"queue": "short",
					"task": task,
					"kind": "created",
					"round_no": 0,
					"enqueue_after_commit": True,
				}
			],
		)

		def two_rounds():
			self.as_user(DRAWER, design_task.claim, task, "todo")
			self.as_user(DRAWER, design_task.submit, task, "in_progress", result_links=LINK)
			self.as_user(SELLER_A, design_task.return_, task, 1, "Sửa màu")
			self.as_user(DRAWER, design_task.submit, task, "returned", result_links=LINK)

		jobs = self.queued(two_rounds)
		self.assertEqual([(j["kind"], j["round_no"]) for j in jobs], [("submitted", 1), ("submitted", 2)])
		self.assertEqual(self.queued(lambda: self.as_user(SELLER_A, design_task.approve, task, 2)), [])
		revised = self.queued(
			lambda: self.as_user(SELLER_A, design_task.revise, task, "Thêm chữ", designer=DRAWER)
		)
		self.assertEqual([j["kind"] for j in revised], ["created"])

	def test_a_queued_card_reaches_the_job_through_the_real_enqueue(self):
		# Frappe's enqueue keeps some argument names for itself; run the job now to see what reaches it.
		self.configure()
		self.replies *= 2
		enqueue = frappe.enqueue

		def now(method, **kwargs):
			if method == design_lark.JOB:  # other jobs of the moves (pushes) are dropped
				return enqueue(method, **{**kwargs, "now": True, "enqueue_after_commit": False})

		with patch.object(frappe, "enqueue", side_effect=now):
			task = self.submitted()
		cards = [
			json.loads(json.loads(kw["data"])["content"]) for _m, url, kw in self.calls if "messages" in url
		]
		self.assertEqual(
			[card["header"]["title"]["content"] for card in cards],
			["Task thiết kế mới", "Đã gửi thiết kế, chờ Seller duyệt"],
		)
		self.assertIn("Lần: 1", lines(cards[1]))
		self.assertEqual(self.errors, [], task)

	def test_a_card_that_cannot_be_queued_is_logged_and_the_move_stands(self):
		self.configure()
		for error in (redis.exceptions.ConnectionError, frappe.exceptions.QueueOverloaded):
			with self.subTest(error=error.__name__):
				self.errors.clear()

				def refuse(method, error=error, **kwargs):
					if method == design_lark.JOB:  # the pushes of the move are dropped
						raise error

				with patch.object(frappe, "enqueue", side_effect=refuse):
					task = self.new(designer=DRAWER)["task"]
				self.assertTrue(frappe.db.exists(TASK, task))
				self.assertEqual(
					[e["title"] for e in self.errors], [f"design lark card {task} created not queued"]
				)


class TestSend(LarkCase):
	def test_the_kill_switch_sends_nothing(self):
		self.configure()
		task = self.new()["task"]
		with patch.object(egress, "kill_switch_on", return_value=True):
			design_lark.send(task, "created")
		self.assertEqual(self.calls, [])

	def test_outside_production_a_chat_off_the_test_list_is_refused_before_any_request(self):
		self.configure(test_chats=["oc_other"])
		task = self.new()["task"]
		design_lark.send(task, "created")
		self.assertEqual(self.calls, [])
		self.assertEqual(
			[e["title"] for e in self.errors], [f"design lark card {task} created not sent: EgressDenied"]
		)

	def test_a_card_goes_to_the_designers_group_with_a_token_of_the_bot(self):
		self.configure()
		task = self.new()["task"]
		design_lark.send(task, "created")
		(token_method, token_url, token), (method, url, message) = self.calls
		self.assertEqual((token_method, token_url), ("POST", design_lark.API + design_lark.TOKEN_PATH))
		self.assertEqual(json.loads(token["data"]), {"app_id": APP_ID, "app_secret": SECRET_APP})
		self.assertNotIn(SECRET_APP, repr(token["data"]))  # a traceback printing locals never shows it
		self.assertEqual((method, url), ("POST", design_lark.API + design_lark.MESSAGE_PATH))
		self.assertEqual(message["headers"]["Authorization"], f"Bearer {TENANT_TOKEN}")
		self.assertFalse(message["allow_redirects"])
		body = json.loads(message["data"])
		self.assertEqual((body["receive_id"], body["msg_type"]), (NEW_CHAT, "interactive"))
		card = json.loads(body["content"])
		self.assertEqual(card["header"]["title"]["content"], "Task thiết kế mới")
		self.assertEqual(
			card["body"]["elements"][-1]["behaviors"][0]["default_url"],
			f"{HOST}/workspace/design/board?task={task}",
		)
		self.assertEqual(self.errors, [])

	def test_a_submission_goes_to_the_store_group_with_its_round_and_the_decision(self):
		self.configure()
		task = self.submitted()
		design_lark.send(task, "submitted", 3)
		body = json.loads(self.calls[1][2]["data"])
		card = json.loads(body["content"])
		self.assertEqual(body["receive_id"], RETURN_CHAT)
		self.assertIn("Lần: 3", lines(card))
		self.assertTrue(card["body"]["elements"][-1]["behaviors"][0]["default_url"].endswith("&decide=1"))

	def test_a_lark_error_is_logged_with_the_task_event_status_and_code_only(self):
		self.configure()
		task = self.new()["task"]
		self.replies[1] = answer(200, {"code": 230002, "msg": "Bot is not in the chat"})
		design_lark.send(task, "created")
		title = f"design lark card {task} created not sent: HTTP 200 code 230002"
		self.assertEqual(self.errors, [{"title": title, "message": title}])
		self.no_secret_logged()

	def test_a_refused_token_sends_no_card(self):
		self.configure()
		task = self.new()["task"]
		self.replies[0] = answer(400, {"code": 10003, "msg": "invalid param"})
		design_lark.send(task, "created")
		self.assertEqual(len(self.calls), 1)
		self.assertEqual(
			[e["title"] for e in self.errors],
			[f"design lark card {task} created not sent: HTTP 400 code 10003"],
		)

	def test_an_unreadable_secret_sends_nothing(self):
		self.configure()
		set_conf(self, "vet_secrets", {**frappe.conf.vet_secrets, REF: "only-one-value"})
		testing.clear_secret_cache()
		task = self.new()["task"]
		design_lark.send(task, "created")
		self.assertEqual(self.calls, [])
		self.assertEqual(
			[e["title"] for e in self.errors],
			[f"design lark card {task} created not sent: SecretBackendUnavailable"],
		)
		self.no_secret_logged()


class TestDigest(LarkCase):
	def late(self, hours: float = 72, **values) -> str:
		"""A task of the store `ABC` whose deadline passed `hours` hours ago; returns its SKU."""
		task = self.new(**values)["task"]
		frappe.db.set_value(TASK, task, "deadline", add_to_date(now_datetime(), hours=-hours))
		return frappe.db.get_value(TASK, task, "sku")

	def idle(self, task: str, days: int) -> str:
		"""Make the last work on `task` `days` days old; returns its SKU."""
		frappe.db.set_value(EVENT, {"parent": task}, "at", add_to_date(now_datetime(), days=-days))
		return frappe.db.get_value(TASK, task, "sku")

	def returned(self, times: int) -> str:
		"""A task of the store `ABC` its seller sent back `times` times; returns its name."""
		task = self.new(designer=DRAWER)["task"]
		with patch.object(frappe, "enqueue"):
			self.as_user(DRAWER, design_task.claim, task, "todo")
			seen = "in_progress"
			for round_no in range(1, times + 1):
				self.as_user(DRAWER, design_task.submit, task, seen, result_links=LINK)
				self.as_user(SELLER_A, design_task.return_, task, round_no, "Sửa màu")
				seen = "returned"
		return task

	def sent(self) -> list[tuple[str, list[str]]]:
		"""(chat, lines of the card) of every card sent."""
		bodies = [json.loads(kw["data"]) for _m, url, kw in self.calls if "messages" in url]
		return [(body["receive_id"], lines(json.loads(body["content"]))) for body in bodies]

	def one_card(self) -> list[str]:
		design_lark.send_digests()
		((chat, card_lines),) = self.sent()
		self.assertEqual(chat, RETURN_CHAT)
		return card_lines

	def test_a_store_with_late_tasks_gets_one_card_with_their_skus_and_no_names(self):
		self.configure()
		first = self.late(100, request_text="Khách Nguyễn Văn A muốn chữ đỏ")
		second = self.late(3)
		on_time = self.new()["task"]
		frappe.db.set_value(TASK, on_time, "deadline", add_to_date(now_datetime(), days=3))
		no_deadline = self.new()["task"]
		self.assertIsNone(frappe.db.get_value(TASK, no_deadline, "deadline"))
		design_lark.send_digests()
		((chat, card_lines),) = self.sent()
		self.assertEqual(chat, RETURN_CHAT)
		self.assertEqual(card_lines[:2], ["Store ABC", "Quá hạn: 2 task"])
		self.assertEqual(len(card_lines), 5)  # the store, the heading, two tasks, the button
		self.assertTrue(card_lines[2].startswith(first) and "trễ 5 ngày" in card_lines[2])
		self.assertTrue(card_lines[3].startswith(second) and "trễ 1 ngày" in card_lines[3])
		for task in (on_time, no_deadline):  # not late: a deadline ahead, and no deadline at all
			self.assertNotIn(frappe.db.get_value(TASK, task, "sku"), " ".join(card_lines))
		body = json.loads(self.calls[1][2]["data"])
		card = json.loads(body["content"])
		self.assertEqual(
			card["body"]["elements"][-1]["behaviors"][0]["default_url"],
			f"{HOST}/workspace/design/board?store=ABC&legacy=0&due=overdue",
		)
		for private in (SELLER_A, DRAWER, "Nguyễn", "chữ đỏ"):
			self.assertNotIn(private, body["content"])
		self.assertEqual(self.errors, [])

	def test_a_task_without_a_deadline_is_never_listed(self):
		self.configure()
		task = self.new()["task"]
		self.assertIsNone(frappe.db.get_value(TASK, task, "deadline"))
		design_lark.send_digests()
		self.assertEqual(self.calls, [])

	def test_a_store_with_only_still_tasks_gets_a_card_with_that_one_section(self):
		self.configure()
		still = self.idle(self.new()["task"], 4)
		recent = self.idle(self.new()["task"], 2)
		card_lines = self.one_card()
		self.assertEqual(card_lines[:2], ["Store ABC", "Task nằm im từ 3 ngày: 1 task"])
		self.assertTrue(card_lines[2].startswith(still) and "Chờ nhận" in card_lines[2])
		self.assertIn("4 ngày chưa có việc mới", card_lines[2])
		self.assertNotIn(recent, " ".join(card_lines))
		# Empty sections are left out, and the board has no filter for this one: the button opens the store.
		self.assertEqual(len(card_lines), 4)
		self.assertNotIn("Quá hạn", " ".join(card_lines))
		self.assertNotIn("Trả nhiều lần", " ".join(card_lines))
		body = json.loads(self.calls[1][2]["data"])
		buttons = [e for e in json.loads(body["content"])["body"]["elements"] if e["tag"] == "button"]
		self.assertEqual(
			[b["behaviors"][0]["default_url"] for b in buttons],
			[f"{HOST}/workspace/design/board?store=ABC&legacy=0"],
		)

	def test_work_is_an_event_of_the_task_and_not_its_modified_time(self):
		self.configure()
		task = self.new()["task"]
		self.idle(task, 5)
		frappe.db.set_value(TASK, task, "modified", now_datetime())  # any save does this
		self.assertEqual(self.one_card()[1], "Task nằm im từ 3 ngày: 1 task")

	def test_a_claim_or_a_submission_ends_the_stillness(self):
		self.configure()
		task = self.new(designer=DRAWER)["task"]
		self.idle(task, 5)
		with patch.object(frappe, "enqueue"):
			self.as_user(DRAWER, design_task.claim, task, "todo")
		design_lark.send_digests()
		self.assertEqual(self.calls, [])

	def test_a_revision_starts_its_clock_when_it_is_asked_for(self):
		self.configure()
		task = self.new(designer=DRAWER)["task"]
		with patch.object(frappe, "enqueue"):
			self.as_user(DRAWER, design_task.claim, task, "todo")
			self.as_user(DRAWER, design_task.submit, task, "in_progress", result_links=LINK)
			self.as_user(SELLER_A, design_task.approve, task, 1)
			self.idle(task, 9)
			revision = self.as_user(SELLER_A, design_task.revise, task, "Thêm chữ")["task"]
		design_lark.send_digests()
		self.assertEqual(self.calls, [])
		self.idle(revision, 4)
		self.assertEqual(self.one_card()[1], "Task nằm im từ 3 ngày: 1 task")

	def test_a_task_returned_three_times_is_listed_and_one_returned_twice_is_not(self):
		self.configure()
		often = self.returned(3)
		twice = self.returned(2)
		card_lines = self.one_card()
		self.assertEqual(card_lines[:2], ["Store ABC", "Trả nhiều lần (từ 3 lần): 1 task"])
		self.assertEqual(len(card_lines), 4)
		self.assertTrue(card_lines[2].startswith(frappe.db.get_value(TASK, often, "sku")))
		self.assertIn("Cần sửa", card_lines[2])
		self.assertIn("Đã trả 3 lần", card_lines[2])
		self.assertNotIn(frappe.db.get_value(TASK, twice, "sku"), " ".join(card_lines))

	def test_a_task_can_be_in_several_sections_and_each_is_capped(self):
		self.configure()
		both = self.new()["task"]
		frappe.db.set_value(TASK, both, "deadline", add_to_date(now_datetime(), days=-2))
		self.idle(both, 6)
		often = self.returned(3)
		self.idle(often, 4)
		frappe.db.set_value(TASK, often, "deadline", add_to_date(now_datetime(), days=-1))
		with patch.object(design_lark_card, "DIGEST_ROWS", 1):
			card_lines = self.one_card()
		sku = frappe.db.get_value(TASK, both, "sku")
		self.assertEqual(
			[line for line in card_lines if line.endswith(" task")],
			["Quá hạn: 2 task", "Task nằm im từ 3 ngày: 2 task", "Trả nhiều lần (từ 3 lần): 1 task"],
		)
		self.assertEqual(card_lines.count("và 1 task khác"), 2)  # late and still; returned has one row
		self.assertEqual(len([line for line in card_lines if line.startswith(sku)]), 2)  # late, still
		body = json.loads(self.calls[1][2]["data"])
		buttons = [e for e in json.loads(body["content"])["body"]["elements"] if e["tag"] == "button"]
		self.assertEqual(
			[b["behaviors"][0]["default_url"] for b in buttons],
			[
				f"{HOST}/workspace/design/board?store=ABC&legacy=0&due=overdue",
				f"{HOST}/workspace/design/board?store=ABC&legacy=0",
			],
		)

	def test_legacy_and_finished_tasks_and_a_store_still_on_lark_get_no_card(self):
		self.configure()
		legacy = self.legacy_task()
		for task in (legacy, self.done_task()):
			frappe.db.set_value(TASK, task, "deadline", add_to_date(now_datetime(), days=-4))
		self.idle(legacy, 9)
		design_lark.send_digests()
		self.assertEqual(self.calls, [])
		self.late()
		frappe.db.set_value(STORE, "ABC", "status", "legacy")
		design_lark.send_digests()
		self.assertEqual(self.calls, [])
		self.assertEqual(self.errors, [])

	def test_a_store_without_its_groups_or_the_bot_gets_no_card(self):
		self.late()
		design_lark.send_digests()  # the bot is not set up
		self.assertEqual(self.calls, [])
		self.configure()
		frappe.db.set_value(STORE, "ABC", "return_chat_id", None)
		design_lark.send_digests()
		self.assertEqual(self.calls, [])

	def test_the_kill_switch_sends_nothing(self):
		self.configure()
		self.late()
		with patch.object(egress, "kill_switch_on", return_value=True):
			design_lark.send_digests()
		self.assertEqual(self.calls, [])

	def test_outside_production_a_chat_off_the_test_list_is_refused_before_any_request(self):
		self.configure(test_chats=["oc_other"])
		self.late()
		design_lark.send_digests()
		self.assertEqual(self.calls, [])
		self.assertEqual([e["title"] for e in self.errors], ["design lark digest ABC not sent: EgressDenied"])

	def test_the_tasks_beyond_the_limit_are_only_counted(self):
		self.configure()
		skus = [self.late(hours) for hours in (96, 72, 48)]
		with patch.object(design_lark_card, "DIGEST_ROWS", 2):
			card_lines = self.one_card()
		self.assertEqual(card_lines[:2], ["Store ABC", "Quá hạn: 3 task"])
		self.assertTrue(card_lines[2].startswith(skus[0]) and card_lines[3].startswith(skus[1]))
		self.assertEqual(card_lines[4], "và 1 task khác")
		self.assertNotIn(skus[2], " ".join(card_lines))

	def test_a_store_that_fails_does_not_stop_the_next_one(self):
		other_chat = "oc_returns_def"
		self.configure(test_chats=(RETURN_CHAT, other_chat))
		self.store("DEF", new_task_chat_id=NEW_CHAT, return_chat_id=other_chat)
		self.late()
		self.late(design_store="DEF")
		with patch.object(design_lark, "_post", side_effect=[RuntimeError("boom card text"), None]) as post:
			design_lark.send_digests()
		self.assertEqual([call.args[1] for call in post.call_args_list], [RETURN_CHAT, other_chat])
		self.assertEqual([e["title"] for e in self.errors], ["design lark digest ABC not sent: RuntimeError"])
		self.assertIn("Traceback", self.errors[0]["message"])  # the frames, without the values of the locals
		self.assertIn("RuntimeError", self.errors[0]["message"])
		self.assertNotIn("boom", json.dumps(self.errors))  # a builtin error may quote what it was given

	def test_a_job_timeout_stops_the_run_instead_of_failing_one_store(self):
		self.configure(test_chats=(RETURN_CHAT, "oc_returns_def"))
		self.store("DEF", new_task_chat_id=NEW_CHAT, return_chat_id="oc_returns_def")
		with patch.object(design_lark, "_send_digest", side_effect=JobTimeoutException) as send:
			with self.assertRaises(JobTimeoutException):
				design_lark.send_digests()
		self.assertEqual(send.call_count, 1)
		self.assertEqual(self.errors, [])

	def test_two_stores_in_a_run_share_one_token_and_one_read_of_the_categories(self):
		other_chat = "oc_returns_def"
		self.configure(test_chats=(RETURN_CHAT, other_chat))
		self.store("DEF", new_task_chat_id=NEW_CHAT, return_chat_id=other_chat)
		self.late()
		self.late(design_store="DEF")
		self.replies = [
			answer(200, {"code": 0, "tenant_access_token": TENANT_TOKEN}),
			answer(200, {"code": 0}),
			answer(200, {"code": 0}),
		]
		with patch.object(frappe, "get_all", wraps=frappe.get_all) as get_all:
			design_lark.send_digests()
		self.assertEqual(
			[(method, url) for method, url, _ in self.calls],
			[
				("POST", design_lark.API + design_lark.TOKEN_PATH),
				("POST", design_lark.API + design_lark.MESSAGE_PATH),
				("POST", design_lark.API + design_lark.MESSAGE_PATH),
			],
		)
		self.assertEqual(
			[json.loads(kw["data"])["receive_id"] for _m, url, kw in self.calls if "messages" in url],
			[RETURN_CHAT, other_chat],
		)
		for _m, _url, kw in self.calls[1:]:
			self.assertEqual(kw["headers"]["Authorization"], f"Bearer {TENANT_TOKEN}")
		self.assertEqual(len([c for c in get_all.call_args_list if c.args[:1] == (CATEGORY,)]), 1)
		self.assertEqual(self.errors, [])
		self.no_secret_logged()

	def test_a_lark_error_is_logged_with_the_store_status_and_code_only(self):
		self.configure()
		self.late()
		self.replies[1] = answer(200, {"code": 230002, "msg": "Bot is not in the chat"})
		design_lark.send_digests()
		title = "design lark digest ABC not sent: HTTP 200 code 230002"
		self.assertEqual(self.errors, [{"title": title, "message": title}])
		self.no_secret_logged()

	def test_the_days_late_are_those_of_the_board(self):
		self.configure()
		# The board shows whole days rounded up, at least one: a few hours late is one day, a day and a bit is two.
		skus = [self.late(hours) for hours in (50, 30, 3)]
		card_lines = self.one_card()
		for sku, days in zip(skus, (3, 2, 1), strict=True):
			(line,) = [line for line in card_lines if line.startswith(sku)]
			self.assertIn(f"(trễ {days} ngày)", line)
		self.assertNotIn("hết hạn hôm nay", " ".join(card_lines))

	def test_each_section_reads_only_the_rows_it_lists_and_counts_the_rest(self):
		self.configure()
		for _n in range(3):
			self.late()
		for _n in range(3):
			self.idle(self.new()["task"], 5)
		with (
			patch.object(design_lark_card, "DIGEST_ROWS", 2),
			patch.object(frappe, "get_all", wraps=frappe.get_all) as get_all,
		):
			card_lines = self.one_card()
		self.assertIn("Quá hạn: 3 task", card_lines)
		self.assertIn("Task nằm im từ 3 ngày: 3 task", card_lines)
		self.assertEqual(card_lines.count("và 1 task khác"), 2)
		reads = [c.kwargs for c in get_all.call_args_list if c.args[:1] == (TASK,)]
		limits = [r["limit_page_length"] for r in reads if r.get("limit_page_length")]
		self.assertTrue(limits and max(limits) == 2)  # the late tasks are read with a limit
		(detail,) = [
			r
			for r in reads
			if isinstance(r.get("filters"), list) and r["filters"] and r["filters"][0][:2] == ["name", "in"]
		]
		self.assertEqual(len(detail["filters"][0][2]), 2)  # the rows of the section, not the 3 still tasks

	def test_a_store_costs_a_bounded_number_of_queries(self):
		self.configure()
		for _n in range(4):
			self.idle(self.new()["task"], 5)
		with patch.object(design_lark, "_activity", wraps=design_lark._activity) as activity:
			design_lark.send_digests()
		self.assertEqual(activity.call_count, 1)  # one query for every task of the store, not one a task
		self.assertEqual(activity.call_args.args[0], "ABC")

	def test_the_hook_runs_the_digest_every_morning_at_nine(self):
		cron = frappe.get_hooks("scheduler_events")["cron"]
		self.assertIn("vet_design_board.design_lark.send_digests", cron["0 9 * * *"])


class TestDesignerMessage(LarkCase):
	"""The message to a designer who is given a task or gets it back: where it goes until the site is live."""

	def configure(self, test_chats=(TRIAL_CHAT,), live=False, env="staging"):
		super().configure(test_chats)
		set_conf(self, "vet_env", env)
		set_conf(self, design_lark.LIVE_KEY, 1 if live else 0)

	def jobs(self, run) -> list[dict]:
		with patch.object(frappe, "enqueue") as enqueue:
			run()
		return [call.kwargs for call in enqueue.call_args_list if call.args == (design_lark.DESIGNER_JOB,)]

	def job_id(self, task: str, event: str, round_no: int, designer: str) -> str:
		return f"design_lark_designer:{task}:{event}:{round_no}:{hashlib.sha1(designer.encode()).hexdigest()[:12]}"

	def sent_to(self) -> list[str]:
		return [json.loads(kw["data"])["receive_id"] for _m, url, kw in self.calls if "messages" in url]

	def card(self, index: int = 0) -> dict:
		messages = [kw for _m, url, kw in self.calls if "messages" in url]
		return json.loads(json.loads(messages[index]["data"])["content"])

	def test_a_designer_given_a_task_or_sent_a_round_back_gets_one_job_each(self):
		self.configure()
		created = []
		jobs = self.jobs(lambda: created.append(self.new(designer=DRAWER)["task"]))
		task = created[0]
		self.assertEqual(
			jobs,
			[
				{
					"queue": "short",
					"task": task,
					"kind": "assigned",
					"designer": DRAWER,
					"round_no": 0,
					"job_id": self.job_id(task, "assigned", 0, DRAWER),
					"deduplicate": True,
					"enqueue_after_commit": True,
				}
			],
		)
		jobs = self.jobs(lambda: self.as_user(LEAD, design_task.assign, task, DRAWER_2, "todo"))
		self.assertEqual([(j["kind"], j["designer"]) for j in jobs], [("assigned", DRAWER_2)])
		self.assertEqual(
			self.jobs(lambda: self.as_user(LEAD, design_task.assign, task, DRAWER_2, "todo")), []
		)

		def to_the_return():
			self.as_user(DRAWER_2, design_task.claim, task, "todo")
			self.as_user(DRAWER_2, design_task.submit, task, "in_progress", result_links=LINK)

		self.assertEqual(self.jobs(to_the_return), [])  # taking and handing in tell the designer nothing
		jobs = self.jobs(lambda: self.as_user(SELLER_A, design_task.return_, task, 1, "Sửa màu"))
		self.assertEqual(
			[(j["kind"], j["designer"], j["round_no"], j["job_id"]) for j in jobs],
			[("fix", DRAWER_2, 1, self.job_id(task, "fix", 1, DRAWER_2))],
		)
		self.as_user(DRAWER_2, design_task.submit, task, "returned", result_links=LINK)
		self.assertEqual(self.jobs(lambda: self.as_user(SELLER_A, design_task.approve, task, 2)), [])

	def test_a_queued_message_reaches_the_job_through_the_real_enqueue(self):
		# Frappe's enqueue keeps some argument names for itself; run the job now to see what reaches it.
		self.configure()
		enqueue = frappe.enqueue

		def now(method, **kwargs):
			if method == design_lark.DESIGNER_JOB:  # other jobs of the moves (pushes) are dropped
				return enqueue(method, **{**kwargs, "now": True, "enqueue_after_commit": False})

		with patch.object(frappe, "enqueue", side_effect=now):
			task = self.new(designer=DRAWER)["task"]
		self.assertEqual(self.sent_to(), [TRIAL_CHAT])
		self.assertEqual(self.errors, [], task)

	def test_the_job_id_never_holds_the_address_of_the_designer(self):
		self.configure()
		jobs = self.jobs(lambda: self.new(designer=DRAWER))
		self.assertNotIn(DRAWER, jobs[0]["job_id"])
		self.assertNotIn("@", jobs[0]["job_id"])

	def test_a_revision_of_a_task_with_a_designer_queues_the_message(self):
		self.configure()
		task = self.done_task(designer=DRAWER)
		jobs = self.jobs(
			lambda: self.as_user(SELLER_A, design_task.revise, task, "Thêm chữ", designer=DRAWER)
		)
		self.assertEqual([(j["kind"], j["designer"]) for j in jobs], [("assigned", DRAWER)])
		self.assertEqual(
			self.jobs(lambda: self.as_user(SELLER_A, design_task.revise, task, "Thêm chữ nữa")), []
		)

	def test_a_task_the_designer_took_for_themselves_queues_nothing(self):
		self.configure()
		task = self.new(designer=DRAWER)["task"]
		self.assertEqual(
			self.jobs(lambda: self.as_user(DRAWER, design_lark.queue_designer, task, "assigned")), []
		)

	def test_a_task_nobody_holds_queues_nothing(self):
		self.configure()
		self.assertEqual(self.jobs(lambda: self.new()), [])

	def test_nothing_is_queued_without_the_bot_or_a_place_to_send_to(self):
		self.configure(test_chats=())
		self.assertEqual(self.jobs(lambda: self.new(designer=DRAWER)), [])
		self.configure(env="production")  # production, not live, no test chat
		set_conf(self, design_lark.TEST_CHATS_KEY, [])
		self.assertEqual(self.jobs(lambda: self.new(designer=DRAWER)), [])
		set_conf(self, design_lark.LIVE_KEY, 1)
		frappe.db.set_value(STORE, "ABC", "new_task_chat_id", None)
		self.assertEqual(self.jobs(lambda: self.new(designer=DRAWER)), [])
		set_conf(self, design_lark.SECRET_REF_KEY, None)
		frappe.db.set_value(STORE, "ABC", "new_task_chat_id", NEW_CHAT)
		self.assertEqual(self.jobs(lambda: self.new(designer=DRAWER)), [])

	def test_not_live_the_message_goes_only_to_the_test_chat_and_names_who_it_is_for(self):
		self.configure()
		task = self.new(designer=DRAWER)["task"]
		design_lark.send_designer(task, "assigned", DRAWER)
		self.assertEqual(self.sent_to(), [TRIAL_CHAT])
		card = self.card()
		self.assertEqual(card["header"]["title"]["content"], "Bạn được giao task thiết kế")
		shown = lines(card)[:-1]
		self.assertEqual(shown[0], design_lark_card.TRIAL_LINE)
		self.assertIn(f"Designer: {design_lark.name_of(frappe.get_doc('User', DRAWER))}", shown)
		self.assertIn(f"SKU: {frappe.db.get_value(TASK, task, 'sku')}", shown)
		self.assertEqual(
			card["body"]["elements"][-1]["behaviors"][0]["default_url"],
			f"{HOST}/workspace/design/board?task={task}",
		)
		self.assertNotIn(DRAWER, self.calls[-1][2]["data"])  # never the address
		self.assertEqual(self.errors, [])
		self.no_secret_logged()

	def test_not_live_every_test_chat_gets_the_message_once_with_one_token(self):
		self.configure(test_chats=(TRIAL_CHAT, "oc_trial_2"))
		self.replies.append(answer(200, {"code": 0}))
		task = self.new(designer=DRAWER)["task"]
		design_lark.send_designer(task, "assigned", DRAWER)
		self.assertEqual(self.sent_to(), [TRIAL_CHAT, "oc_trial_2"])
		self.assertEqual(sum("tenant_access_token" in url for _m, url, _kw in self.calls), 1)

	def test_in_production_not_live_only_the_test_chat_gets_anything_never_the_store_group(self):
		self.configure(env="production")
		self.assertEqual(frappe.db.get_value(STORE, "ABC", "new_task_chat_id"), NEW_CHAT)
		task = self.new(designer=DRAWER)["task"]
		design_lark.send_designer(task, "assigned", DRAWER)
		self.assertEqual(self.sent_to(), [TRIAL_CHAT])
		self.assertEqual(lines(self.card())[0], design_lark_card.TRIAL_LINE)
		self.assertNotIn(NEW_CHAT, [kw["data"] for _m, _u, kw in self.calls])
		self.assertEqual(self.errors, [])

	def test_a_returned_round_card_says_which_round(self):
		self.configure()
		task = self.submitted(designer=DRAWER)
		self.as_user(SELLER_A, design_task.return_, task, 1, "Sửa màu")
		design_lark.send_designer(task, "fix", DRAWER, 1)
		self.assertEqual(self.card()["header"]["title"]["content"], "Task thiết kế cần sửa")
		self.assertIn("Trả sửa lần: 1", lines(self.card()))

	def test_live_the_message_goes_to_the_designers_group_without_the_trial_line(self):
		self.configure(test_chats=(TRIAL_CHAT, NEW_CHAT), live=True)
		task = self.new(designer=DRAWER)["task"]
		design_lark.send_designer(task, "assigned", DRAWER)
		self.assertEqual(self.sent_to(), [NEW_CHAT])
		self.assertNotIn(design_lark_card.TRIAL_LINE, lines(self.card()))

	def test_live_outside_production_a_group_off_the_test_list_is_still_refused(self):
		self.configure(live=True)
		task = self.new(designer=DRAWER)["task"]
		design_lark.send_designer(task, "assigned", DRAWER)
		self.assertEqual(self.calls, [])
		self.assertEqual(
			[e["title"] for e in self.errors],
			[f"design lark designer message {task} assigned not sent: EgressDenied"],
		)

	def test_the_kill_switch_sends_nothing(self):
		self.configure(live=True, test_chats=(TRIAL_CHAT, NEW_CHAT))
		task = self.new(designer=DRAWER)["task"]
		with patch.object(egress, "kill_switch_on", return_value=True):
			design_lark.send_designer(task, "assigned", DRAWER)
		self.assertEqual(self.calls, [])

	def test_a_task_given_to_someone_else_since_sends_nothing(self):
		self.configure()
		task = self.new(designer=DRAWER)["task"]
		self.as_user(LEAD, design_task.assign, task, DRAWER_2, "todo")
		design_lark.send_designer(task, "assigned", DRAWER)
		self.assertEqual(self.calls, [])

	def test_no_place_to_send_to_sends_nothing(self):
		self.configure(test_chats=())
		task = self.new(designer=DRAWER)["task"]
		design_lark.send_designer(task, "assigned", DRAWER)
		self.assertEqual(self.calls, [])

	def test_a_message_that_cannot_be_queued_is_logged_and_the_move_stands(self):
		self.configure()

		def refuse(method, **kwargs):
			if method == design_lark.DESIGNER_JOB:
				raise redis.exceptions.ConnectionError

		with patch.object(frappe, "enqueue", side_effect=refuse):
			task = self.new(designer=DRAWER)["task"]
		self.assertTrue(frappe.db.exists(TASK, task))
		self.assertEqual(
			[e["title"] for e in self.errors], [f"design lark designer message {task} assigned not queued"]
		)
