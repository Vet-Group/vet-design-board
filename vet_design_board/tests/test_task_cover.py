"""The cover of a design task's card: the image it is made from (the newest round's results first, then the Lark
results, originals and references; never the customer's photo nor an image of the brief), the WebP preview put in the
public bucket under the digest of the image, and nothing at all on a site without that bucket."""

import hashlib
import io
from unittest.mock import patch

import frappe
from PIL import Image
from redis.exceptions import RedisError
from vet_erp.contract import storage, thumbs
from vet_erp.contract.testing import R2_NAMESPACE as NAMESPACE
from vet_erp.contract.testing import use_stub_r2

from vet_design_board import design_task, design_task_notice, task_cover
from vet_design_board.design_board_setup import TASK
from vet_design_board.tests.design_board_testing import DRAWER, SELLER_A
from vet_design_board.tests.test_design_task_flow import TaskCase


def image(fmt: str = "PNG", size: tuple[int, int] = (1200, 800), color=(200, 40, 40)) -> bytes:
	out = io.BytesIO()
	Image.new("RGB", size, color).save(out, fmt)
	return out.getvalue()


class CoverCase(TaskCase):
	def setUp(self):
		super().setUp()
		self.task = self.new(designer=DRAWER)["task"]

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
		queued.assert_called_once_with(self.task, tell=True)  # a hand-in tells the open boards of its cover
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

	def test_a_withdrawn_approval_is_no_longer_the_cover(self):
		settings = frappe.get_single("VET Design Board Settings")
		settings.last_lark_month = "2026-05"  # the test site sets none, and a withdrawal needs the fence
		settings.save(ignore_permissions=True)
		first = self.hand_in(image(color=(10, 11, 12)))
		self.as_user(SELLER_A, design_task.approve, self.task, 1)
		self.assertEqual(task_cover.pick(self.task), first)
		self.as_user(SELLER_A, design_task.withdraw_approval, self.task, 1, "Ảnh nhầm")
		self.assertIsNone(task_cover.pick(self.task))
		second = self.hand_in(image(color=(13, 14, 15)))
		self.assertEqual(task_cover.pick(self.task), second)

	def test_a_recalled_round_is_no_longer_the_cover(self):
		first = self.hand_in(image(color=(10, 11, 12)))
		self.assertEqual(task_cover.pick(self.task), first)
		with patch.object(task_cover, "queue") as queued:
			self.as_user(DRAWER, design_task.recall_submission, self.task, 1, 0)
		queued.assert_called_once_with(self.task, tell=True)
		self.assertIsNone(task_cover.pick(self.task))
		second = self.hand_in(image(color=(13, 14, 15)))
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

	def test_never_an_image_that_is_also_the_customer_photo(self):
		customer = self.attach("lark_customer_photo", "customer.jpg", image("JPEG", color=(50, 51, 52)))
		# The same bytes in the column of references: a Lark file's URL is the digest of its bytes.
		same = frappe.get_doc(
			{
				"doctype": "File",
				"file_name": "reference.jpg",
				"file_url": customer.file_url,
				"is_private": 1,
				"attached_to_doctype": TASK,
				"attached_to_name": self.task,
				"attached_to_field": "lark_reference",
			}
		)
		same.flags.copy_from_existing_file = True
		same.insert(ignore_permissions=True)
		self.assertIsNone(task_cover.pick(self.task))
		original = self.attach("lark_original", "original.png", image(color=(53, 54, 55)))
		self.assertEqual(task_cover.pick(self.task), original.file_url)


