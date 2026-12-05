"""Cards to a store's Lark groups: which moves queue one, and what the job sends through the egress guard.

`requests.request` is replaced by a recorder, below `http.request`, so the guard, the headers and the logging all run.
"""

import json
from unittest.mock import patch

import frappe
import redis
import requests

from vet_erp import secrets
from vet_erp.vet_connect import shadow
from vet_erp.vet_design import design_board_setup, design_lark, design_task
from vet_erp.vet_design.design_board_setup import STORE, TASK
from vet_erp.vet_design.tests.design_board_testing import DRAWER, SELLER_A
from vet_erp.vet_design.tests.test_design_task_flow import LINK, TaskCase
from vet_erp.vet_supplier.tests.helpers import set_conf

REF = "design_lark_bot"
APP_ID, SECRET_APP, TENANT_TOKEN = "cli_test_app", "app-secret-value", "t-tenant-token-value"
NEW_CHAT, RETURN_CHAT = "oc_newtasks", "oc_returns"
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
			("vet_erp.vet_design.design_lark.get_url", lambda path: HOST + path),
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
		secrets.clear_cache()
		self.addCleanup(secrets.clear_cache)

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
			"Lark: Store ABC chưa có đủ hai nhóm Lark (task mới, trả bài).", design_board_setup.missing()
		)

	def test_a_create_and_each_submission_queue_one_card_and_decisions_none(self):
		self.configure()
		self.assertNotIn("Lark", " ".join(design_board_setup.missing()))
		created = []
		jobs = self.queued(lambda: created.append(self.new()["task"]))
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
		revised = self.queued(lambda: self.as_user(SELLER_A, design_task.revise, task, "Thêm chữ"))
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
			["Task thiết kế mới", "Đã trả bài, chờ Seller duyệt"],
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
					task = self.new()["task"]
				self.assertTrue(frappe.db.exists(TASK, task))
				self.assertEqual(
					[e["title"] for e in self.errors], [f"design lark card {task} created not queued"]
				)


class TestSend(LarkCase):
	def test_the_kill_switch_sends_nothing(self):
		self.configure()
		task = self.new()["task"]
		with patch.object(shadow, "kill_switch_on", return_value=True):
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
		secrets.clear_cache()
		task = self.new()["task"]
		design_lark.send(task, "created")
		self.assertEqual(self.calls, [])
		self.assertEqual(
			[e["title"] for e in self.errors],
			[f"design lark card {task} created not sent: SecretBackendUnavailable"],
		)
		self.no_secret_logged()
