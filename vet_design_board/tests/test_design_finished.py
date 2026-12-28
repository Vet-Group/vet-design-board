"""What vet_erp is told of a finished design (`design_finished`): the files and links of its result, and nothing else of
the task; nothing at all of a task that is open, void, personalized, a video or with a customer's photo."""

import json
from unittest.mock import patch

import frappe
from frappe.utils import add_days, now_datetime

from vet_design_board import design_finished, design_task, task_cover
from vet_design_board.design_board_setup import SKU, TASK
from vet_design_board.tests.design_board_testing import CHANNEL_A, CHANNEL_B, DRAWER, SELLER_A, picture
from vet_design_board.tests.test_design_task_flow import LINK, TaskCase

LARK = "MUG-ABC-L1"


class TestFinishedDesign(TaskCase):
	def told(self, *skus: str, store: str = CHANNEL_A) -> list[dict]:
		return design_finished.of_items([(sku, store) for sku in skus])

	def one(self, sku: str) -> dict:
		[row] = self.told(sku)
		return row

	def change(self, task: str, **values) -> None:
		frappe.db.set_value(TASK, task, values, update_modified=False)

	def from_lark(self, *, link: str = "", **values) -> str:
		task = self.legacy_task("done")
		data = json.dumps({"result_link": link, "notify": "https://example.test/not-this"}) if link else None
		self.change(task, legacy_data=data, done_day=add_days(now_datetime().date(), -40), **values)
		return task

	def attach(self, task: str, field: str | None, data: bytes | None = None, name: str = "result.png"):
		return frappe.get_doc(
			{
				"doctype": "File",
				"file_name": name,
				"content": data or picture(),
				"is_private": 1,
				"attached_to_doctype": TASK,
				"attached_to_name": task,
				"attached_to_field": field,
			}
		).insert(ignore_permissions=True)

	def handed_in(self, **result) -> tuple[str, str]:
		"""(the task, its SKU) of a design approved with `result`."""
		task = self.new(designer=DRAWER, theme="Hoa")["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		with patch.object(task_cover, "queue"), patch.object(task_cover, "queue_thumbs"):
			self.as_user(DRAWER, design_task.submit, task, "in_progress", **result)
		self.as_user(SELLER_A, design_task.approve, task, 1)
		return task, self.field(task, "sku")

	def test_the_files_of_the_approved_round_and_no_link_beside_them(self):
		brief = self.as_user(SELLER_A, self.private_file, picture())
		upload = self.as_user(DRAWER, self.private_file, picture())
		task, sku = self.handed_in(result_files=[upload.name], result_links=f"file in: {LINK}")
		design_task_file = self.attach(
			task, None
		)  # a File of the task that is in no round, as one of the brief
		row = self.one(sku.lower())
		self.assertEqual(set(row), {"sku", "store", "task", "finished_at", "files", "links"})
		self.assertEqual(
			(row["sku"], row["store"], row["task"], row["files"], row["links"]),
			(sku.lower(), CHANNEL_A, task, [upload.name], []),
		)
		self.assertEqual(row["finished_at"], self.field(task, "done_at"))
		self.assertNotIn(brief.name, row["files"])
		self.assertNotIn(design_task_file.name, row["files"])

	def test_a_link_is_told_only_of_a_task_without_a_file(self):
		_task, sku = self.handed_in(result_links=f"file in: {LINK}")
		self.assertEqual((self.one(sku)["files"], self.one(sku)["links"]), ([], [LINK]))
		upload = self.as_user(DRAWER, self.private_file, picture())
		_task, sku = self.handed_in(result_files=[upload.name], result_links=LINK)
		frappe.db.delete("File", {"name": upload.name})
		self.assertEqual(self.told(sku), [])  # its file is gone: the link beside it stays untold

	def test_a_task_of_lark_gives_its_result_column_else_its_result_link(self):
		task = self.from_lark(link=f"Drive {LINK}")
		self.assertEqual((self.one(LARK)["files"], self.one(LARK)["links"]), ([], [LINK]))
		result = self.attach(task, "lark_result")
		for field in ("lark_original", "lark_reference", "lark_result_video", design_task.MOCKUP, None):
			self.attach(task, field)
		row = self.one(LARK)
		self.assertEqual((row["task"], row["files"], row["links"]), (task, [result.name], []))
		self.assertEqual(str(row["finished_at"])[:10], str(self.field(task, "done_day")))

	def test_the_latest_with_a_result_is_told_and_one_without_is_not(self):
		old = self.from_lark(link=LINK)
		self.assertEqual(self.one(LARK)["task"], old)
		new = self.from_lark(link=f"{LINK}/2")
		self.change(new, done_day=add_days(now_datetime().date(), -3))
		self.assertEqual(self.one(LARK)["task"], new)
		self.change(new, legacy_data=None)
		self.assertEqual(self.one(LARK)["task"], old)
		self.change(old, legacy_data=None)
		self.assertEqual(self.told(LARK), [])

	def test_nothing_of_an_open_void_personalized_or_video_task(self):
		task = self.from_lark(link=LINK)
		self.assertEqual(len(self.told(LARK)), 1)
		for values in (
			*(
				{"status": status}
				for status in ("todo", "in_progress", "submitted", "returned", "paused", "void")
			),
			{"personalized": 1},
			{"work_type": "video"},
			{"work_type": "order"},
		):
			with self.subTest(values):
				before = {key: self.field(task, key) for key in values}
				self.change(task, **values)
				self.assertEqual(self.told(LARK), [])
				self.change(task, **before)

	def test_nothing_of_a_task_with_a_photo_of_the_customer(self):
		task = self.from_lark(link=LINK)
		self.attach(task, "lark_result")
		self.attach(task, "lark_customer_photo")
		self.assertEqual(self.told(LARK), [])

	def test_nothing_of_a_sku_that_was_voided_or_is_personalized(self):
		task, sku = self.handed_in(result_links=LINK)
		self.assertEqual(self.one(sku)["task"], task)
		for values in ({"status": "void"}, {"personalized": 1}):
			with self.subTest(values):
				frappe.db.savepoint("a_sku")
				frappe.db.set_value(SKU, self.field(task, "sku_ref"), values)
				self.assertEqual(self.told(sku), [])
				frappe.db.rollback(save_point="a_sku")

	def test_only_the_skus_asked_for_and_no_search(self):
		self.from_lark(link=LINK)
		self.assertEqual(self.told(), [])
		self.assertEqual(self.told("", " ", "%", "MUG-ABC", "MUG-ABC-L%", "MUG-ABC-L11"), [])

	def test_the_reads_do_not_grow_with_the_skus(self):
		skus = []
		for number in range(6):
			skus.append(f"FIN-{number}")
			self.attach(self.from_lark(link=LINK, sku=skus[-1]), "lark_result")
		real, seen = frappe.db.sql, []

		def counted(*args, **kwargs):
			seen.append(args[0])
			return real(*args, **kwargs)

		for asked in (skus[:1], skus):
			seen.clear()
			with patch.object(frappe.db, "sql", side_effect=counted):
				self.assertEqual(len(self.told(*asked)), len(asked))
			self.assertLessEqual(len(seen), 4)

	def test_a_task_of_another_store_is_left_out(self):
		"""A SKU typed by hand into an order of one store may be one of another: the item reads as without a design."""
		task = self.from_lark(link=LINK)
		self.assertEqual(self.one(LARK)["task"], task)
		self.assertEqual(self.told(LARK, store=CHANNEL_B), [])
		self.store("XYZ", CHANNEL_B)
		other = self.from_lark(link=f"{LINK}/2")
		self.change(other, design_store="XYZ", done_day=add_days(now_datetime().date(), -3))
		both = design_finished.of_items([(LARK, CHANNEL_A), (LARK.lower(), CHANNEL_B), (LARK, "NO-STORE")])
		self.assertEqual(
			{(row["sku"], row["store"], row["task"]) for row in both},
			{(LARK, CHANNEL_A, task), (LARK.lower(), CHANNEL_B, other)},
		)
		self.assertEqual(design_finished.of_items([(LARK, None), (LARK, "")]), [])

	def test_a_task_of_our_own_store_or_of_none_is_for_our_stores_and_not_for_a_partner(self):
		task = self.from_lark(link=LINK)
		self.store("PAR", CHANNEL_B, partner=1)
		self.store("OWN", None, internal=1)
		for owner in ("OWN", None):
			with self.subTest(owner):
				self.change(task, design_store=owner)
				self.assertEqual(self.one(LARK)["task"], task)
				self.assertEqual(self.told(LARK, store=CHANNEL_B), [])

	def test_a_task_of_a_partner_is_for_the_partner_alone(self):
		task = self.from_lark(link=LINK)
		self.store("PAR", CHANNEL_B, partner=1)
		self.change(task, design_store="PAR")
		self.assertEqual(self.told(LARK), [])
		[row] = self.told(LARK, store=CHANNEL_B)
		self.assertEqual(row["task"], task)

	def test_a_store_without_its_channel_store_is_no_store_of_the_item(self):
		self.store("LON", None)
		self.change(self.from_lark(link=LINK), design_store="LON")
		self.assertEqual(self.told(LARK), [])
