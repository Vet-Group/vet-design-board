"""The cover of a design task's card: the image it is made from (the newest round's results first, then the Lark
results, originals and references; never the customer's photo nor an image of the brief), the WebP preview put in the
public bucket under the digest of the image, and nothing at all on a site without that bucket."""

import hashlib
import io
from unittest.mock import patch

import frappe
from PIL import Image
from redis.exceptions import RedisError

from vet_erp import storage
from vet_erp.tests.test_files_r2 import NAMESPACE, use_stub_r2
from vet_erp.vet_design import design_task, task_cover, thumb_store
from vet_erp.vet_design.design_board_setup import TASK
from vet_erp.vet_design.tests.design_board_testing import DRAWER, SELLER_A
from vet_erp.vet_design.tests.test_design_task_flow import TaskCase


def image(fmt: str = "PNG", size: tuple[int, int] = (1200, 800), color=(200, 40, 40)) -> bytes:
	out = io.BytesIO()
	Image.new("RGB", size, color).save(out, fmt)
	return out.getvalue()


class CoverCase(TaskCase):
	def setUp(self):
		super().setUp()
		self.task = self.new()["task"]

	def attach(
		self, field: str, name: str = "picture.png", data: bytes | None = None, task: str | None = None
	):
		"""A File of the task in the Lark column `field`, as the Lark copy attaches it."""
		return frappe.get_doc(
			{
				"doctype": "File",
				"file_name": name,
				"content": image() if data is None else data,
				"is_private": 1,
				"attached_to_doctype": TASK,
				"attached_to_name": task or self.task,
				"attached_to_field": field,
			}
		).insert(ignore_permissions=True)

	def hand_in(self, data: bytes) -> str:
		"""A round of the task with one result image, handed in by its designer; the URL of the image."""
		upload = self.as_user(DRAWER, self.private_file, data)
		status = self.field(self.task, "status")
		if status == "todo":
			self.as_user(DRAWER, design_task.claim, self.task, "todo")
			status = "in_progress"
		with patch.object(task_cover, "queue") as queued:
			self.as_user(DRAWER, design_task.submit, self.task, status, result_files=[upload.name])
		queued.assert_called_once_with(self.task)
		return frappe.db.get_value("File", upload.name, "file_url")

	def cover(self, task: str | None = None) -> tuple:
		return tuple(frappe.db.get_value(TASK, task or self.task, ["cover_source", "cover_thumb"]))


class TestPick(CoverCase):
	def test_the_newest_round_comes_first_then_the_lark_results_originals_and_references(self):
		self.assertIsNone(task_cover.pick(self.task))
		reference = self.attach("lark_reference", "reference.jpg", image("JPEG", color=(1, 2, 3)))
		self.assertEqual(task_cover.pick(self.task), reference.file_url)
		original = self.attach("lark_original", "original.PNG", image(color=(4, 5, 6)))
		self.assertEqual(task_cover.pick(self.task), original.file_url)
		result = self.attach("lark_result", "result.webp", image("WEBP", color=(7, 8, 9)))
		self.assertEqual(task_cover.pick(self.task), result.file_url)
		first = self.hand_in(image(color=(10, 11, 12)))
		self.assertEqual(task_cover.pick(self.task), first)
		self.as_user(SELLER_A, design_task.return_, self.task, 1, "Chữ chưa rõ")
		second = self.hand_in(image(color=(13, 14, 15)))
		self.assertNotEqual(first, second)
		self.assertEqual(task_cover.pick(self.task), second)

	def test_never_the_customer_photo_an_image_of_the_brief_a_video_or_a_file_too_large(self):
		brief = self.as_user(SELLER_A, self.private_file, image(color=(20, 21, 22)))
		task = self.new(reference_files=[brief.name])["task"]
		self.attach("lark_customer_photo", "customer.jpg", image("JPEG", color=(23, 24, 25)), task=task)
		self.attach("lark_result_video", "result.mp4", b"\x00\x00\x00\x18ftypmp42", task=task)
		self.attach("lark_result", "result.pdf", image("PDF", color=(29, 30, 31)), task=task)
		self.assertIsNone(task_cover.pick(task))
		reference = self.attach(
			"lark_reference", "reference.gif", image("GIF", color=(26, 27, 28)), task=task
		)
		with patch.object(task_cover, "MAX_BYTES", reference.file_size - 1):
			self.assertIsNone(task_cover.pick(task))
		self.assertEqual(task_cover.pick(task), reference.file_url)


