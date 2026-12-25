"""The mockup of an order task as a picture at an address of its own (`design_board.mockup`), which the page of the order
shows: who may see it is asked at every opening, whatever is missing is one refusal, and nothing is locked."""

import io
import os
import threading
from unittest.mock import MagicMock, patch

import frappe
import requests
from PIL import Image
from vet_erp.contract import testing, thumbs
from vet_erp.contract.testing import PARTNER_ROLE
from werkzeug.test import EnvironBuilder
from werkzeug.wrappers import Request

from vet_design_board import design_order, design_task, task_cover
from vet_design_board.design_board_setup import ROUND, STORE, TASK
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import phone_jpeg, picture, private_upload
from vet_design_board.tests.test_design_order import (
	APPROVER,
	DESIGN,
	DESIGNER_B,
	DRAWER,
	OUTSIDER,
	OrderTaskCase,
)

ELSEWHERE = "DESBOARD-MOCKUP-ELSEWHERE"
# Fulfillment people: one reads the orders of another channel store only, one is limited to the store of the case.
FAR, NEAR = (testing.email(f"desboard-mockup-{name}") for name in ("far", "near"))
PARTNER = testing.email("desboard-mockup-partner")
BASE = "https://thumb.example.test"
WAIT = 30


def webp() -> bytes:
	return picture("WEBP")


