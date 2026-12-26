"""The reference picture a card shows while its task has no cover (`brief_image`): which picture and of which tasks, its
small private copy, which is no File and which nobody reads but by the address that asks each time who opens it, and that
nothing of a brief reaches the public bucket."""

import base64
import io
import os
import threading
from unittest.mock import patch

import frappe
from frappe.api import v1, v2
from frappe.desk.form.load import getdoc
from frappe.tests import IntegrationTestCase
from PIL import Image
from redis.exceptions import RedisError
from vet_erp.contract import storage, testing, thumbs
from vet_erp.contract.testing import PARTNER_ROLE
from werkzeug.test import EnvironBuilder
from werkzeug.wrappers import Request

from vet_design_board import brief_image, design_task, design_task_notice, task_cover
from vet_design_board.design_board_setup import BRIEF, SKU, TASK
from vet_design_board.screens import design_board, design_queue
from vet_design_board.tests.design_board_testing import (
	CHANNEL_B,
	DRAWER,
	LEAD,
	OUTSIDER,
	SELLER_A,
	SELLER_B,
	private_upload,
)
from vet_design_board.tests.test_design_task_flow import LINK, TaskCase

PARTNER = testing.email("desboard-brief-partner")
EVERY_ROLE = testing.email("desboard-brief-every-role")
BASE = "https://thumb.example.test"
METHOD = "vet_design_board.screens.design_board.brief_picture"


def image(color, fmt: str = "PNG", size=(1600, 800)) -> bytes:
	out = io.BytesIO()
	Image.new("RGB", size, color).save(out, fmt)
	return out.getvalue()


