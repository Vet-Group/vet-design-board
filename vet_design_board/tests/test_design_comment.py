"""Comments on a design task: who may read and write them, what is refused, the note handed in with a submission, the bell
for the other party and the one card a quarter of an hour to the designers group, which never holds the text
(`requests.request` is replaced by a recorder, below `http.request`)."""

import json
from unittest.mock import patch

import frappe
import redis
from vet_erp.contract import access, egress, testing
from vet_erp.contract.testing import PARTNER_ROLE

from vet_design_board import design_comment, design_lark, design_task
from vet_design_board.design_board_setup import COMMENT, TASK
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import (
	CHANNEL_A,
	CHANNEL_B,
	DRAWER,
	LEAD,
	OUTSIDER,
	SELLER_A,
	SELLER_B,
	channel_store,
)
from vet_design_board.tests.test_design_lark import (
	NEW_CHAT,
	TENANT_TOKEN,
	LarkCase,
	answer,
)
from vet_design_board.tests.test_design_task_flow import LINK

CS_A, CS_B, PARTNER_A, PARTNER_B = (
	testing.email(f"descomment-{n}") for n in ("cs-a", "cs-b", "partner-a", "partner-b")
)
CHANNEL_PA, CHANNEL_PB = "DESCOMMENT-PA", "DESCOMMENT-PB"
BELL = "Bình luận mới"
REFUSED = (frappe.ValidationError, frappe.exceptions.FrappeTypeError)
MESSAGE_URL = design_lark.API + design_lark.MESSAGE_PATH
# What nobody may find on a card or in a log.
SECRET = "Màu đỏ hơi gắt, sửa trước thứ sáu SECRET-TEXT"