class TestRefresh(CoverCase):
	def setUp(self):
		super().setUp()
		for patcher in (
			patch.object(thumb_store, "enabled", return_value=True),
			patch.object(task_cover, "_commit"),
		):
			patcher.start()
			self.addCleanup(patcher.stop)
		putting = patch.object(thumb_store, "put")
		self.put = putting.start()
		self.addCleanup(putting.stop)

	def test_an_image_becomes_a_small_webp_under_its_digest_once(self):
		result = self.attach("lark_result", "result.png", image(size=(2000, 1000)))
		self.assertEqual(task_cover.refresh(self.task), "made")
		key, content, content_type = self.put.call_args.args
		stored = frappe.get_doc("File", result.name).get_content(encodings=[])
		digest = hashlib.sha256(stored).hexdigest()
		self.assertEqual(key, thumb_store.object_key(digest, "cover", "1", "image/webp"))
		self.assertTrue(key.endswith(f"/{digest}/cover/1.webp"))
		self.assertEqual(content_type, "image/webp")
		with Image.open(io.BytesIO(content)) as made:
			self.assertEqual((made.format, made.size), ("WEBP", (640, 320)))
		self.assertEqual(self.cover(), (result.file_url, key))
		self.assertEqual(task_cover.refresh(self.task), "unchanged")
		self.put.assert_called_once()

	def test_a_better_image_replaces_the_cover_and_none_left_clears_it(self):
		reference = self.attach("lark_reference", "reference.png", image(color=(30, 31, 32)))
		self.assertEqual(task_cover.refresh(self.task), "made")
		self.assertEqual(self.cover()[0], reference.file_url)
		result = self.attach("lark_result", "result.png", image(color=(33, 34, 35)))
		self.assertEqual(task_cover.refresh(self.task), "made")
		self.assertEqual(self.cover()[0], result.file_url)
		for file in (result, reference):
			frappe.delete_doc("File", file.name, ignore_permissions=True)
		self.assertEqual(task_cover.refresh(self.task), "cleared")
		self.assertEqual(self.cover(), (None, None))

	def test_an_unreadable_image_leaves_no_cover_and_logs_the_task_only(self):
		self.attach("lark_result", "result.png", b"not an image at all")
		with patch.object(frappe, "log_error") as logged:
			self.assertEqual(task_cover.refresh(self.task), "failed")
		self.assertEqual(self.cover(), (None, None))
		self.put.assert_not_called()
		message = logged.call_args.kwargs["message"]
		self.assertTrue(message.startswith(f"{self.task}: "))
		self.assertNotIn("result", message)

	def test_the_bytes_of_an_image_in_r2_are_read_there(self):
		use_stub_r2(self)
		data = image(color=(40, 41, 42))
		url = f"/private/files/lark-{hashlib.sha256(data).hexdigest()}.png"
		storage.put(storage.object_key(url), data, "image/png")
		file = frappe.get_doc(
			{
				"doctype": "File",
				"file_name": "result.png",
				"file_url": url,
				"is_private": 1,
				"file_size": len(data),
				"attached_to_doctype": TASK,
				"attached_to_name": self.task,
				"attached_to_field": "lark_result",
			}
		)
		file.flags.copy_from_existing_file = True
		file.insert(ignore_permissions=True)
		self.assertEqual(task_cover.refresh(self.task), "made")
		self.assertTrue(
			self.put.call_args.args[0].endswith(f"/{hashlib.sha256(data).hexdigest()}/cover/1.webp")
		)
		self.assertEqual(self.cover()[0], url)

	def test_the_backfill_reaches_every_task_with_an_image_or_a_cover(self):
		with_image = self.attach("lark_original", "original.jpg", image("JPEG")).attached_to_name
		customer_only = self.new()["task"]
		self.attach("lark_customer_photo", "customer.jpg", image("JPEG"), task=customer_only)
		stale = self.new()["task"]
		design_task.set_cover(stale, "/private/files/gone.png", f"{NAMESPACE}/gone/cover/1.webp")
		with patch.object(task_cover, "refresh", wraps=task_cover.refresh) as refreshed:
			counts = task_cover.backfill()
		reached = {call.args[0] for call in refreshed.call_args_list}
		self.assertLessEqual({with_image, stale}, reached)
		self.assertNotIn(customer_only, reached)
		self.assertEqual(counts["checked"], len(refreshed.call_args_list))
		self.assertGreaterEqual(counts["made"], 1)
		self.assertGreaterEqual(counts["cleared"], 1)
		self.assertEqual(self.cover(stale), (None, None))
		self.assertIsNotNone(self.cover(with_image)[1])


class TestNoBucket(CoverCase):
	def test_a_site_without_the_preview_bucket_makes_and_queues_nothing(self):
		self.attach("lark_result", "result.png")
		with (
			patch.object(thumb_store, "enabled", return_value=False),
			patch.object(thumb_store, "put") as put,
			patch.object(frappe, "enqueue") as enqueue,
		):
			self.assertIsNone(task_cover.refresh(self.task))
			task_cover.queue(self.task)
			self.assertEqual(set(task_cover.backfill().values()), {0})
		put.assert_not_called()
		enqueue.assert_not_called()
		self.assertEqual(self.cover(), (None, None))


class TestQueue(CoverCase):
	def test_one_job_a_task_after_the_commit_and_a_queue_down_is_no_error(self):
		with (
			patch.object(thumb_store, "enabled", return_value=True),
			patch.object(frappe, "enqueue") as enqueue,
		):
			task_cover.queue(self.task)
			enqueue.side_effect = RedisError("down")
			task_cover.queue(self.task)
		kwargs = enqueue.call_args_list[0].kwargs
		self.assertEqual(enqueue.call_args_list[0].args, ("vet_erp.vet_design.task_cover.refresh",))
		self.assertEqual(
			{k: kwargs[k] for k in ("queue", "job_id", "deduplicate", "enqueue_after_commit", "task")},
			{
				"queue": "short",
				"job_id": f"design-cover:{self.task}",
				"deduplicate": True,
				"enqueue_after_commit": True,
				"task": self.task,
			},
		)