class BriefCase(TaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		testing.make_user(PARTNER, (PARTNER_ROLE,))
		roles = frappe.get_all("Role", {"name": ["not in", ["Administrator", "Guest", "All"]]}, pluck="name")
		testing.make_user(EVERY_ROLE, tuple(roles))

	def setUp(self):
		super().setUp()
		for patcher in (
			patch.object(thumbs, "enabled", return_value=True),
			patch.object(thumbs, "public_base", return_value=BASE),
			patch.object(task_cover, "_commit"),
		):
			patcher.start()
			self.addCleanup(patcher.stop)
		putting = patch.object(thumbs, "put")
		self.put = putting.start()
		self.addCleanup(putting.stop)

	def upload(self, color, user=SELLER_A, **kwargs):
		return self.as_user(user, self.private_file, image(color, **kwargs))

	def briefed(self, color=(20, 21, 22), made: bool = True, **values) -> tuple[str, str]:
		"""A task asked for with one reference picture, and the URL of the picture; `made`: its job has run."""
		file = self.upload(color)
		task = self.new(reference_files=[file.name], **{"designer": DRAWER, **values})["task"]
		if made:
			brief_image.make(task)
		return task, file.file_url

	def mark(self, task: str, color=(20, 21, 22)):
		"""A File of the task marked as the customer's photo; the default is the picture of `briefed` itself."""
		return frappe.get_doc(
			{
				"doctype": "File",
				"file_name": "customer.png",
				"content": image(color),
				"is_private": 1,
				"attached_to_doctype": TASK,
				"attached_to_name": task,
				"attached_to_field": task_cover.CUSTOMER_FIELD,
			}
		).insert(ignore_permissions=True)

	def held(self, task: str) -> frappe._dict | None:
		return frappe.db.get_value(
			BRIEF, task, ["name", "source_file", "source_hash", "content"], as_dict=True
		)

	def source(self, task: str) -> str | None:
		found = brief_image.sources([task]).get(task)
		return found.file_url if found else None

	def card(self, task: str, user=SELLER_A) -> dict:
		rows = self.as_user(user, design_board.rows, None, 0, 100)["rows"]
		return next(row for row in rows if row.name == task)

	def get(self, task: str, user=SELLER_A, seen: str | None = None):
		headers = {"If-None-Match": seen} if seen else {}
		before = getattr(frappe.local, "request", None)
		frappe.local.request = Request(EnvironBuilder(headers=headers).get_environ())
		try:
			return self.as_user(user, design_board.brief_picture, task)
		finally:
			frappe.local.request = before

	def assert_refused(self, task: str, user=SELLER_A, **kwargs) -> None:
		with self.assertRaises(frappe.PermissionError) as raised:
			self.get(task, user, **kwargs)
		self.assertEqual((type(raised.exception), str(raised.exception)), (frappe.PermissionError, ""))

	def submit(self, task: str, seen: str = "todo", **kwargs) -> None:
		if seen == "todo":
			self.as_user(DRAWER, design_task.claim, task, "todo")
			seen = "in_progress"
		self.as_user(DRAWER, design_task.submit, task, seen, **kwargs)


class TestWhichPicture(BriefCase):
	def test_the_oldest_picture_of_whoever_wrote_the_brief(self):
		task = self.new()["task"]
		self.assertIsNone(self.source(task))
		first = self.upload((1, 2, 3), user="Administrator")
		self.as_user("Administrator", design_task.update, task, "todo", {"reference_files": [first.name]})
		self.assertEqual(self.source(task), first.file_url)
		more = self.upload((4, 5, 6))
		self.as_user(SELLER_A, design_task.update, task, "todo", {"reference_files": [more.name]})
		self.assertEqual(self.source(task), first.file_url)
		with patch.object(task_cover, "MAX_BYTES", 1):
			self.assertIsNone(self.source(task))
		frappe.db.set_value("File", first.name, "file_url", "/private/files/brief.pdf")
		self.assertEqual(self.source(task), more.file_url)

	def test_never_of_an_order_a_personalized_or_a_lark_task(self):
		self.assertIsNone(self.source(self.briefed((60, 61, 62), personalized=1)[0]))
		task, url = self.briefed()
		sku = self.field(task, "sku_ref")
		for doctype, name, values in (
			(TASK, task, {"work_type": "order"}),
			(TASK, task, {"personalized": 1}),
			(TASK, task, {"is_legacy": 1}),
			(SKU, sku, {"personalized": 1}),
		):
			with self.subTest(doctype=doctype, **values):
				before = frappe.db.get_value(doctype, name, list(values), as_dict=True)
				self.assertEqual(self.source(task), url)
				self.assertEqual(self.get(task).status_code, 200)
				frappe.db.set_value(doctype, name, values)
				self.assertIsNone(self.source(task))
				# At once, though the copy is still there: no card gives an address that would be refused.
				self.assertIsNotNone(self.held(task))
				self.assertIsNone(self.card(task)["cover"])
				self.assert_refused(task)
				self.assertEqual(brief_image.make(task), "cleared")
				self.assertIsNone(self.card(task)["cover"])
				frappe.db.set_value(doctype, name, before)
				self.assertEqual(brief_image.make(task), "made")

	def test_never_a_customers_photo_of_the_task(self):
		task, url = self.briefed()
		self.assertEqual(self.source(task), url)
		self.assertEqual(self.mark(task).file_url, url)
		self.assertIsNone(self.source(task))
		self.assertIsNone(self.held(task))
		self.assertIsNone(self.card(task)["cover"])
		self.assert_refused(task)

	def assert_withheld(self, task: str) -> None:
		"""The original is still on the task with no mark beside it, and is shown by nothing, now or after another run."""
		marks = {"attached_to_name": task, "attached_to_field": task_cover.CUSTOMER_FIELD}
		self.assertFalse(frappe.db.exists("File", marks))
		self.assertTrue(
			frappe.db.exists("File", {"attached_to_name": task, "attached_to_field": ["is", "not set"]})
		)
		more = self.upload((70, 71, 72))
		self.as_user(SELLER_A, design_task.update, task, "todo", {"reference_files": [more.name]})
		self.assertIsNone(self.source(task))
		self.assertEqual(brief_image.make(task), "unchanged")
		with patch.object(brief_image, "make", wraps=brief_image.make) as made:
			brief_image.backfill()
		self.assertNotIn(task, [call.args[0] for call in made.call_args_list])
		self.assertIsNone(self.held(task))
		self.assertIsNone(self.card(task)["cover"])
		self.assert_refused(task)

	def test_a_customers_photo_keeps_the_brief_off_the_card_after_its_mark_is_gone(self):
		for made in (True, False):  # the copy was there before the mark, or never made
			with self.subTest(made=made):
				task = self.briefed(made=made)[0]
				photo = self.mark(task)
				frappe.delete_doc("File", photo.name, ignore_permissions=True)
				self.assert_withheld(task)

	def test_a_mark_from_before_the_task_kept_it_is_kept_when_it_is_taken_off(self):
		task = self.briefed(made=False)[0]
		photo = self.mark(task)
		frappe.db.set_value(TASK, task, "brief_picture_withheld", 0)  # as after the migrate
		frappe.delete_doc("File", photo.name, ignore_permissions=True)
		self.assert_withheld(task)

	def test_a_mark_put_on_a_file_that_was_there_is_kept_by_the_next_run(self):
		task = self.briefed()[0]
		photo = self.upload((5, 6, 7))
		mark = {"attached_to_doctype": TASK, "attached_to_name": task}
		frappe.db.set_value("File", photo.name, {**mark, "attached_to_field": task_cover.CUSTOMER_FIELD})
		self.assertIsNone(self.card(task)["cover"])
		self.assert_refused(task)
		brief_image.backfill()
		frappe.db.set_value("File", photo.name, "attached_to_field", None)
		self.assert_withheld(task)

	def test_the_open_boards_are_told_of_a_copy_that_is_withheld(self):
		task = self.briefed()[0]
		plain = self.briefed((30, 31, 32), made=False)[0]
		with patch.object(design_task_notice, "tell_board") as told:
			photo = self.mark(task)
			told.assert_called_once_with(task)
			frappe.delete_doc("File", photo.name, ignore_permissions=True)
			brief_image.make(task, tell=True)
			self.mark(plain)  # no card showed it
			told.assert_called_once()
		# After the commit, as every event of the board.
		task = self.briefed((33, 34, 35))[0]
		with patch.object(frappe, "publish_realtime") as published:
			self.mark(task)
		events = [c for c in published.call_args_list if c.args[1:] == ({"task": task},)]
		self.assertIn(SELLER_A, [c.kwargs["user"] for c in events])
		self.assertTrue(all(c.kwargs["after_commit"] for c in events))

	def test_the_backfill_keeps_the_marks_from_before_whether_there_is_a_copy_or_not(self):
		tasks = [self.briefed((40 + i, 1, 1), made=i % 2 == 0)[0] for i in range(5)]
		photos = [self.mark(task, (40 + i, 1, 1)) for i, task in enumerate(tasks)]
		# As after the migrate: the marks are there and no task keeps them.
		frappe.db.set_value(TASK, {"name": ["in", tasks]}, "brief_picture_withheld", 0)
		with (
			patch.object(brief_image, "BATCH", 2),
			patch.object(brief_image, "withhold", wraps=brief_image.withhold) as kept,
		):
			brief_image.backfill()
			batches = [call.args[0] for call in kept.call_args_list]
			self.assertLessEqual(max(map(len, batches)), 2)
			self.assertLessEqual(set(tasks), {name for names in batches for name in names})
			kept.reset_mock()
			brief_image.backfill()
			kept.assert_not_called()
		for photo in photos:
			# Taken off by a way that tells the task nothing.
			frappe.db.delete("File", {"name": photo.name})
		for task in tasks:
			self.assert_withheld(task)

	def test_a_result_with_the_bytes_of_the_reference_is_a_result_for_everybody(self):
		task, url = self.briefed()
		result = self.upload((20, 21, 22), DRAWER)
		self.assertEqual(result.file_url, url)
		self.submit(task, result_files=[result.name])
		self.assertIsNone(self.source(task))
		self.assertIsNone(self.card(task)["cover"])
		self.assert_refused(task)
		self.assertGreaterEqual(brief_image.backfill()["cleared"], 1)
		self.assertIsNone(self.held(task))
		# The next picture of the brief takes its place, by the backfill too.
		other = self.upload((21, 21, 22))
		frappe.db.set_value("File", other.name, {"attached_to_doctype": TASK, "attached_to_name": task})
		brief_image.backfill()
		self.assertEqual(self.held(task).source_file, other.name)
		self.assertIn("brief_picture", self.card(task)["cover"])
		self.assertEqual(self.get(task).status_code, 200)

	def test_the_job_the_list_the_address_and_the_backfill_give_the_same_answer(self):
		def value(**values):
			return lambda task: frappe.db.set_value(TASK, task, values)

		def sku(task):
			frappe.db.set_value(SKU, self.field(task, "sku_ref"), "personalized", 1)

		def unmarked(task):
			frappe.delete_doc("File", self.mark(task).name, ignore_permissions=True)

		def removed(task):
			file = frappe.db.get_value("File", {"attached_to_name": task})
			frappe.delete_doc("File", file, ignore_permissions=True)

		def shared(task):
			self.submit(task, result_files=[self.upload((20, 21, 22), DRAWER).name])

		def covered(task):
			design_task.set_cover(task, "/private/files/r.png", "site/abc/cover/1.webp")

		cases = {
			"a design": (lambda task: None, True),
			"another kind": (value(work_type="video"), True),
			"an order": (value(work_type="order"), False),
			"personalized": (value(personalized=1), False),
			"a personalized SKU": (sku, False),
			"legacy": (value(is_legacy=1), False),
			"marked": (self.mark, False),
			"mark removed": (unmarked, False),
			"source removed": (removed, False),
			"shared URL": (shared, False),
			"a cover": (covered, True),
		}

		def answers(task) -> dict:
			"""What the list and the address say, each asked as a person does."""
			cover = self.card(task)["cover"] or ""
			try:
				address = self.get(task).status_code == 200
			except frappe.PermissionError:
				address = False
			return {"list": "brief_picture" in cover, "address": address}

		for case, (change, expected) in cases.items():
			for made in (True, False):
				with self.subTest(case, made=made):
					task = self.briefed(made=made)[0]
					change(task)
					self.assertIn(task, frappe.get_all(TASK, pluck="name"))
					# A cover wins on the list alone: the copy is kept for when the cover goes.
					told = {"list": expected and case != "a cover", "address": expected}
					if made:
						self.assertEqual(answers(task), told)
					with patch.object(brief_image, "make", wraps=brief_image.make) as run:
						brief_image.backfill()
					ran = task in [call.args[0] for call in run.call_args_list]
					self.assertEqual(self.held(task) is not None, expected)
					self.assertEqual(answers(task), told)
					# The job agrees with what the backfill left, and left alone what was right.
					self.assertEqual(brief_image.make(task), "unchanged")
					if made and expected:
						self.assertFalse(ran)
					if case == "a cover":
						design_task.set_cover(task, None, None)
						self.assertTrue(answers(task)["list"])

	def test_another_file_or_a_comment_withholds_nothing(self):
		task, url = self.briefed()
		doc = frappe.get_doc(TASK, task)
		self.assertEqual(doc.add_comment("Comment", "x").content, "x")
		other = self.mark(self.new()["task"])
		frappe.delete_doc("File", other.name, ignore_permissions=True)
		self.assertFalse(self.field(task, "brief_picture_withheld"))
		self.assertEqual(self.source(task), url)
		self.assertNotIn("brief_picture_withheld", self.as_user(SELLER_A, design_board.task, task))

	def test_never_a_result_or_a_mockup(self):
		task = self.new(designer=DRAWER)["task"]
		result, mockup = self.upload((80, 1, 1), DRAWER), self.upload((81, 1, 1), DRAWER)
		self.submit(task, result_files=[result.name], mockups=[mockup.name])
		self.assertIsNone(self.source(task))
		# Whoever asked may be the designer as well: the rounds say what is a result.
		frappe.db.set_value(TASK, task, "requested_by", DRAWER)
		self.assertIsNone(self.source(task))
		for edits in range(2):  # the second edit forgets the first list of the round
			fresh = self.upload((90 + edits, 1, 1), DRAWER)
			self.as_user(DRAWER, design_task.edit_submission, task, 1, edits, result_files=[fresh.name])
			self.assertIsNone(self.source(task))
		self.as_user(DRAWER, design_task.recall_submission, task, 1, 2)
		self.assertIsNone(self.source(task))
		# With no mark and in no list any more, a result is still its designer's, who wrote no brief.
		frappe.db.set_value("File", result.name, "attached_to_field", None)
		self.assertEqual(self.source(task), result.file_url)
		frappe.db.set_value(TASK, task, "requested_by", SELLER_A)
		self.assertIsNone(self.source(task))


class TestCopy(BriefCase):
	def test_a_small_copy_is_made_once_and_is_no_file(self):
		task, url = self.briefed(made=False)
		files = frappe.db.count("File")
		self.assertEqual(brief_image.make(task), "made")
		self.assertEqual(frappe.db.count("File"), files)
		row, original = (
			self.held(task),
			frappe.db.get_value("File", {"file_url": url}, ["name", "content_hash"]),
		)
		self.assertEqual((row.name, (row.source_file, row.source_hash)), (task, original))
		with Image.open(io.BytesIO(base64.b64decode(row.content))) as small:
			self.assertEqual((small.format, small.size), ("WEBP", (640, 320)))
		self.assertRegex(self.field(task, "brief_picture_version"), "^[0-9a-f]{12}$")
		with patch.object(task_cover, "_webp") as drawn:
			self.assertEqual(brief_image.make(task), "unchanged")
		drawn.assert_not_called()
		sheet = self.as_user(SELLER_A, design_board.task, task)
		self.assertEqual(sheet["reference_files"], [url])
		text = frappe.as_json(sheet)
		for hidden in ("brief_picture_version", row.content):
			self.assertNotIn(hidden, text)

	def test_a_picture_taken_off_the_task_is_refused_and_its_copy_goes(self):
		task, url = self.briefed()
		file = frappe.db.get_value("File", {"attached_to_name": task, "file_url": url})
		self.assertEqual(self.get(task).status_code, 200)
		frappe.delete_doc("File", file, ignore_permissions=True)
		self.assertTrue(self.field(task, "brief_picture_version"))
		self.assertIsNone(self.card(task)["cover"])
		self.assert_refused(task)
		self.assertEqual(brief_image.make(task), "cleared")
		self.assertIsNone(self.held(task))
		self.assertIsNone(self.card(task)["cover"])

	def test_another_picture_under_the_same_file_name_is_another_picture(self):
		name = f"brief-{frappe.generate_hash(length=8)}.png"
		first = self.as_user(SELLER_A, private_upload, image((200, 10, 10)), name)
		task = self.new(reference_files=[first.name])["task"]
		brief_image.make(task)
		before = self.get(task)
		path = first.get_full_path()
		frappe.delete_doc("File", first.name, ignore_permissions=True)
		if os.path.exists(path):  # Frappe may leave it until the commit
			os.remove(path)
		second = self.as_user(SELLER_A, private_upload, image((10, 10, 200)), name)
		self.as_user(SELLER_A, design_task.update, task, "todo", {"reference_files": [second.name]})
		self.assertEqual(second.file_url, first.file_url)
		self.assert_refused(task)
		self.assert_refused(task, seen=before.headers["ETag"])
		self.assertEqual(brief_image.make(task), "made")
		after = self.get(task, seen=before.headers["ETag"])
		self.assertEqual(after.status_code, 200)
		with Image.open(io.BytesIO(after.get_data())) as small:
			red, _green, blue = small.convert("RGB").getpixel((10, 10))
		self.assertGreater(blue, red)
		# Other bytes under the same File are another picture too.
		frappe.db.set_value("File", second.name, "content_hash", "0" * 32)
		self.assert_refused(task)

	def test_a_picture_that_cannot_be_decoded_is_logged_by_the_task_only_and_read_once(self):
		upload = self.as_user(SELLER_A, self.private_file, b"no image at all")
		task = self.new(reference_files=[upload.name])["task"]
		with patch.object(frappe, "log_error") as logged:
			self.assertEqual(brief_image.make(task), "failed")
			self.assertEqual(brief_image.make(task), "unchanged")
		logged.assert_called_once()
		self.assertEqual(logged.call_args.kwargs["message"], f"{task}: UnidentifiedImageError")
		self.assertIsNone(self.card(task)["cover"])
		self.assert_refused(task)

	def test_an_original_that_is_missing_is_tried_again_and_shows_once_it_is_back(self):
		task, url = self.briefed(made=False)
		path = frappe.get_doc("File", {"attached_to_name": task, "file_url": url}).get_full_path()
		os.rename(path, f"{path}.away")
		try:
			with patch.object(frappe, "log_error") as logged:
				self.assertEqual([brief_image.make(task) for _run in range(2)], ["failed", "failed"])
		finally:
			os.rename(f"{path}.away", path)
		self.assertEqual(logged.call_args.kwargs["message"], f"{task}: FileNotFoundError")
		self.assertIsNone(self.held(task))
		self.assertIsNone(self.card(task)["cover"])
		self.assertGreaterEqual(brief_image.backfill()["made"], 1)
		self.assertEqual(self.get(task).status_code, 200)

	def test_bytes_that_are_not_those_of_the_file_are_never_drawn_and_the_right_ones_are_once_they_are_back(
		self,
	):
		for case, bytes_ in {
			"another picture": image((250, 5, 5)),
			"damaged": image((9, 90, 9))[:60],
		}.items():
			with self.subTest(case):
				task, url = self.briefed((9, 90, 9), made=False)
				path = frappe.get_doc("File", {"attached_to_name": task, "file_url": url}).get_full_path()
				with open(path, "rb") as file:
					right = file.read()
				try:
					with open(path, "wb") as file:
						file.write(bytes_)
					with (
						patch.object(task_cover, "_webp") as drawn,
						patch.object(frappe, "log_error") as logged,
					):
						self.assertEqual([brief_image.make(task) for _run in range(2)], ["failed", "failed"])
					drawn.assert_not_called()
				finally:
					with open(path, "wb") as file:
						file.write(right)
				self.assertEqual(logged.call_args.kwargs["message"], f"{task}: OSError")
				self.assertIsNone(self.held(task))
				self.assertIsNone(self.card(task)["cover"])
				self.assert_refused(task)
				self.assertEqual(brief_image.make(task), "made")
				with Image.open(io.BytesIO(self.get(task).get_data())) as small:
					red, green, _blue = small.convert("RGB").getpixel((10, 10))
				self.assertGreater(green, red)

	def test_a_file_without_a_hash_has_nothing_to_compare(self):
		task, url = self.briefed(made=False)
		frappe.db.set_value("File", {"attached_to_name": task, "file_url": url}, "content_hash", None)
		self.assertEqual(brief_image.make(task), "made")
		self.assertTrue(self.field(task, "brief_picture_version"))
		self.assertEqual(self.get(task).status_code, 200)

	def test_a_new_original_that_is_missing_takes_the_copy_of_the_old_one_away(self):
		task, url = self.briefed()
		self.as_user(
			SELLER_A, design_task.update, task, "todo", {"reference_files": [self.upload((9, 9, 9)).name]}
		)
		frappe.delete_doc(
			"File",
			frappe.db.get_value("File", {"attached_to_name": task, "file_url": url}),
			ignore_permissions=True,
		)
		with (
			patch("frappe.core.doctype.file.file.File.get_content", side_effect=FileNotFoundError),
			patch.object(frappe, "log_error"),
		):
			self.assertEqual(brief_image.make(task), "failed")
		self.assertIsNone(self.held(task))
		self.assertIsNone(self.card(task)["cover"])

	def test_storage_that_is_down_changes_nothing_and_stops_the_backfill(self):
		task = self.briefed(made=False)[0]
		down = patch(
			"frappe.core.doctype.file.file.File.get_content", side_effect=storage.StorageUnavailable("down")
		)
		for run in (lambda: brief_image.make(task), brief_image.backfill):
			with down, self.assertRaises(storage.StorageUnavailable):
				run()
		self.assertIsNone(self.held(task))
		self.assertEqual(brief_image.make(task), "made")

	def test_nothing_is_written_when_the_task_or_its_picture_changed_while_the_copy_was_drawn(self):
		real = task_cover._webp

		def make_while(change) -> str:
			def drawn(data):
				change()
				return real(data)

			with patch.object(task_cover, "_webp", side_effect=drawn):
				return brief_image.make(task)

		task = self.briefed(made=False)[0]
		self.assertEqual(
			make_while(lambda: frappe.db.set_value(TASK, task, "personalized", 1)),
			"stale",
		)
		self.assertIsNone(self.held(task))
		frappe.db.set_value(TASK, task, "personalized", 0)
		self.assertEqual(make_while(lambda: frappe.db.delete(TASK, {"name": task})), "unchanged")
		self.assertIsNone(self.held(task))

	def test_the_row_goes_with_its_task(self):
		task = self.briefed()[0]
		frappe.db.delete(TASK, {"name": task})
		self.assertIsNotNone(self.held(task))
		brief_image.backfill()
		self.assertIsNone(self.held(task))

	def test_it_is_queued_when_a_brief_is_made_with_pictures_or_gets_more(self):
		with patch.object(brief_image, "queue") as queued:
			plain = self.new()["task"]
			self.as_user(SELLER_A, design_task.update, plain, "todo", {"theme": "Noel"})
			queued.assert_not_called()
			task = self.briefed(made=False)[0]
			queued.assert_called_once_with(task)
			more = self.upload((4, 5, 6))
			self.as_user(SELLER_A, design_task.update, plain, "todo", {"reference_files": [more.name]})
			queued.assert_called_with(plain)
		with patch.object(frappe, "enqueue", side_effect=RedisError("down")) as enqueued:
			brief_image.queue(task)
		self.assertEqual(enqueued.call_args.args, ("vet_design_board.brief_image.make",))
		self.assertTrue(enqueued.call_args.kwargs["enqueue_after_commit"])
		with patch.object(design_task_notice, "tell_board") as told:
			brief_image.make(task, tell=True)
			brief_image.make(task, tell=True)
		told.assert_called_once_with(task)

	def test_the_backfill_makes_the_copies_of_the_tasks_that_exist(self):
		task, _url = self.briefed(made=False)
		personalized = self.briefed((60, 61, 62), made=False, personalized=1)[0]
		stale = self.briefed((63, 64, 65))[0]
		frappe.db.set_value(TASK, stale, "personalized", 1)
		with patch.object(brief_image, "make", wraps=brief_image.make) as made:
			counts = brief_image.backfill()
		reached = {call.args[0] for call in made.call_args_list}
		self.assertLessEqual({task, stale}, reached)
		self.assertNotIn(personalized, reached)
		self.assertIsNotNone(self.held(task))
		self.assertIsNone(self.held(stale))
		self.assertGreaterEqual(counts["made"], 1)
		self.assertGreaterEqual(counts["cleared"], 1)
		again = brief_image.backfill()
		self.assertEqual((again["made"], again["cleared"], again["failed"]), (0, 0, 0))

	def test_the_backfill_reads_a_batch_at_a_time_and_a_second_run_goes_on_where_one_stopped(self):
		brief_image.backfill()  # what other tests left
		tasks = sorted(self.briefed((i, 7, 7), made=False)[0] for i in range(5))
		# None of these is a candidate: no picture, a result only, no image.
		plain, handed_in = self.new()["task"], self.new(designer=DRAWER)["task"]
		self.submit(handed_in, result_files=[self.upload((77, 1, 1), DRAWER).name])
		self.assertIn(plain, frappe.get_all(TASK, pluck="name"))
		real, down = brief_image.make, []

		def stops(task):
			if len(down) == 3:
				raise storage.StorageUnavailable("down")
			down.append(task)
			return real(task)

		with patch.object(brief_image, "BATCH", 2):
			with (
				patch.object(brief_image, "make", side_effect=stops),
				self.assertRaises(storage.StorageUnavailable),
			):
				brief_image.backfill()
			self.assertEqual(down, tasks[:3])
			with (
				patch.object(brief_image, "make", wraps=real) as made,
				patch.object(brief_image, "sources", wraps=brief_image.sources) as asked,
			):
				counts = brief_image.backfill()
			self.assertEqual([call.args[0] for call in made.call_args_list], tasks[3:])
			self.assertEqual((counts["checked"], counts["made"]), (2, 2))
			self.assertLessEqual(max(len(call.args[0]) for call in asked.call_args_list), 2)
			# Copies no longer wanted are found across batches too, and the good ones are left alone.
			for task in (tasks[0], tasks[4]):
				frappe.db.set_value(TASK, task, "personalized", 1)
			with patch.object(brief_image, "make", wraps=real) as made:
				self.assertEqual(brief_image.backfill()["cleared"], 2)
			self.assertEqual([call.args[0] for call in made.call_args_list], [tasks[0], tasks[4]])

	def test_the_backfill_passes_a_task_that_fails(self):
		first, second = sorted(self.briefed(color, made=False)[0] for color in ((1, 1, 1), (2, 2, 2)))
		real = brief_image.make

		def flaky(task):
			if task == first:
				raise KeyError("broken EXIF")
			return real(task)

		with (
			patch.object(brief_image, "make", side_effect=flaky),
			patch.object(frappe, "log_error"),
			patch.object(frappe.db, "rollback"),
		):
			self.assertGreaterEqual(brief_image.backfill()["failed"], 1)
		self.assertIsNotNone(self.held(second))


class TestAddress(BriefCase):
	def test_the_readers_of_the_task_get_the_picture_and_only_their_browser_keeps_it(self):
		task, _url = self.briefed()
		for user in (SELLER_A, DRAWER):
			with self.subTest(user=user):
				answer = self.get(task, user)
				self.assertEqual((answer.status_code, answer.content_type), (200, "image/webp"))
				with Image.open(io.BytesIO(answer.get_data())) as small:
					self.assertEqual(small.size, (640, 320))
				self.assertEqual(answer.headers["Cache-Control"], "private, no-cache")
				self.assertEqual(answer.headers["X-Content-Type-Options"], "nosniff")

	def test_a_right_is_asked_for_at_each_opening_an_unchanged_picture_included(self):
		task, _url = self.briefed()
		tag = self.get(task).headers["ETag"]
		again = self.get(task, seen=tag)
		self.assertEqual((again.status_code, again.get_data()), (304, b""))
		for user in (SELLER_B, OUTSIDER, PARTNER, "Guest"):
			with self.subTest(user=user):
				self.assert_refused(task, user)
				self.assert_refused(task, user, seen=tag)
		with patch.object(design_board, "_reads", return_value=False):
			self.assert_refused(task, seen=tag)

	def test_an_unchanged_picture_is_answered_without_reading_its_content(self):
		task, _url = self.briefed()
		tag = self.get(task).headers["ETag"]
		with patch.object(brief_image, "content_of", wraps=brief_image.content_of) as read:
			self.assertEqual(self.get(task, seen=tag).status_code, 304)
			read.assert_not_called()
			self.assertEqual(self.get(task, seen='"other"').status_code, 200)
			read.assert_called_once_with(task)

		def columns(seen: str | None) -> list[bool]:
			"""Of each question to the table of the copies, whether it asks for the content."""
			with patch.object(frappe.db, "sql", wraps=frappe.db.sql) as sql:
				self.get(task, seen=seen)
			asked = [str(call.args[0]) for call in sql.call_args_list]
			return ["`content`" in query for query in asked if f"tab{BRIEF}" in query]

		self.assertEqual((columns(tag), columns(None)), ([False], [False, True]))

	def test_the_address_changes_with_the_picture_and_the_task_alone_decides(self):
		task, url = self.briefed()
		before = self.card(task)["cover"]
		brief_image.backfill()
		self.assertEqual(self.card(task)["cover"], before)
		new = self.upload((9, 9, 200))
		self.as_user(SELLER_A, design_task.update, task, "todo", {"reference_files": [new.name]})
		old = frappe.db.get_value("File", {"attached_to_name": task, "file_url": url})
		frappe.delete_doc("File", old, ignore_permissions=True)
		self.assertEqual(brief_image.make(task), "made")
		after = self.card(task)["cover"]
		self.assertNotEqual(after, before)
		self.assertEqual(after.split("&v=")[0], before.split("&v=")[0])
		right = self.get(task).get_data()
		for version in (before.split("&v=")[1], "", "x"):
			with self.subTest(version=version):
				given = self.as_user(SELLER_A, design_board.brief_picture, task, version)
				self.assertEqual(given.get_data(), right)
				with self.assertRaises(frappe.PermissionError):
					self.as_user(OUTSIDER, design_board.brief_picture, task, version)

	def test_one_role_in_two_stores_reads_the_pictures_of_its_own(self):
		self.store("XYB", CHANNEL_B)
		tasks = {
			user: self.new(user=user, design_store=store, reference_files=[self.upload(color, user).name])[
				"task"
			]
			for user, store, color in ((SELLER_A, "ABC", (1, 2, 3)), (SELLER_B, "XYB", (3, 2, 1)))
		}
		self.assertEqual(set(frappe.get_roles(SELLER_A)), set(frappe.get_roles(SELLER_B)))
		for owner, task in tasks.items():
			self.assertEqual(brief_image.make(task), "made")
			for user in tasks:
				with self.subTest(owner=owner, user=user):
					if user == owner:
						self.assertEqual(self.get(task, user).status_code, 200)
					else:
						self.assert_refused(task, user)

	def test_whatever_is_missing_is_the_same_refusal(self):
		self.assert_refused("no-such-task")
		self.assert_refused(self.new()["task"])
		self.assert_refused(self.briefed(made=False)[0])
		task, _url = self.briefed()
		answer = self.get(task)
		self.assertEqual(answer.status_code, 200)
		tag = answer.headers["ETag"]

		def assert_nothing_is_shown() -> None:
			self.assertTrue(self.field(task, "brief_picture_version"))
			self.assertIsNone(self.card(task)["cover"])
			self.assert_refused(task)
			self.assert_refused(task, seen=tag)

		# A copy made from another File, or from other bytes of this one, and then no copy at all.
		made_from = frappe.db.get_value(BRIEF, task, ["source_file", "source_hash"], as_dict=True)
		for values in ({"source_file": "another"}, {"source_hash": "0" * 32}):
			with self.subTest(**values):
				frappe.db.set_value(BRIEF, task, values)
				assert_nothing_is_shown()
				frappe.db.set_value(BRIEF, task, made_from)
				self.assertEqual(self.get(task, seen=tag).status_code, 304)
		frappe.db.delete(BRIEF, {"name": task})
		assert_nothing_is_shown()
		# The next run makes it again.
		brief_image.backfill()
		self.assertIn("brief_picture", self.card(task)["cover"])
		self.assertEqual(self.get(task).status_code, 200)

	def test_who_asked_for_the_task_and_lost_it_gets_nothing(self):
		file = self.upload((20, 21, 22))
		task = self.new(reference_files=[file.name])["task"]
		# As in the queue: the job runs as the person whose request queued it, who then owns what it writes.
		self.as_user(SELLER_A, brief_image.make, task)
		self.assertEqual(frappe.db.get_value(BRIEF, task, "owner"), SELLER_A)
		tag = self.get(task).headers["ETag"]
		user = frappe.get_doc("User", SELLER_A)
		self.addCleanup(frappe.clear_cache, user=SELLER_A)
		user.remove_roles("VET Seller")
		user.add_roles("VET Finance")
		self.assert_refused(task)
		self.assert_refused(task, seen=tag)
		self.assert_closed(task, SELLER_A)
		# And there is no File of the copy, whose owner could still open it.
		self.assertEqual(frappe.get_all("File", {"attached_to_name": task}, pluck="name"), [file.name])

	def ways(self, task: str) -> dict:
		"""The ordinary ways to read the record `task` of the copies, its content included."""
		return {
			"client.get": lambda: frappe.client.get(BRIEF, task),
			"client.get_value": lambda: frappe.client.get_value(BRIEF, "content", task),
			"client.get_list": lambda: frappe.client.get_list(BRIEF, fields=["name", "content"]),
			"get_list": lambda: frappe.get_list(BRIEF, fields=["name", "content"]),
			"REST v1": lambda: v1.read_doc(BRIEF, task),
			"REST v2": lambda: v2.read_doc(BRIEF, task),
			"Desk": lambda: getdoc(BRIEF, task),
		}

	def assert_closed(self, task: str, user: str) -> None:
		"""Each of them refuses `user` for want of the right, and nothing else: the Administrator gets the content by the same
		call."""
		self.assertFalse(frappe.has_permission(BRIEF, "read", task, user=user))
		content = self.held(task).content
		for way, read in self.ways(task).items():
			with self.subTest(way=way, user=user):
				self.assertIn(content, frappe.as_json([read(), frappe.local.response]))
				frappe.local.response.pop("docs", None)
				with self.assertRaises(frappe.PermissionError):
					self.as_user(user, read)
				self.assertNotIn(content, frappe.as_json(frappe.local.response))

	def test_a_list_of_tasks_leaves_the_content_out(self):
		task, _url = self.briefed()
		field = f"`tab{BRIEF}`.content"
		rows = self.as_user(SELLER_A, frappe.get_list, TASK, fields=["name", field])
		self.assertEqual([set(row) for row in rows if row.name == task], [{"name"}])
		# Nor could it be read so with the right to it: the table is no child of the task.
		with self.assertRaisesRegex(frappe.db.OperationalError, "Unknown column"):
			frappe.get_list(TASK, fields=["name", field])

	def test_no_role_reads_the_row_and_nobody_writes_it(self):
		task, _url = self.briefed()
		# Not none: Frappe would give a DocType without a permission to the System Managers.
		for table in ("DocPerm", "Custom DocPerm"):
			self.assertLessEqual(
				set(frappe.get_all(table, {"parent": BRIEF}, pluck="role")), {"Administrator"}
			)
		# The controls: the roles read tasks, a person reads this one by the same way, and the row is there to be read.
		self.assertTrue(frappe.has_permission(TASK, "read", user=EVERY_ROLE))
		self.assertEqual(self.as_user(SELLER_A, frappe.client.get, TASK, task)["name"], task)
		self.assertTrue(frappe.client.get(BRIEF, task)["content"])
		for user in (EVERY_ROLE, LEAD, SELLER_A, DRAWER, PARTNER, "Guest"):
			self.assert_closed(task, user)
		row = frappe.get_doc(BRIEF, task)
		for write in (
			lambda: row.save(ignore_permissions=True),
			lambda: frappe.get_doc({"doctype": BRIEF, "task": task}).insert(ignore_permissions=True),
		):
			with self.assertRaises(frappe.PermissionError):
				write()
		for change in (
			lambda: frappe.delete_doc(BRIEF, task, ignore_permissions=True),
			lambda: frappe.rename_doc(BRIEF, task, "other", force=True),
		):
			with self.assertRaises(frappe.ValidationError):
				change()

	def test_the_card_gives_the_address_of_this_site_on_every_list(self):
		task, _url = self.briefed()
		version = self.field(task, "brief_picture_version")
		address = f"/api/method/{METHOD}?task={task}&v={version}"
		answers = {
			"rows": self.as_user(SELLER_A, design_board.rows, None, 0, 100)["rows"],
			"by due": self.as_user(SELLER_A, design_board.rows, None, 0, 100, "due asc")["rows"],
			"with a picture": self.as_user(SELLER_A, design_board.rows, {"cover": 1}, 0, 100)["rows"],
			"grid": self.as_user(SELLER_A, design_board.grid)["rows"],
			"board": self.as_user(SELLER_A, design_board.board)["columns"]["todo"]["cards"],
			"column": self.as_user(SELLER_A, design_board.column, "todo")["cards"],
			"changed": list(self.as_user(SELLER_A, design_board.changed, [task])["cards"].values()),
			"queue": self.as_user(DRAWER, design_board.rows, design_queue.QUEUE, 0, 100)["rows"],
			"next": [self.as_user(DRAWER, design_queue.summary)["next"]],
		}
		for at, cards in answers.items():
			with self.subTest(at):
				card = next(card for card in cards if card.name == task)
				self.assertEqual((card["cover"], card["cover_full"]), (address, None))
				self.assertNotIn("brief_picture_version", card)
		plain = self.new()["task"]
		self.assertEqual((self.card(plain)["cover"], self.card(plain)["cover_full"]), (None, None))
		pictured = self.as_user(SELLER_A, design_board.rows, {"cover": 1}, 0, 100)
		self.assertNotIn(plain, {row.name for row in pictured["rows"]})
		self.assertEqual(pictured["total"], len(pictured["rows"]))

	def test_the_library_lists_no_task_by_a_picture_of_its_brief(self):
		task, _url = self.briefed()
		self.submit(task, result_links=LINK)
		self.as_user(SELLER_A, design_task.approve, task, 1)
		library = {"status": "done", "legacy": 0}
		names = {
			cover: {
				row.name
				for row in self.as_user(SELLER_A, design_board.rows, {**library, "cover": cover})["rows"]
			}
			for cover in (1, 2)
		}
		self.assertIn(task, names[1])
		self.assertNotIn(task, names[2])
		design_task.set_cover(task, "/private/files/r.png", "site/abc/cover/1.webp")
		rows = self.as_user(SELLER_A, design_board.rows, {**library, "cover": 2})["rows"]
		self.assertEqual(
			[row["cover"] for row in rows if row.name == task], [f"{BASE}/site/abc/cover/1.webp"]
		)

	def test_a_result_replaces_it_and_nothing_of_a_brief_is_put_in_the_public_bucket(self):
		task, _url = self.briefed()
		self.assertEqual(task_cover.refresh(task), "unchanged")
		task_cover.backfill()
		self.assertNotIn(task, frappe.get_all(TASK, {"cover_thumb": ["is", "set"]}, pluck="name"))
		self.put.assert_not_called()
		result = self.upload((200, 1, 1), DRAWER)
		self.submit(task, result_files=[result.name])
		self.assertIn("brief_picture", self.card(task)["cover"])
		self.assertEqual(task_cover.refresh(task), "made")
		self.put.assert_called_once()
		card = self.card(task)
		self.assertTrue(card["cover"].startswith(f"{BASE}/"))
		self.assertEqual(card["cover_full"], result.file_url)
		# The round is taken back: the card has the picture of the brief again.
		self.as_user(DRAWER, design_task.recall_submission, task, 1, 0)
		self.assertEqual(task_cover.refresh(task), "cleared")
		self.assertIn("brief_picture", self.card(task)["cover"])

	def test_a_page_of_cards_asks_the_database_as_often_whatever_shows_a_brief(self):
		def reads() -> int:
			with patch.object(frappe.db, "sql", wraps=frappe.db.sql) as sql:
				self.as_user(SELLER_A, design_board.rows, None, 0, 100)
			return sql.call_count

		tasks = [self.briefed((i, 1, 1), made=False)[0] for i in range(4)]
		reads()  # what the site keeps in memory after the first read
		none = reads()
		brief_image.make(tasks[0])
		one = reads()
		for task in tasks[1:]:
			brief_image.make(task)
		# One read for all of them, and none for a page without any.
		self.assertEqual((one, reads()), (none + 1, none + 1))


class TestTwoConnections(IntegrationTestCase):
	"""Two jobs, each on a connection of its own, see only what the other committed: a task and its picture are committed
	here, and removed at the end."""

	def setUp(self):
		super().setUp()
		self.task = f"brief-{frappe.generate_hash(length=8)}"
		frappe.get_doc(
			{
				"doctype": TASK,
				"name": self.task,
				"work_type": "design",
				"status": "todo",
				"requested_by": "Administrator",
			}
		).db_insert()
		attached = {"attached_to_doctype": TASK, "attached_to_name": self.task}
		# Bytes of its own, so that no other File shares its URL.
		name = f"{self.task}.png"
		self.file = private_upload(image(tuple(os.urandom(3))), name, **attached).name
		self.addCleanup(self.remove)
		frappe.db.commit()  # nosemgrep

	def remove(self) -> None:
		frappe.db.rollback()
		for file in frappe.get_all("File", {"attached_to_name": self.task}, pluck="name"):
			frappe.delete_doc("File", file, ignore_permissions=True)
		for doctype in (BRIEF, TASK):
			frappe.db.delete(doctype, {"name": self.task})
		frappe.db.commit()  # nosemgrep

	def rows(self) -> list:
		frappe.db.rollback()  # a new snapshot
		return frappe.get_all(BRIEF, {"task": self.task}, ["name", "source_file"], as_list=True)

	def test_two_jobs_at_once_leave_one_row(self):
		real, both, outcomes = task_cover._webp, threading.Barrier(2, timeout=30), []

		def drawn(data):
			small = real(data)
			both.wait()  # neither writes before both have drawn
			return small

		site = frappe.local.site

		def job():
			frappe.init(site=site)  # `on_another_connection` asks this thread for its site
			outcomes.append(testing.on_another_connection(lambda: brief_image.make(self.task)))

		with patch.object(task_cover, "_webp", side_effect=drawn):
			jobs = [threading.Thread(target=job) for _job in range(2)]
			for thread in jobs:
				thread.start()
			for thread in jobs:
				thread.join(60)
		self.assertCountEqual(outcomes, [{"result": "made"}, {"result": "unchanged"}])
		self.assertEqual([tuple(row) for row in self.rows()], [(self.task, self.file)])
		self.assertEqual(frappe.db.count("File", {"attached_to_name": self.task}), 1)

	def test_a_picture_another_connection_removed_meanwhile_is_not_brought_back(self):
		real = task_cover._webp

		def drawn(data):
			removed = testing.on_another_connection(
				lambda: frappe.delete_doc("File", self.file, ignore_permissions=True)
			)
			self.assertNotIn("error", removed)
			return real(data)

		with patch.object(task_cover, "_webp", side_effect=drawn):
			self.assertEqual(brief_image.make(self.task), "stale")
		self.assertEqual(list(self.rows()), [])
		self.assertFalse(frappe.db.get_value(TASK, self.task, "brief_picture_version"))
