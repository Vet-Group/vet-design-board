"""The check of the images a designer hands in with a round: their size, DPI, mode, format and transparency, the
warnings a seller sees before deciding, an image that cannot be opened, and files that are not images passed over."""

import io
import json
from unittest.mock import patch

import frappe
from PIL import Image
from redis.exceptions import RedisError

from vet_erp.vet_design import design_task, file_check
from vet_erp.vet_design.design_board_setup import TASK
from vet_erp.vet_design.tests.design_board_testing import DRAWER, SELLER_A
from vet_erp.vet_design.tests.test_design_task_flow import TaskCase
from vet_erp.vet_workspace.screens import design_board


def encoded(fmt: str, size: tuple[int, int], mode: str = "RGB", color=(200, 40, 40), **options) -> bytes:
	out = io.BytesIO()
	Image.new(mode, size, color).save(out, fmt, **options)
	return out.getvalue()


def half_transparent(size: tuple[int, int] = (2000, 2400)) -> bytes:
	image = Image.new("RGBA", size, (10, 20, 30, 255))
	image.paste((0, 0, 0, 0), (0, 0, 10, 10))
	out = io.BytesIO()
	image.save(out, "PNG", dpi=(300, 300))
	return out.getvalue()


class TestInspect(TaskCase):
	def test_a_transparent_png_at_print_size_has_no_warning(self):
		found = file_check.inspect("art.png", half_transparent())
		self.assertEqual(
			found,
			{
				"file": "art.png",
				"width": 2000,
				"height": 2400,
				"dpi": 300,
				"mode": "RGBA",
				"format": "PNG",
				"transparent": True,
				"warnings": [],
			},
		)

	def test_an_opaque_alpha_channel_and_an_opaque_mode_are_not_transparent(self):
		opaque = encoded("PNG", (40, 30), "RGBA", (1, 2, 3, 255))
		self.assertFalse(file_check.inspect("a.png", opaque)["transparent"])
		self.assertFalse(file_check.inspect("b.png", encoded("PNG", (40, 30)))["transparent"])
		gif = encoded("GIF", (40, 30), "P", 0, transparency=0)
		self.assertTrue(file_check.inspect("c.gif", gif)["transparent"])

	def test_a_jpeg_at_72_dpi_and_a_small_image_are_warned(self):
		found = file_check.inspect("shirt.jpg", encoded("JPEG", (2400, 3000), dpi=(72, 72)))
		self.assertEqual((found["dpi"], found["mode"], found["format"]), (72, "RGB", "JPEG"))
		self.assertFalse(found["transparent"])
		self.assertEqual(found["warnings"], [file_check.LOW_DPI])
		tiny = file_check.inspect("tiny.png", encoded("PNG", (1200, 3000)))
		self.assertIsNone(tiny["dpi"])
		self.assertEqual(tiny["warnings"], [file_check.SMALL])

	def test_corrupt_bytes_and_a_decompression_bomb_cannot_be_read(self):
		with self.assertRaises(file_check.UNREADABLE):
			file_check.inspect("bad.png", b"not an image at all")
		with patch.object(Image, "MAX_IMAGE_PIXELS", 100), self.assertRaises(file_check.UNREADABLE):
			file_check.inspect("bomb.png", encoded("PNG", (40, 30)))


class TestCheckARound(TaskCase):
	def upload(self, name: str, data: bytes):
		return self.as_user(
			DRAWER,
			lambda: frappe.get_doc(
				{"doctype": "File", "file_name": name, "content": data, "is_private": 1}
			).insert(ignore_permissions=True),
		)

	def test_submit_queues_the_check_which_fills_the_round_once(self):
		task = self.new()["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		files = [
			self.upload("art.png", half_transparent()),
			self.upload("broken.png", b"not an image at all"),
			self.upload("proof.pdf", encoded("PDF", (40, 30))),
			self.upload("shirt.jpg", encoded("JPEG", (800, 600), dpi=(72, 72))),
		]
		with patch.object(file_check, "queue") as queued:
			self.as_user(
				DRAWER,
				design_task.submit,
				task,
				"in_progress",
				result_links="https://drive.test/x",
				result_files=[f.name for f in files],
			)
		queued.assert_called_once_with(task)
		sheet = self.as_user(SELLER_A, design_board.task, task)
		self.assertIsNone(sheet["rounds"][0]["file_check"])

		with patch.object(frappe, "log_error") as logged:
			file_check.check(task)
		logged.assert_called_once()
		self.assertEqual(logged.call_args.kwargs["message"], f"{task}: UnidentifiedImageError")
		checked = self.as_user(SELLER_A, design_board.task, task)["rounds"][0]["file_check"]
		self.assertEqual(
			[(c["file"], c["warnings"]) for c in checked],
			[
				("art.png", []),
				("broken.png", [file_check.UNREADABLE_IMAGE]),
				("shirt.jpg", [file_check.LOW_DPI, file_check.SMALL]),
			],
		)
		self.assertTrue(checked[0]["transparent"])

		stored = frappe.get_doc(TASK, task).rounds[0].file_check
		with patch.object(frappe, "get_doc", wraps=frappe.get_doc) as read:
			file_check.check(task)
		read.assert_not_called()
		self.assertEqual(json.loads(frappe.get_doc(TASK, task).rounds[0].file_check), json.loads(stored))

	def test_a_round_of_links_only_is_not_checked(self):
		task = self.submitted()
		file_check.check(task)
		self.assertIsNone(frappe.get_doc(TASK, task).rounds[0].file_check)


class TestQueue(TaskCase):
	def test_a_job_after_the_commit_and_a_queue_down_is_no_error(self):
		with patch.object(frappe, "enqueue") as enqueue:
			file_check.queue("T-1")
			enqueue.side_effect = RedisError("down")
			file_check.queue("T-1")
		self.assertEqual(enqueue.call_args_list[0].args, ("vet_erp.vet_design.file_check.check",))
		self.assertEqual(
			enqueue.call_args_list[0].kwargs, {"queue": "short", "enqueue_after_commit": True, "task": "T-1"}
		)