class MockupCase(OrderTaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		for user in (FAR, NEAR):
			testing.make_user(user, ("VET Coordinator",))
		testing.make_user(PARTNER, (PARTNER_ROLE,))

	def setUp(self):
		super().setUp()
		self.scope_to(FAR, ELSEWHERE)
		self.scope_to(NEAR, self.store())
		self.scope_to(PARTNER, ELSEWHERE)
		self.task = self.claimed()
		self.data = picture()
		self.file = self.as_user(DRAWER, private_upload, self.data)
		self.hand_in(self.task, mockups=[self.file.name])
		# No preview bucket unless a test gives one.
		without = patch.object(thumbs, "public_base", return_value=None)
		without.start()
		self.addCleanup(without.stop)

	def get(self, user=APPROVER, task=None, seen: str | None = None):
		headers = {"If-None-Match": seen} if seen else {}
		before = getattr(frappe.local, "request", None)
		frappe.local.request = Request(EnvironBuilder(headers=headers).get_environ())
		try:
			return self.as_user(user, design_board.mockup, self.task if task is None else task)
		finally:
			frappe.local.request = before

	def assert_refused(self, user=APPROVER, **kwargs) -> None:
		with self.assertRaises(frappe.PermissionError) as raised:
			self.get(user, **kwargs)
		self.assertEqual((type(raised.exception), str(raised.exception)), (frappe.PermissionError, ""))


class TestWhoSeesIt(MockupCase):
	def test_the_readers_of_the_board_and_of_the_line_get_the_picture(self):
		for user in (DRAWER, DESIGNER_B, APPROVER, NEAR):
			with self.subTest(user=user):
				self.assertEqual(self.get(user).get_data(), self.data)

	def test_anyone_else_gets_the_refusal_of_a_task_that_is_not_there(self):
		bare = self.open(placement="back")["task"]
		self.assert_refused(task="no-such-task")
		self.assert_refused(task=bare)
		for user in (FAR, OUTSIDER, PARTNER, "Guest"):
			with self.subTest(user=user):
				self.assert_refused(user)

	def test_an_order_that_shares_the_design_does_not_open_the_mockup_of_the_other(self):
		mine, store = self.line, self.store()
		(self.line,) = self.lines_of(self.ingest(sku=DESIGN, serial=7, resolve=False))
		order = frappe.db.get_value("VET Order Line", self.line, "order")
		self.assertNotEqual(order, frappe.db.get_value("VET Order Line", mine, "order"))
		frappe.db.set_value("VET Order", order, "store", ELSEWHERE)
		pairs = [(mine, "front"), (self.line, "front")]
		self.assertEqual(
			self.as_user(FAR, design_board.erp_design.order_numbers_of_tasks, pairs), {pairs[1]: order}
		)
		# Whoever opens the second order is told the address of the task of the design, and cannot open it.
		(told,) = design_order.of_designs([(DESIGN, "front")])
		self.assertEqual((told["task"], told["line"]), (self.task, mine))
		self.assertTrue(told["mockup"].endswith(self.task))
		self.assert_refused(FAR)
		# The mockup of a task of their own order opens, and is closed to the readers of the first order alone.
		with patch.object(self, "store", return_value=store):
			task = self.claimed()
		data = picture()
		self.hand_in(
			task,
			data=self.master(pixel=(1, 2, 3, 255)),
			mockups=[self.as_user(DRAWER, private_upload, data).name],
		)
		self.assertEqual(self.get(FAR, task).get_data(), data)
		self.assert_refused(NEAR, task=task)
		self.assertEqual(self.get(NEAR).get_data(), self.data)
		self.assert_refused(FAR)

	def test_a_reader_from_fulfillment_is_told_the_address_as_a_mockup_only(self):
		sheet = self.as_user(NEAR, design_board.task, self.task)
		# The short answer: no comment, though the hand-in and its events are there.
		self.assertFalse(self.as_user(NEAR, design_board._reads, frappe.get_doc(TASK, self.task)))
		self.assertEqual(sheet["rounds"][-1].pop("mockups"), [self.file.file_url])
		self.assertNotIn(self.file.file_url, frappe.as_json(sheet))
		self.assertNotIn("has_mockup", frappe.as_json(sheet))

	def test_a_right_taken_away_closes_a_picture_seen_before(self):
		tag = self.get(NEAR).headers["ETag"]
		self.assertEqual(self.get(NEAR, seen=tag).status_code, 304)
		frappe.db.delete("User Permission", {"user": NEAR})
		self.scope_to(NEAR, ELSEWHERE)
		self.assert_refused(NEAR)
		self.assert_refused(NEAR, seen=tag)

	def test_the_two_gates_let_the_same_people_in(self):
		def gates(user) -> tuple[bool, bool]:
			doc = frappe.get_doc(TASK, self.task)
			try:
				self.as_user(user, design_board._reader, doc)
				sheet = True
			except frappe.PermissionError:
				sheet = False
			return sheet, self.as_user(user, design_board._may_see_mockup, doc)

		expected = {
			DRAWER: True,
			DESIGNER_B: True,
			APPROVER: True,
			NEAR: True,
			FAR: False,
			PARTNER: False,
			OUTSIDER: False,
		}
		for user, allowed in expected.items():
			with self.subTest(user=user):
				self.assertEqual(gates(user), (allowed, allowed))
		# The store of the board moves away from the designers, who then hold no line of it either.
		for user in (DRAWER, DESIGNER_B):
			self.scope_to(user, ELSEWHERE)
		frappe.db.set_value(STORE, self.board_store, "channel_store", self.store())
		for user in (DRAWER, DESIGNER_B):
			with self.subTest(moved=user):
				sheet, seen = gates(user)
				self.assertEqual(sheet, seen)
		allows = design_board.access.allows
		with patch.object(
			design_board.access,
			"allows",
			side_effect=lambda feature, *args: feature != design_board.FULFILLMENT and allows(feature, *args),
		):
			self.assertEqual(gates(NEAR), (False, False))


class TestWhatIsShown(MockupCase):
	def test_the_file_is_served_by_the_type_of_its_bytes(self):
		for kind, name, media in (
			("JPEG", "a.jpg", "image/jpeg"),
			("MPO", "c.jpg", "image/jpeg"),
			("WEBP", "b.webp", "image/webp"),
		):
			self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Fix")
			data = phone_jpeg() if kind == "MPO" else picture(kind)
			file = self.as_user(DRAWER, private_upload, data, name)
			self.hand_in(self.task, data=self.master(pixel=(*os.urandom(3), 255)), mockups=[file.name])
			answer = self.get()
			with self.subTest(kind):
				self.assertEqual((answer.content_type, answer.get_data()), (media, data))
		headers = answer.headers
		self.assertEqual(headers["Cache-Control"], "private, no-cache")
		self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
		self.assertEqual(headers["Content-Disposition"], "inline")
		self.assertEqual(headers["ETag"], f'"{file.content_hash}-file"')
		again = self.get(seen=headers["ETag"])
		self.assertEqual((again.status_code, again.get_data()), (304, b""))
		self.assertEqual(self.get(seen='"other"').status_code, 200)

	def test_the_thumbnail_is_shown_once_made_and_the_file_until_then(self):
		small = webp()

		def bucket(status=200, body=small):
			answer = MagicMock(status_code=status, iter_content=lambda _size: iter([body]))
			answer.__enter__.return_value = answer
			return answer

		with patch.object(thumbs, "public_base", return_value=BASE):
			with patch.object(requests, "get", return_value=bucket()) as asked:
				answer = self.get()
			self.assertEqual((answer.content_type, answer.get_data()), ("image/webp", small))
			self.assertEqual(answer.headers["ETag"], f'"{self.file.content_hash}-thumb"')
			self.assertEqual(
				asked.call_args.args, (f"{BASE}/{task_cover.thumb_key(self.file.content_hash)}",)
			)
			self.assertEqual(asked.call_args.kwargs["timeout"], 3)
			for reason, answered in {
				"not made": {"return_value": bucket(404)},
				"no picture": {"return_value": bucket(body=b"<html>")},
				"too large": {"return_value": bucket(body=small + bytes(task_cover.READ_BYTES))},
				"down": {"side_effect": requests.ConnectionError},
				"slow": {"side_effect": requests.Timeout},
			}.items():
				with self.subTest(reason), patch.object(requests, "get", **answered):
					answer = self.get()
					self.assertEqual((answer.content_type, answer.get_data()), ("image/png", self.data))

	def test_a_newer_round_without_a_mockup_never_shows_the_older_one(self):
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Fix")
		self.hand_in(self.task, data=self.master(pixel=(10, 20, 30, 255)))
		self.assertTrue(frappe.db.get_value(ROUND, {"parent": self.task, "round_no": 1}, "mockup_files"))
		self.assert_refused()

	def test_only_the_file_of_the_mockup_counts(self):
		"""Another File of the same URL, on the same task, is not it."""
		other = self.as_user(DRAWER, private_upload, self.data, "other.png")
		frappe.db.set_value(
			"File",
			other.name,
			{"file_url": self.file.file_url, "attached_to_doctype": TASK, "attached_to_name": self.task},
		)
		tag = self.get().headers["ETag"]
		self.assertEqual(self.get(seen=tag).status_code, 304)
		for change in (
			{"attached_to_name": "elsewhere"},
			{"attached_to_field": None},
			{"is_private": 0},
			{"file_url": "/files/mockup.png"},
		):
			before = frappe.db.get_value("File", self.file.name, list(change), as_dict=True)
			frappe.db.set_value("File", self.file.name, change)
			with self.subTest(change):
				self.assert_refused()
				self.assert_refused(seen=tag)
			frappe.db.set_value("File", self.file.name, before)
		self.assertEqual(self.get().status_code, 200)
		frappe.db.delete("File", {"name": self.file.name})
		self.assert_refused()
		self.assert_refused(seen=tag)

	def test_bytes_that_are_gone_or_no_picture_are_the_same_refusal(self):
		file = type(self.file)
		for reason, given in {
			"gone": {"side_effect": FileNotFoundError},
			"no answer": {"side_effect": design_board.StorageUnavailable},
			"no picture": {"return_value": b"text"},
			"GIF": {"return_value": picture("GIF")},
		}.items():
			with self.subTest(reason), patch.object(file, "get_content", **given):
				self.assert_refused()

	def test_the_small_picture_and_the_file_are_the_same_work(self):
		self.assertEqual(Image.open(io.BytesIO(self.get().get_data())).size, (8, 8))


class TestItWaitsForNobody(MockupCase):
	"""A second real connection holds a task of the same design, as a hand-in under way does. It is a row only that
	connection has written, so nothing is committed and its rollback removes it."""

	def setUp(self):
		before = frappe.db.sql("select @@session.innodb_lock_wait_timeout")[0][0]
		frappe.db.sql("set session innodb_lock_wait_timeout = 1")
		self.addCleanup(frappe.db.sql, "set session innodb_lock_wait_timeout = %s", (before,))
		super().setUp()

	def claimed(self, user=DRAWER) -> str:
		"""Written as it is: to open and to claim a task takes locks that would keep the other connection's row out."""
		name = frappe.generate_hash(length=10)
		self.write(name, "done")
		return name

	def hand_in(self, task: str, mockups=()):
		(name,) = mockups
		url = frappe.db.get_value("File", name, "file_url")
		self.as_user(DRAWER, design_task._attach, task, [(name, url)], design_task.MOCKUP)
		frappe.get_doc(
			{
				"doctype": ROUND,
				"parent": task,
				"parenttype": TASK,
				"parentfield": "rounds",
				"idx": 1,
				"round_no": 1,
				"mockup_files": url,
			}
		).db_insert()

	def write(self, name: str, status: str) -> None:
		frappe.db.sql(
			"insert into `tabVET Design Task` (name, creation, requested_at, work_type, status, is_legacy, "
			"design_store, order_line, order_design, placement, rounds_count, has_mockup) "
			"values (%s, now(), now(), 'order', %s, 0, %s, %s, %s, 'front', 1, 1)",
			(name, status, self.board_store, self.line, DESIGN),
		)

	def test_the_picture_opens_while_a_task_of_the_design_is_held_and_locks_nothing(self):
		site, held, done, failure = frappe.local.site, threading.Event(), threading.Event(), []

		def run():
			frappe.init(site=site)
			frappe.connect()
			try:
				self.write("deskheld02", "in_progress")
				held.set()
				done.wait(WAIT)
			except Exception as error:  # read below
				failure.append(error)
				held.set()
			finally:
				frappe.db.rollback()
				frappe.destroy()

		thread = threading.Thread(target=run)
		thread.start()
		self.addCleanup(thread.join, WAIT)
		self.addCleanup(done.set)
		self.assertTrue(held.wait(WAIT))
		self.assertEqual(failure, [])
		asked = []
		with (
			patch.object(thumbs, "public_base", return_value=BASE),
			# The database is not read once the bucket is asked: what it was asked until then is all there is.
			patch.object(task_cover, "read_thumb", side_effect=lambda _url: asked.append(sql.call_count)),
			patch.object(frappe.db, "sql", wraps=frappe.db.sql) as sql,
		):
			frappe.set_user(NEAR)
			try:
				answer = design_board.mockup(self.task)
			finally:
				reads = [str(call.args[0]).lower() for call in sql.call_args_list]
				frappe.set_user("Administrator")
		self.assertEqual(answer.get_data(), self.data)
		self.assertEqual(asked, [len(reads)])
		self.assertFalse([read for read in reads if "for update" in read or "lock in share" in read])
		# The sheet of the same task waits for it.
		with self.assertRaises(frappe.QueryTimeoutError):
			self.as_user(NEAR, design_board.task, self.task)