class CommentCase(LarkCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		for channel in (CHANNEL_PA, CHANNEL_PB):
			channel_store(channel)
		for user, role, channel in (
			(CS_A, "VET CS", CHANNEL_A),
			(CS_B, "VET CS", CHANNEL_B),
			(PARTNER_A, PARTNER_ROLE, CHANNEL_PA),
			(PARTNER_B, PARTNER_ROLE, CHANNEL_PB),
		):
			testing.make_user(user, (role,))
			frappe.get_doc(
				{
					"doctype": "User Permission",
					"user": user,
					"allow": "VET Channel Store",
					"for_value": channel,
				}
			).insert(ignore_permissions=True)

	def setUp(self):
		super().setUp()
		for user, name in (
			(SELLER_A, "Trần An"),
			(DRAWER, "Lê Bình"),
			(LEAD, "Phạm Cường"),
			(CS_A, "Võ Dũng"),
			(PARTNER_A, "Đối Tác A"),
		):
			frappe.db.set_value("User", user, "full_name", name)
		self.addCleanup(self.forget_claims)

	def forget_claims(self):
		for task in frappe.get_all(TASK, pluck="name"):
			frappe.cache.delete_value(f"{design_lark.COMMENT_CLAIM_PREFIX}{task}")

	def comment(self, user, task, body="Cần sửa màu"):
		return self.as_user(user, design_comment.add_comment, task, body)

	def rows(self, task: str) -> list[frappe._dict]:
		return frappe.get_all(
			COMMENT,
			filters={"task": task},
			fields=["round_no", "author", "body"],
			order_by="creation asc, name asc",
		)

	def sheet(self, user, task: str) -> dict:
		return self.as_user(user, design_board.task, task)

	def bells(self, user: str, task: str) -> list[str]:
		return frappe.get_all(
			"Notification Log",
			filters={
				"for_user": user,
				"document_type": TASK,
				"document_name": task,
				"subject": ["like", f"{BELL}%"],
			},
			pluck="subject",
		)

	def sku_of(self, task: str) -> str:
		return frappe.db.get_value(TASK, task, "sku")

	def run_jobs(self):
		"""The jobs of the comment cards run now; the other jobs of a move (pushes, other cards) are dropped."""
		enqueue = frappe.enqueue

		def now(method, **kwargs):
			if method == design_lark.COMMENT_JOB:
				return enqueue(method, **{**kwargs, "now": True, "enqueue_after_commit": False})

		return patch.object(frappe, "enqueue", side_effect=now)

	def replies_for(self, cards: int) -> None:
		self.replies = [
			reply
			for _n in range(cards)
			for reply in (
				answer(200, {"code": 0, "tenant_access_token": TENANT_TOKEN}),
				answer(200, {"code": 0}),
			)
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


class TestWho(CommentCase):
	def test_whoever_can_read_the_task_can_comment_and_everyone_sees_every_comment(self):
		task = self.new(designer=DRAWER)["task"]
		writers = (SELLER_A, DRAWER, CS_A, LEAD)
		for user in writers:
			self.comment(user, task, f"Của {user}")
		self.assertEqual([row.author for row in self.rows(task)], list(writers))
		for user in writers:
			with self.subTest(reader=user):
				comments = self.sheet(user, task)["comments"]
				self.assertEqual([c["body"] for c in comments], [f"Của {w}" for w in writers])
				self.assertEqual(
					[c["author_name"] for c in comments],
					["Trần An", "Lê Bình", "Võ Dũng", "Phạm Cường"],
				)

	def test_a_task_of_another_store_answers_like_one_that_does_not_exist(self):
		task = self.new()["task"]
		for user in (SELLER_B, CS_B, OUTSIDER):
			with self.subTest(user=user):
				with self.assertRaises(frappe.PermissionError) as theirs:
					self.comment(user, task)
				with self.assertRaises(frappe.PermissionError) as missing:
					self.comment(user, "no-such-task")
				self.assertEqual(str(theirs.exception), str(missing.exception))
		self.assertEqual(self.rows(task), [])

	def test_a_task_that_is_not_a_name_is_refused_the_same_way(self):
		for value in (None, 7, ["x"]):
			with self.subTest(value=value):
				self.assertRaises(
					(frappe.PermissionError, frappe.exceptions.FrappeTypeError),
					self.as_user,
					SELLER_A,
					design_comment.add_comment,
					value,
					"Xin chào",
				)

	def test_a_task_taken_over_from_lark_takes_no_comment(self):
		task = self.legacy_task()
		with self.assertRaises(frappe.ValidationError) as refused:
			self.comment(SELLER_A, task)
		self.assertIn(design_task.READ_ONLY, str(refused.exception))
		self.assertEqual(self.rows(task), [])

	def test_a_done_and_a_voided_task_still_take_comments(self):
		done = self.done_task()
		voided = self.new()["task"]
		self.as_user(SELLER_A, design_task.void, voided, "todo", "TEST")
		for task in (done, voided):
			with self.subTest(status=frappe.db.get_value(TASK, task, "status")):
				self.comment(SELLER_A, task, "Cảm ơn")
				self.assertEqual([row.body for row in self.rows(task)], ["Cảm ơn"])

	def test_a_partner_comments_on_its_own_tasks_only_and_reads_names_never_addresses(self):
		self.store("PCA", CHANNEL_PA, partner=1)
		self.store("PCB", CHANNEL_PB, partner=1)
		mine = self.new(user=PARTNER_A, design_store="PCA")["task"]
		theirs = self.new(user=PARTNER_B, design_store="PCB")["task"]
		self.assertTrue(access.is_partner(PARTNER_A))
		self.comment(PARTNER_A, mine, f"Hỏi {SELLER_B} nhé")
		self.comment(LEAD, mine, "Đã rõ")
		with self.assertRaises(frappe.PermissionError):
			self.comment(PARTNER_A, theirs)
		comments = self.sheet(PARTNER_A, mine)["comments"]
		self.assertEqual([c["body"] for c in comments], ["Hỏi ? nhé", "Đã rõ"])
		self.assertEqual([c["author_name"] for c in comments], ["Đối Tác A", "Phạm Cường"])
		self.assertNotIn("@", json.dumps(comments, default=str))
		self.assertEqual(self.sheet(LEAD, mine)["comments"][0]["body"], f"Hỏi {SELLER_B} nhé")


class TestWrite(CommentCase):
	def test_a_comment_is_a_row_of_its_own_in_the_round_the_task_is_in(self):
		task = self.new(designer=DRAWER)["task"]
		before = frappe.db.get_value(TASK, task, ["modified", "events_count"], as_dict=True)
		self.comment(SELLER_A, task, "  Chữ nhỏ quá  \n")
		# Adding one never rewrites the task: no event, no new modified time.
		self.assertEqual(frappe.db.get_value(TASK, task, ["modified", "events_count"], as_dict=True), before)
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(DRAWER, design_task.submit, task, "in_progress", result_links=LINK)
		self.comment(SELLER_A, task, "Màu ổn")
		self.assertEqual(
			[(row.round_no, row.body) for row in self.rows(task)], [(0, "Chữ nhỏ quá"), (1, "Màu ổn")]
		)

	def test_the_text_is_kept_as_typed(self):
		task = self.new()["task"]
		text = "2 < 3 & <3 xong\nDòng hai"
		self.comment(SELLER_A, task, text)
		self.assertEqual(self.rows(task)[0].body, text)

	def test_a_comment_is_stored_as_the_flag_alone_allows(self):
		task = self.new()["task"]
		doc = frappe.get_doc(
			{"doctype": COMMENT, "task": task, "round_no": 0, "author": SELLER_A, "body": "x"}
		)
		self.assertRaises(frappe.PermissionError, doc.insert, ignore_permissions=True)
		name = self.comment(SELLER_A, task)
		for action in (
			lambda: frappe.delete_doc(COMMENT, name, force=True, ignore_permissions=True),
			lambda: frappe.rename_doc(COMMENT, name, "other", force=True),
		):
			self.assertRaises(frappe.ValidationError, action)
		self.assertEqual(len(self.rows(task)), 1)

	def test_an_empty_a_blank_and_a_too_long_text_are_refused_and_nothing_is_written(self):
		task = self.new()["task"]
		for text in ("", " \n\t ", "x" * (design_comment.MAX_BODY + 1), None, 5):
			with self.subTest(text=text):
				self.assertRaises(REFUSED, self.comment, SELLER_A, task, text)
		self.assertEqual(self.rows(task), [])

	def test_the_longest_text_is_taken_and_the_length_is_counted_after_trimming(self):
		task = self.new()["task"]
		self.comment(SELLER_A, task, f"  {'x' * design_comment.MAX_BODY}  ")
		self.assertEqual(len(self.rows(task)[0].body), design_comment.MAX_BODY)

	def test_a_person_may_write_ten_a_minute(self):
		task = self.new()["task"]
		for n in range(design_comment.PER_MINUTE):
			self.comment(SELLER_A, task, f"Ý {n}")
		with self.assertRaises(frappe.ValidationError):
			self.comment(SELLER_A, task, "Quá nhiều")
		self.comment(LEAD, task, "Người khác vẫn viết được")
		self.assertEqual(len(self.rows(task)), design_comment.PER_MINUTE + 1)


class TestSubmitNote(CommentCase):
	def submit(self, task: str, seen: str = "in_progress", **values):
		return self.as_user(DRAWER, design_task.submit, task, seen, result_links=LINK, **values)

	def test_the_note_becomes_the_first_comment_of_the_round(self):
		task = self.new(designer=DRAWER)["task"]
		self.comment(SELLER_A, task, "Trước khi nộp")
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.submit(task, note="  Đã đổi màu theo ý chị  ")
		self.comment(SELLER_A, task, "Cảm ơn")
		self.assertEqual(
			[(row.round_no, row.author, row.body) for row in self.rows(task)],
			[(0, SELLER_A, "Trước khi nộp"), (1, DRAWER, "Đã đổi màu theo ý chị"), (1, SELLER_A, "Cảm ơn")],
		)
		self.as_user(SELLER_A, design_task.return_, task, 1, "Sửa lại")
		self.submit(task, "returned", note="Lần hai")
		self.assertEqual([(row.round_no, row.body) for row in self.rows(task)][-1], (2, "Lần hai"))

	def test_a_text_that_grows_as_it_is_cleaned_is_measured_as_typed(self):
		text = "x" * (design_comment.MAX_BODY - 3) + "S<M"
		task = self.new(designer=DRAWER)["task"]
		self.comment(SELLER_A, task, text)
		self.assertEqual([len(row.body) for row in self.rows(task)], [design_comment.MAX_BODY + 1])
		self.assertRaises(REFUSED, self.comment, SELLER_A, task, "x" + text)

	def test_no_note_or_a_blank_one_adds_no_comment(self):
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.submit(task, note=" \n ")
		self.assertEqual(self.rows(task), [])

	def test_a_note_that_is_refused_stops_the_whole_submission(self):
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		for note in ("x" * (design_comment.MAX_BODY + 1), 5):
			with self.subTest(note=note):
				self.assertRaises(REFUSED, self.submit, task, note=note)
		self.assertEqual(
			frappe.db.get_value(TASK, task, ["status", "rounds_count"], as_dict=True),
			{"status": "in_progress", "rounds_count": 0},
		)
		self.assertEqual(self.rows(task), [])

	def test_a_note_tells_and_queues_nothing_beyond_the_submission(self):
		self.configure()
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		with patch.object(frappe, "enqueue") as enqueue:
			self.submit(task, note=SECRET)
		self.assertNotIn(design_lark.COMMENT_JOB, [call.args[0] for call in enqueue.call_args_list])
		self.assertEqual(self.bells(SELLER_A, task), [])


class TestBell(CommentCase):
	def test_the_other_party_is_told_and_the_author_never(self):
		task = self.new(designer=DRAWER)["task"]
		sku = self.sku_of(task)
		for writer, told, silent in (
			(SELLER_A, DRAWER, (SELLER_A, LEAD)),
			(DRAWER, SELLER_A, (DRAWER, LEAD)),
			(LEAD, DRAWER, (LEAD, SELLER_A)),
		):
			with self.subTest(writer=writer):
				before = {user: len(self.bells(user, task)) for user in (told, *silent)}
				self.comment(writer, task)
				self.assertEqual(len(self.bells(told, task)), before[told] + 1)
				for user in silent:
					self.assertEqual(len(self.bells(user, task)), before[user])
		self.assertEqual(set(self.bells(DRAWER, task)), {f"{BELL}: {sku}"})

	def test_a_task_without_a_designer_tells_nobody_when_its_requester_writes(self):
		task = self.new()["task"]
		self.comment(SELLER_A, task)
		self.assertEqual(
			frappe.get_all(
				"Notification Log", filters={"document_name": task, "subject": ["like", f"{BELL}%"]}
			),
			[],
		)

	def test_the_comment_is_in_no_notice_or_history(self):
		task = self.new(designer=DRAWER)["task"]
		self.comment(SELLER_A, task, SECRET)
		subjects = frappe.get_all("Notification Log", filters={"document_name": task}, pluck="subject")
		notes = frappe.get_all("VET Design Task Event", filters={"parent": task}, pluck="note")
		self.assertNotIn(SECRET, " ".join([*subjects, *(note or "" for note in notes)]))


class TestCard(CommentCase):
	def setUp(self):
		super().setUp()
		self.configure()

	def test_a_comment_queues_one_card_job_after_the_commit(self):
		task = self.new(designer=DRAWER)["task"]
		with patch.object(frappe, "enqueue") as enqueue:
			self.comment(SELLER_A, task)
		jobs = [call.kwargs for call in enqueue.call_args_list if call.args == (design_lark.COMMENT_JOB,)]
		self.assertEqual(
			jobs,
			[{"queue": "short", "task": task, "commenter": SELLER_A, "enqueue_after_commit": True}],
		)

	def test_a_comment_on_a_design_task_nobody_was_given_queues_no_card(self):
		# The designers group never heard of it: it waits for the Creative Lead to give it out.
		task = self.new()["task"]
		with patch.object(frappe, "enqueue") as enqueue:
			self.comment(SELLER_A, task)
		self.assertNotIn(
			design_lark.COMMENT_JOB, [call.args[0] for call in enqueue.call_args_list if call.args]
		)

	def test_two_comments_in_a_window_send_one_card_and_the_next_window_a_second(self):
		task = self.new(designer=DRAWER)["task"]
		self.replies_for(2)
		with self.run_jobs():
			self.comment(SELLER_A, task, "Một")
			self.comment(DRAWER, task, "Hai")
		self.assertEqual([chat for chat, _card in self.cards()], [NEW_CHAT])
		# The window is a claim of a quarter of an hour in the cache; letting it lapse is deleting its key.
		frappe.cache.delete_value(f"{design_lark.COMMENT_CLAIM_PREFIX}{task}")
		with self.run_jobs():
			self.comment(DRAWER, task, "Ba")
		self.assertEqual([chat for chat, _card in self.cards()], [NEW_CHAT, NEW_CHAT])

	def test_the_claim_is_an_atomic_set_that_lasts_fifteen_minutes_under_the_key_of_the_site(self):
		task = self.new(designer=DRAWER)["task"]
		self.replies_for(1)
		with patch.object(frappe.cache, "set", wraps=frappe.cache.set) as claim, self.run_jobs():
			self.comment(SELLER_A, task)
		(call,) = claim.call_args_list
		self.assertEqual(
			call.kwargs["name"], frappe.cache.make_key(f"{design_lark.COMMENT_CLAIM_PREFIX}{task}")
		)
		self.assertEqual((call.kwargs["nx"], call.kwargs["ex"]), (True, 900))

	def test_each_task_has_its_own_window(self):
		first, second = self.new(designer=DRAWER)["task"], self.new(designer=DRAWER)["task"]
		self.replies_for(2)
		with self.run_jobs():
			self.comment(SELLER_A, first)
			self.comment(SELLER_A, second)
		self.assertEqual(len(self.cards()), 2)

	def test_the_card_names_the_task_and_who_wrote_and_never_the_text(self):
		task = self.new(designer=DRAWER)["task"]
		self.replies_for(1)
		with self.run_jobs():
			self.comment(SELLER_A, task, SECRET)
		((chat, card),) = self.cards()
		self.assertEqual(chat, NEW_CHAT)
		self.assertEqual(
			self.lines(card), [f"SKU: {self.sku_of(task)}", "Store: ABC", "Người bình luận: Trần An"]
		)
		# Only plain text, and a button to the task.
		self.assertEqual({e["text"]["tag"] for e in card["body"]["elements"]}, {"plain_text"})
		button = card["body"]["elements"][-1]
		self.assertEqual(
			button["behaviors"][0]["default_url"],
			f"https://erp.example.test/workspace/design/board?task={task}",
		)
		everything = json.dumps([self.calls, self.errors], default=str)
		self.assertNotIn("SECRET-TEXT", everything)
		self.assertNotIn(SELLER_A, json.dumps(card))

	def test_a_commenter_without_a_name_is_not_shown_by_address(self):
		task = self.new(designer=DRAWER)["task"]
		frappe.db.set_value("User", SELLER_A, "full_name", SELLER_A.split("@")[0])
		self.replies_for(1)
		with self.run_jobs():
			self.comment(SELLER_A, task)
		((_chat, card),) = self.cards()
		self.assertEqual(self.lines(card)[-1], f"Người bình luận: {design_lark.NO_NAME}")

	def test_the_kill_switch_sends_no_card_and_keeps_the_window_but_the_bell_still_rings(self):
		task = self.new(designer=DRAWER)["task"]
		self.replies_for(1)
		with patch.object(egress, "kill_switch_on", return_value=True), self.run_jobs():
			self.comment(SELLER_A, task)
		self.assertEqual(self.calls, [])
		self.assertEqual(len(self.bells(DRAWER, task)), 1)
		# The window was not used up: the next comment, with the switch off, sends.
		with self.run_jobs():
			self.comment(SELLER_A, task, "Lại")
		self.assertEqual(len(self.cards()), 1)

	def test_without_the_bot_or_the_group_no_card_is_queued_and_the_comment_stands(self):
		task = self.new(designer=DRAWER)["task"]
		patcher = patch.object(design_lark, "_missing_bot", return_value=["no bot"])
		self.addCleanup(patcher.stop)
		for label, undo in (
			("no group", lambda: frappe.db.set_value("VET Design Store", "ABC", "new_task_chat_id", None)),
			("no bot", lambda: patcher.start()),
		):
			with self.subTest(label):
				undo()
				with patch.object(frappe, "enqueue") as enqueue:
					self.comment(SELLER_A, task)
				self.assertEqual(
					[c for c in enqueue.call_args_list if c.args == (design_lark.COMMENT_JOB,)], []
				)
		self.assertEqual(len(self.rows(task)), 2)

	def test_outside_production_a_chat_off_the_test_list_is_refused_before_any_request(self):
		self.configure(test_chats=["oc_other"])
		task = self.new(designer=DRAWER)["task"]
		with self.run_jobs():
			self.comment(SELLER_A, task)
		self.assertEqual(self.calls, [])
		self.assertEqual(
			[e["title"] for e in self.errors], [f"design lark comment card {task} not sent: EgressDenied"]
		)

	def test_a_card_that_cannot_be_queued_is_logged_and_the_comment_stands(self):
		task = self.new(designer=DRAWER)["task"]
		for error in (redis.exceptions.ConnectionError, frappe.exceptions.QueueOverloaded):
			with self.subTest(error=error.__name__):
				self.errors.clear()

				def refuse(method, error=error, **kwargs):
					if method == design_lark.COMMENT_JOB:
						raise error

				with patch.object(frappe, "enqueue", side_effect=refuse):
					self.comment(SELLER_A, task)
				self.assertEqual(
					[e["title"] for e in self.errors], [f"design lark comment card {task} not queued"]
				)
		self.assertEqual(len(self.rows(task)), 2)

	def test_a_cache_that_cannot_say_sends_no_card_and_is_logged(self):
		task = self.new(designer=DRAWER)["task"]
		with patch.object(frappe.cache, "set", side_effect=redis.exceptions.ConnectionError), self.run_jobs():
			self.comment(SELLER_A, task)
		self.assertEqual(self.calls, [])
		self.assertEqual(
			[e["title"] for e in self.errors],
			["design lark comment card: claim not taken, cache unreachable"],
		)