class TestRefresh(CoverCase):
	def setUp(self):
		super().setUp()
		for patcher in (
			patch.object(thumbs, "enabled", return_value=True),
			patch.object(task_cover, "_commit"),
		):
			patcher.start()
			self.addCleanup(patcher.stop)
		putting = patch.object(thumbs, "put")
		self.put = putting.start()
		self.addCleanup(putting.stop)

	def test_an_image_becomes_a_small_webp_under_its_digest_once(self):
		result = self.attach("lark_result", "result.png", image(size=(2000, 1000)))
		self.assertEqual(task_cover.refresh(self.task), "made")
		key, content, content_type = self.put.call_args.args
		stored = frappe.get_doc("File", result.name).get_content(encodings=[])
		digest = hashlib.sha256(stored).hexdigest()
		self.assertEqual(key, thumbs.object_key(digest, "cover", "1", "image/webp"))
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

	def test_only_a_cover_that_changed_for_a_hand_in_tells_the_board(self):
		reference = self.attach("lark_reference", "reference.png", image(color=(30, 31, 32)))
		with patch.object(design_task_notice, "tell_board") as told, patch.object(frappe, "log_error"):
			self.assertEqual(task_cover.refresh(self.task), "made")
			self.assertEqual(task_cover.refresh(self.task, tell=True), "unchanged")
			told.assert_not_called()
			result = self.attach("lark_result", "result.png", image(color=(33, 34, 35)))
			self.assertEqual(task_cover.refresh(self.task, tell=True), "made")
			for file in (result, reference):
				frappe.delete_doc("File", file.name, ignore_permissions=True)
			self.assertEqual(task_cover.refresh(self.task, tell=True), "cleared")
			self.attach("lark_result", "bad.png", b"not an image at all")
			self.assertEqual(task_cover.refresh(self.task, tell=True), "failed")
		self.assertEqual([call.args for call in told.call_args_list], [(self.task,)] * 3)

	def test_a_board_that_cannot_be_told_keeps_the_new_cover(self):
		result = self.attach("lark_result", "result.png", image())
		with (
			patch.object(design_task_notice, "tell_board", side_effect=frappe.DoesNotExistError),
			patch.object(frappe, "log_error") as logged,
		):
			self.assertEqual(task_cover.refresh(self.task, tell=True), "made")
		self.assertEqual(self.cover()[0], result.file_url)
		self.assertEqual(logged.call_args.kwargs["message"], f"{self.task}: DoesNotExistError")

	def test_an_unreadable_image_leaves_no_preview_logs_the_task_only_and_is_not_read_again(self):
		bad = self.attach("lark_result", "result.png", b"not an image at all")
		with patch.object(frappe, "log_error") as logged:
			self.assertEqual(task_cover.refresh(self.task), "failed")
			self.assertEqual(task_cover.refresh(self.task), "unchanged")
		self.assertEqual(self.cover(), (bad.file_url, None))
		self.put.assert_not_called()
		logged.assert_called_once()
		message = logged.call_args.kwargs["message"]
		self.assertTrue(message.startswith(f"{self.task}: "))
		self.assertNotIn("result", message)

	def test_an_image_with_more_pixels_than_a_print_file_is_not_decoded(self):
		self.attach("lark_result", "result.png", image(size=(300, 200)))
		with patch.object(task_cover, "MAX_PIXELS", 300 * 200 - 1), patch.object(frappe, "log_error"):
			self.assertEqual(task_cover.refresh(self.task), "failed")
		self.put.assert_not_called()

	def test_a_jpeg_over_the_pixel_cap_is_read_at_the_size_its_draft_decodes(self):
		self.attach("lark_result", "result.jpg", image("JPEG", size=(2000, 1500)))
		# Over the cap, and over Pillow's warning size too, at its own size; 1000 x 750 once drafted.
		with (
			patch.object(task_cover, "MAX_PIXELS", 2000 * 1500 - 1),
			patch.object(Image, "MAX_IMAGE_PIXELS", 2000 * 1500 - 1),
		):
			self.assertEqual(task_cover.refresh(self.task), "made")
		with Image.open(io.BytesIO(self.put.call_args.args[1])) as made:
			self.assertEqual((made.format, made.size), ("WEBP", (640, 480)))

	def test_a_progressive_jpeg_over_the_pixel_cap_is_not_decoded(self):
		progressive = io.BytesIO()
		Image.new("RGB", (2000, 1500), (90, 91, 92)).save(progressive, "JPEG", progressive=True)
		self.attach("lark_result", "result.jpg", progressive.getvalue())
		with patch.object(task_cover, "MAX_PIXELS", 2000 * 1500 - 1), patch.object(frappe, "log_error"):
			self.assertEqual(task_cover.refresh(self.task), "failed")
		self.put.assert_not_called()

	def test_only_a_jpeg_whose_first_scan_holds_every_component_is_one_scan(self):
		def one_scan(data: bytes) -> bool:
			with Image.open(io.BytesIO(data)) as opened:
				return task_cover._one_scan(data, opened)

		def saved(mode: str, **options) -> bytes:
			out = io.BytesIO()
			Image.new(mode, (64, 48)).save(out, "JPEG", **options)
			return out.getvalue()

		baseline = image("JPEG")
		sos, sof = baseline.index(bytes([0xFF, 0xDA])), baseline.index(bytes([0xFF, 0xC0]))
		self.assertTrue(one_scan(baseline))
		self.assertTrue(one_scan(saved("L")))
		# A scan per component, held whole while it decodes; Pillow reads only the markers before it.
		self.assertFalse(one_scan(baseline[: sos + 4] + bytes([1]) + baseline[sos + 5 :]))
		# A marker with no length before the frame: Pillow passes over it, the check does not guess.
		self.assertFalse(one_scan(baseline[:sof] + bytes([0xFF, 0xD0]) + baseline[sof:]))
		self.assertFalse(one_scan(saved("RGB", progressive=True)))
		self.assertFalse(one_scan(image("PNG")))

	def test_a_16_bit_grey_image_keeps_its_grey_and_a_transparent_colour_its_transparency(self):
		grey = io.BytesIO()
		Image.new("I;16", (400, 200), 32768).save(grey, "PNG")
		with Image.open(io.BytesIO(task_cover._webp(grey.getvalue()))) as made:
			self.assertAlmostEqual(made.convert("L").getpixel((200, 100)), 128, delta=2)
		keyed = io.BytesIO()
		Image.new("RGB", (400, 200), (255, 255, 255)).save(keyed, "PNG", transparency=(255, 255, 255))
		with Image.open(io.BytesIO(task_cover._webp(keyed.getvalue()))) as made:
			self.assertEqual(made.convert("RGBA").getpixel((200, 100))[3], 0)

	def test_a_bucket_that_is_down_keeps_the_cover_the_task_had(self):
		self.attach("lark_reference", "reference.png", image(color=(60, 61, 62)))
		self.assertEqual(task_cover.refresh(self.task), "made")
		before = self.cover()
		self.attach("lark_result", "result.png", image(color=(63, 64, 65)))
		self.put.side_effect = storage.StorageUnavailable("down")
		with self.assertRaises(storage.StorageUnavailable):
			task_cover.refresh(self.task)
		self.assertEqual(self.cover(), before)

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

	def test_the_backfill_passes_a_task_that_fails_and_stops_when_the_bucket_is_down(self):
		first = self.attach("lark_original", "original.png", image(color=(70, 71, 72))).attached_to_name
		second = self.new()["task"]
		self.attach("lark_original", "original.png", image(color=(73, 74, 75)), task=second)
		real = task_cover.refresh

		def flaky(task):
			if task == first:
				raise KeyError("broken EXIF")
			return real(task)

		with (
			patch.object(task_cover, "refresh", side_effect=flaky),
			patch.object(frappe, "log_error") as logged,
		):
			counts = task_cover.backfill()
		self.assertGreaterEqual(counts["failed"], 1)
		self.assertTrue(any(call.kwargs["message"] == f"{first}: KeyError" for call in logged.call_args_list))
		self.assertIsNotNone(self.cover(second)[1])

		self.put.side_effect = storage.StorageUnavailable("down")
		design_task.set_cover(second, None, None)
		with self.assertRaises(storage.StorageUnavailable):
			task_cover.backfill()


class TestThumbs(CoverCase):
	def setUp(self):
		super().setUp()
		enabled = patch.object(thumbs, "enabled", return_value=True)
		enabled.start()
		self.addCleanup(enabled.stop)
		putting = patch.object(thumbs, "put")
		self.put = putting.start()
		self.addCleanup(putting.stop)

	def test_a_submission_queues_the_thumbnails_of_its_images(self):
		with patch.object(task_cover, "queue_thumbs") as queued:
			url = self.hand_in(image())
		queued.assert_called_once_with(self.task, [url])

	def test_each_result_image_becomes_a_small_webp_under_the_digest_of_its_file(self):
		url = self.hand_in(image(size=(2000, 1000)))
		task_cover.make_thumbs(self.task, [url])
		key, content, content_type = self.put.call_args.args
		digest = frappe.db.get_value("File", {"file_url": url}, "content_hash")
		self.assertEqual(key, task_cover.thumb_key(digest))
		self.assertTrue(key.endswith(f"/{digest}/thumb/1.webp"))
		self.assertEqual(content_type, "image/webp")
		with Image.open(io.BytesIO(content)) as made:
			self.assertEqual((made.format, made.size), ("WEBP", (256, 128)))

	def test_a_customer_photo_and_an_image_not_named_get_no_thumbnail(self):
		photo = self.attach("lark_customer_photo", "photo.png")
		self.attach("lark_result", "other.png", image(color=(1, 2, 3)))
		task_cover.make_thumbs(self.task, [photo.file_url])
		self.put.assert_not_called()


class TestNoBucket(CoverCase):
	def test_a_site_without_the_preview_bucket_makes_and_queues_nothing(self):
		self.attach("lark_result", "result.png")
		with (
			patch.object(thumbs, "enabled", return_value=False),
			patch.object(thumbs, "put") as put,
			patch.object(frappe, "enqueue") as enqueue,
		):
			self.assertIsNone(task_cover.refresh(self.task))
			task_cover.queue(self.task)
			self.assertEqual(set(task_cover.backfill().values()), {0})
		put.assert_not_called()
		enqueue.assert_not_called()
		self.assertEqual(self.cover(), (None, None))


class TestQueue(CoverCase):
	def test_a_job_after_the_commit_and_a_queue_down_is_no_error(self):
		with (
			patch.object(thumbs, "enabled", return_value=True),
			patch.object(frappe, "enqueue") as enqueue,
		):
			task_cover.queue(self.task)
			task_cover.queue(self.task, tell=True)
			enqueue.side_effect = RedisError("down")
			task_cover.queue(self.task)
		self.assertEqual(enqueue.call_args_list[0].args, ("vet_design_board.task_cover.refresh",))
		self.assertEqual(
			enqueue.call_args_list[0].kwargs,
			{"queue": "short", "enqueue_after_commit": True, "task": self.task},
		)
		self.assertIs(enqueue.call_args_list[1].kwargs["tell"], True)
