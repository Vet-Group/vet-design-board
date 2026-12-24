"""A design task from the brief to the seller's decision: who may take each step, what each step writes (rounds,
history, points, the SKU registry), and that a step on a task that moved meanwhile changes nothing."""

import io
import json
import random
import string
from typing import ClassVar
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import getdate, now_datetime
from PIL import Image
from pypdf import PdfWriter
from vet_erp.contract import access, testing, thumbs
from vet_erp.contract.testing import on_another_connection

from vet_design_board import design_comment, design_sku, design_task, file_check, task_cover
from vet_design_board.design_board_setup import (
	CATEGORY,
	COMMENT,
	COUNTER,
	EVENT,
	IMPORT_FLAG,
	PRODUCT,
	ROUND,
	SKU,
	STORE,
	TASK,
	TASK_WRITE,
	writing,
)
from vet_design_board.tests.design_board_testing import (
	CATEGORY_NAME,
	CHANNEL_A,
	CHANNEL_B,
	DRAWER,
	HR_USER,
	LEAD,
	LEAD_SELLER,
	SELLER_A,
	SELLER_B,
	DesignBoardCase,
	not_mockups,
	phone_jpeg,
	picture,
	private_upload,
)

SELLER_DRAWER, DRAWER_2 = (testing.email(f"desboard-{n}") for n in ("seller-drawer", "drawer-2"))
TEE_CATEGORY = "Áo thun"
LINK = "https://example.test/result"
# An open-queue task: any designer claims a video task nobody holds (`flow.claim_problem`).
VIDEO = {"work_type": "video", "product": "VMUG"}


def file_bytes(file_name: str) -> bytes:
	"""Content of its own that the upload's checks read as the type the name says: a File with the content of another
	takes that one's URL."""
	ext = file_name.rsplit(".", 1)[-1].lower() if "." in file_name else ""
	out = io.BytesIO()
	if ext == "pdf":
		writer = PdfWriter()
		writer.add_blank_page(72, 72)
		writer.add_metadata({"/Title": frappe.generate_hash()})
		writer.write(out)
	elif ext in ("jpg", "jpeg", "png", "gif", "webp"):
		colour = tuple(random.randrange(256) for _ in range(3))
		Image.new("RGB", (8, 8), colour).save(out, format="JPEG" if ext == "jpg" else ext.upper())
	else:
		return frappe.generate_hash().encode()
	return out.getvalue()


class TaskCase(DesignBoardCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		testing.make_user(SELLER_DRAWER, ("VET Seller", "VET Designer"))
		testing.make_user(DRAWER_2, ("VET Designer",))
		frappe.get_doc(
			{
				"doctype": "User Permission",
				"user": SELLER_DRAWER,
				"allow": "VET Channel Store",
				"for_value": CHANNEL_A,
			}
		).insert(ignore_permissions=True)
		for code, video in (("TEE", 0), ("VMUG", 1)):
			if not frappe.db.exists(PRODUCT, code):
				frappe.get_doc({"doctype": PRODUCT, "product_code": code, "for_video": video}).insert(
					ignore_permissions=True
				)
		if not frappe.db.exists(CATEGORY, {"category_name": TEE_CATEGORY}):
			frappe.get_doc(
				{"doctype": CATEGORY, "category_name": TEE_CATEGORY, "product": "TEE", "points": 3}
			).insert(ignore_permissions=True)

	def setUp(self):
		super().setUp()
		self.store("ABC")
		self.mug = frappe.db.get_value(CATEGORY, {"category_name": CATEGORY_NAME})
		self.tee = frappe.db.get_value(CATEGORY, {"category_name": TEE_CATEGORY})

	def new(self, user=SELLER_A, **values) -> dict:
		values = {"work_type": "design", "design_store": "ABC", "category": self.mug, **values}
		return self.as_user(user, design_task.create, **values)

	def submitted(self, **values) -> str:
		# A partner names the designer by the key it reads (`access.person_key`), anyone else by e-mail.
		drawer = access.person_key(DRAWER) if access.is_partner(values.get("user", SELLER_A)) else DRAWER
		task = self.new(**{"designer": drawer, **values})["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(DRAWER, design_task.submit, task, "in_progress", result_links=LINK)
		return task

	def done_task(self, **values) -> str:
		task = self.submitted(**values)
		self.as_user(SELLER_A, design_task.approve, task, 1)
		return task

	def legacy_task(self, status: str = "todo") -> str:
		with writing(TASK_WRITE), writing(IMPORT_FLAG):
			return (
				frappe.get_doc(
					{
						"doctype": TASK,
						"work_type": "design",
						"design_store": "ABC",
						"sku": "MUG-ABC-L1",
						"status": status,
						"is_legacy": 1,
						"legacy_key": frappe.generate_hash(length=12),
						"events_count": 1,
						"events": [{"event": "imported", "by_user": "Administrator", "at": now_datetime()}],
					}
				)
				.insert(ignore_permissions=True)
				.name
			)

	def private_file(self, data: bytes = b"image"):
		return frappe.get_doc(
			{"doctype": "File", "file_name": "brief.png", "content": data, "is_private": 1}
		).insert(ignore_permissions=True)

	def field(self, task: str, field: str):
		return frappe.db.get_value(TASK, task, field)


class TestPath(TaskCase):
	def test_the_full_path_counts_rounds_designers_history_and_points(self):
		out = self.new(quantity=3, designer=DRAWER)
		task = out["task"]
		self.assertEqual(out["sku"], "MUG-ABC1")
		self.assertEqual(frappe.db.get_value(SKU, {"sku": "MUG-ABC1"}, "first_task"), task)
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(DRAWER, design_task.submit, task, "in_progress", result_links=LINK)
		self.as_user(SELLER_A, design_task.return_, task, 1, "Chữ chưa rõ")
		self.as_user(LEAD, design_task.assign, task, DRAWER_2, "returned")
		self.as_user(DRAWER_2, design_task.submit, task, "returned", result_links=LINK)
		self.assertEqual(self.as_user(SELLER_A, design_task.approve, task, 2), "done")

		doc = frappe.get_doc(TASK, task)
		self.assertEqual((doc.status, doc.rounds_count), ("done", 2))
		self.assertEqual((doc.first_designer, doc.designer), (DRAWER, DRAWER_2))
		self.assertEqual((doc.points, getdate(doc.done_day)), (6, now_datetime().date()))
		self.assertEqual(
			[(r.idx, r.round_no, r.designer) for r in doc.rounds], [(1, 1, DRAWER), (2, 2, DRAWER_2)]
		)
		self.assertEqual([r.decision for r in doc.rounds], ["returned", "approved"])
		self.assertEqual((doc.rounds[0].return_reason, doc.rounds[1].decided_by), ("Chữ chưa rõ", SELLER_A))
		events = ["created", "claimed", "submitted", "returned", "assigned", "submitted", "approved"]
		self.assertEqual([e.event for e in doc.events], events)
		self.assertEqual([e.idx for e in doc.events], list(range(1, doc.events_count + 1)))
		self.assertTrue(frappe.db.exists("VET Design", "MUG-ABC1"))

	def test_html_in_free_text_is_sanitized_even_when_the_text_parses_as_json(self):
		# Frappe's sanitize_html leaves a JSON text as it is, and the desk Report View renders these columns as HTML.
		as_json = '["<img src=x onerror=alert(1)>"]'
		# A tag nothing closes: the sanitizer would drop it with every word after it, so its `<` is made inert.
		unclosed = "Size S<M, mẫu <img src=x onerror=alert(1)"
		task = self.new(designer=DRAWER, request_text=as_json, theme="Chữ < 5cm, viền > 2mm")["task"]
		created = self.field(task, "request_text")
		self.as_user(SELLER_A, design_task.update, task, "todo", {"request_text": unclosed})
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(DRAWER, design_task.submit, task, "in_progress", result_links=f"{LINK}\n{as_json}")
		self.as_user(SELLER_A, design_task.return_, task, 1, as_json)
		self.as_user(SELLER_A, design_task.pause, task, "returned", as_json)

		doc = frappe.get_doc(TASK, task)
		stored = {
			"created request_text": created,
			"result_links": doc.rounds[0].result_links,
			"return_reason": doc.rounds[0].return_reason,
			"paused event": doc.events[-1].note,
		}
		for field, value in stored.items():
			self.assertNotIn("onerror", value or "", field)
		self.assertEqual(doc.request_text, "Size S< M, mẫu < img src=x onerror=alert(1)")
		self.assertIn("<img", created)  # a harmless tag stays, as it does in a text that is not JSON
		self.assertEqual(doc.theme, "Chữ < 5cm, viền > 2mm")  # a text with no tag is kept as typed

	def test_an_upload_whose_url_holds_a_tag_is_refused(self):
		# The URL of an upload keeps its file name, and a round's result_files and the task's cover store it raw.
		named = self.as_user(
			SELLER_A,
			lambda: frappe.get_doc(
				{
					"doctype": "File",
					"file_name": "a<img src=x onerror=alert(1)>.png",
					"content": b"x",
					"is_private": 1,
				}
			).insert(ignore_permissions=True),
		)
		self.assertIn("<img", named.file_url)
		with self.assertRaisesRegex(frappe.ValidationError, "dấu <"):
			self.new(reference_files=[named.name])
		self.assertFalse(frappe.db.get_value("File", named.name, "attached_to_name"))

	def test_only_images_and_pdfs_are_taken_as_a_tasks_files(self):
		# A file is served with the type its name gives, so an HTML or SVG one would open as a page.
		def upload(user, file_name):
			return self.as_user(
				user,
				lambda: frappe.get_doc(
					{
						"doctype": "File",
						"file_name": file_name,
						"content": file_bytes(file_name),
						"is_private": 1,
					}
				).insert(ignore_permissions=True),
			)

		for file_name in ("brief.html", "brief.svg", "brief.js", "brief"):
			page = upload(SELLER_A, file_name)
			with self.subTest(file_name=file_name), self.assertRaisesRegex(frappe.ValidationError, "JPG"):
				self.new(reference_files=[page.name])
			self.assertFalse(frappe.db.get_value("File", page.name, "attached_to_name"))
		task = self.new(
			designer=DRAWER, reference_files=[upload(SELLER_A, n).name for n in ("a.JPG", "b.webp", "c.pdf")]
		)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		with self.assertRaisesRegex(frappe.ValidationError, "JPG"):
			self.as_user(
				DRAWER, design_task.submit, task, "in_progress", result_files=[upload(DRAWER, "r.svg").name]
			)

	def test_a_video_task_takes_a_video_product_and_makes_no_print_design(self):
		with self.assertRaisesRegex(frappe.ValidationError, "sản phẩm video"):
			self.new(work_type="video", product="TEE")
		task = self.submitted(work_type="video", product="VMUG")
		self.assertEqual(self.field(task, "sku"), "VIDEO-VMUG-ABC1")
		self.as_user(SELLER_A, design_task.approve, task, 1)
		self.assertFalse(frappe.db.exists("VET Design", "VIDEO-VMUG-ABC1"))

	def test_a_stale_status_is_refused_and_writes_nothing(self):
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		events = self.field(task, "events_count")
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"):
			self.as_user(SELLER_A, design_task.pause, task, "todo", "Chờ khách")
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"):
			self.as_user(SELLER_A, design_task.approve, task, 1)
		self.assertEqual(
			(self.field(task, "status"), self.field(task, "events_count")), ("in_progress", events)
		)
		# A status that is not text is refused by its type before the move reads it.
		with self.assertRaises(TypeError):
			self.as_user(SELLER_A, design_task.pause, task, ["in_progress"], "Chờ khách")
		self.assertEqual(self.field(task, "events_count"), events)

	def test_a_move_from_a_task_read_before_another_move_is_refused(self):
		task = self.new()["task"]
		read = frappe.get_doc(TASK, task)
		self.as_user(LEAD, design_task.assign, task, DRAWER, "todo")
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"):
			self.as_user(LEAD, design_task._move, read, "assign", "todo", designer=DRAWER_2)
		self.assertEqual(self.field(task, "designer"), DRAWER)

	def test_pause_and_resume_return_to_where_the_task_was(self):
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		with self.assertRaisesRegex(frappe.ValidationError, "lý do"):
			self.as_user(SELLER_A, design_task.pause, task, "in_progress", " ")
		self.as_user(SELLER_A, design_task.pause, task, "in_progress", "Chờ khách")
		self.assertEqual(self.as_user(SELLER_A, design_task.resume, task), "in_progress")
		self.assertIsNone(self.field(task, "paused_from"))

	def test_a_task_given_to_one_designer_is_not_claimed_by_another(self):
		task = self.new(designer=DRAWER)["task"]
		with self.assertRaisesRegex(frappe.ValidationError, "giao cho người khác"):
			self.as_user(DRAWER_2, design_task.claim, task, "todo")
		with self.assertRaises(frappe.PermissionError):
			self.as_user(DRAWER_2, design_task.submit, task, "in_progress", result_links=LINK)
		self.assertEqual(self.as_user(DRAWER, design_task.claim, task, "todo"), "in_progress")
		with self.assertRaisesRegex(frappe.ValidationError, "không nhận task"):
			self.new(designer=SELLER_A)
		# A designer limited to the stores of channel A is not given a task of channel B's store.
		self.store("XYZ", CHANNEL_B)
		with self.assertRaisesRegex(frappe.ValidationError, "không nhận task"):
			self.new(user=LEAD_SELLER, design_store="XYZ", designer=SELLER_DRAWER)

	def test_a_designer_who_took_an_unassigned_task_gives_it_back_unassigned(self):
		task = self.new(**VIDEO)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.assertEqual(frappe.get_doc(TASK, task).events[-1].note, f"designer:  → {DRAWER}")
		self.assertEqual(self.as_user(DRAWER, design_task.unclaim, task, "in_progress"), "todo")
		doc = frappe.get_doc(TASK, task)
		self.assertEqual((doc.status, doc.designer, doc.started_at), ("todo", None, None))
		self.assertEqual([e.event for e in doc.events], ["created", "claimed", "unclaimed"])
		self.assertEqual(self.as_user(DRAWER_2, design_task.claim, task, "todo"), "in_progress")

	def test_a_designer_who_was_given_a_task_keeps_it_when_giving_it_back(self):
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.assertIsNone(frappe.get_doc(TASK, task).events[-1].note)
		self.assertEqual(self.as_user(DRAWER, design_task.unclaim, task, "in_progress"), "todo")
		doc = frappe.get_doc(TASK, task)
		self.assertEqual((doc.status, doc.designer, doc.started_at), ("todo", DRAWER, None))
		with self.assertRaisesRegex(frappe.ValidationError, "giao cho người khác"):
			self.as_user(DRAWER_2, design_task.claim, task, "todo")

	def test_a_claim_without_a_note_gives_the_task_back_with_its_designer(self):
		task = self.new(**VIDEO)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		frappe.db.set_value(EVENT, {"parent": task, "event": "claimed"}, "note", None)
		self.as_user(DRAWER, design_task.unclaim, task, "in_progress")
		self.assertEqual(self.field(task, "designer"), DRAWER)

	def test_a_task_a_lead_gave_back_to_its_claimer_keeps_them_when_given_back(self):
		task = self.new(**VIDEO)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(LEAD, design_task.assign, task, DRAWER_2, "in_progress")
		self.as_user(LEAD, design_task.assign, task, DRAWER, "in_progress")
		self.as_user(DRAWER, design_task.unclaim, task, "in_progress")
		self.assertEqual((self.field(task, "status"), self.field(task, "designer")), ("todo", DRAWER))

	def test_a_designer_a_lead_handed_a_claimed_task_to_keeps_it_when_giving_it_back(self):
		task = self.new(**VIDEO)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(LEAD, design_task.assign, task, DRAWER_2, "in_progress")
		self.as_user(DRAWER_2, design_task.unclaim, task, "in_progress")
		self.assertEqual((self.field(task, "status"), self.field(task, "designer")), ("todo", DRAWER_2))

	def test_only_the_designer_who_holds_a_task_in_progress_gives_it_back(self):
		task = self.new(**VIDEO)["task"]
		with self.assertRaises(frappe.PermissionError):
			self.as_user(DRAWER, design_task.unclaim, task, "todo")
		self.as_user(DRAWER, design_task.claim, task, "todo")
		for user in (DRAWER_2, SELLER_A):
			with self.subTest(user=user), self.assertRaises(frappe.PermissionError):
				self.as_user(user, design_task.unclaim, task, "in_progress")
		self.assertEqual((self.field(task, "status"), self.field(task, "designer")), ("in_progress", DRAWER))
		# Any move between the read and the write (here a hand-over) refuses a give-back made from the stale read.
		read = frappe.get_doc(TASK, task)
		self.as_user(LEAD, design_task.assign, task, DRAWER_2, "in_progress")
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"):
			self.as_user(
				DRAWER, design_task._move, read, "unclaim", "in_progress", where={"designer": (DRAWER,)}
			)
		self.assertEqual(self.field(task, "designer"), DRAWER_2)

	def test_a_task_with_a_handed_in_round_is_not_given_back(self):
		task = self.submitted()
		with self.assertRaisesRegex(frappe.ValidationError, "Đã gửi kết quả"):
			self.as_user(DRAWER, design_task.unclaim, task, "submitted")
		self.assertEqual(self.field(task, "status"), "submitted")
		running = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, running, "todo")
		frappe.db.set_value(TASK, running, "rounds_count", 1)
		with self.assertRaisesRegex(frappe.ValidationError, "Đã gửi kết quả"):
			self.as_user(DRAWER, design_task.unclaim, running, "in_progress")
		self.assertEqual(self.field(running, "status"), "in_progress")

	def test_a_submission_needs_a_link_or_an_image(self):
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		with self.assertRaisesRegex(frappe.ValidationError, "ít nhất một link"):
			self.as_user(DRAWER, design_task.submit, task, "in_progress", result_links="  ")

	def test_nobody_approves_their_own_round(self):
		task = self.new(designer=SELLER_DRAWER)["task"]
		self.as_user(SELLER_DRAWER, design_task.claim, task, "todo")
		self.as_user(SELLER_DRAWER, design_task.submit, task, "in_progress", result_links=LINK)
		for decide in (design_task.approve, design_task.return_):
			with (
				self.subTest(decide=decide.__name__),
				self.assertRaisesRegex(frappe.ValidationError, "tự duyệt"),
			):
				self.as_user(
					SELLER_DRAWER, decide, task, 1, *(("Sai màu",) if decide is design_task.return_ else ())
				)
		self.as_user(SELLER_A, design_task.approve, task, 1)

	def test_people_outside_the_store_or_the_step_are_refused(self):
		task = self.submitted()
		with self.assertRaises(frappe.PermissionError):
			self.as_user(SELLER_B, design_task.approve, task, 1)
		with self.assertRaises(frappe.PermissionError):
			self.new(user=SELLER_B)
		with self.assertRaises(frappe.PermissionError):
			self.as_user(HR_USER, design_task.pause, task, "submitted", "x")
		with self.assertRaises(frappe.PermissionError):
			self.as_user(DRAWER, design_task.approve, task, 1)
		self.assertEqual(self.field(task, "status"), "submitted")


class TestNumbers(TaskCase):
	def test_voiding_keeps_the_number_and_a_replacement_takes_the_next(self):
		first = self.new()
		self.as_user(SELLER_A, design_task.void, first["task"], "todo", "Khách đổi ý")
		self.assertEqual(
			(self.field(first["task"], "status"), self.field(first["task"], "void_reason")),
			("void", "Khách đổi ý"),
		)
		row = frappe.db.get_value(SKU, {"sku": first["sku"]}, ["status", "seq"], as_dict=True)
		self.assertEqual((row.status, row.seq), ("void", 1))
		self.assertTrue(
			frappe.db.exists(
				"VET Sensitive Action Log",
				{"action": "design_task_voided", "target": f"{TASK}/{first['task']}"},
			)
		)
		again = self.new(replaces=first["task"])
		self.assertEqual((again["sku"], self.field(again["task"], "replaces")), ("MUG-ABC2", first["task"]))
		with self.assertRaisesRegex(frappe.ValidationError, "đã huỷ của cùng store"):
			self.new(replaces=again["task"])
		with self.assertRaisesRegex(frappe.ValidationError, "đã có task thay"):
			self.new(replaces=first["task"])
		self.assertEqual(frappe.db.count(TASK, {"replaces": first["task"]}), 1)

	def test_a_replacement_takes_the_store_counter_before_it_looks_for_another_replacement(self):
		# A plain create takes the counter and then inserts its task; a replacement that locked task rows first and the
		# counter after could deadlock with it.
		old = self.new()["task"]
		self.as_user(SELLER_A, design_task.void, old, "todo", "Khách đổi ý")
		locks, sql = [], frappe.db.sql

		def watch(query, *args, **kwargs):
			text = " ".join(str(query).lower().split())
			if "for update" in text and ("vet design counter" in text or "replaces =" in text):
				locks.append("counter" if "vet design counter" in text else "replaces")
			return sql(query, *args, **kwargs)

		with patch.object(frappe.db, "sql", side_effect=watch):
			self.new(replaces=old)
		self.assertEqual(locks[:2], ["counter", "replaces"])

	def test_the_replaced_task_is_found_through_an_index(self):
		# Without one, the locking read for a replacement locks every task row of the table.
		self.assertTrue(frappe.db.get_column_index("tabVET Design Task", "replaces"))

	def test_a_done_task_keeps_its_points_when_its_sku_is_voided(self):
		task = self.done_task(quantity=2)
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"):
			self.as_user(SELLER_A, design_task.void, task, "done", "Trùng mẫu")
		with self.assertRaises(frappe.PermissionError):
			self.as_user(SELLER_A, design_task.void_sku, task, "Trùng mẫu")
		self.as_user(LEAD, design_task.void_sku, task, "Trùng mẫu")
		self.assertEqual((self.field(task, "status"), self.field(task, "points")), ("done", 4))
		self.assertEqual(frappe.db.get_value(SKU, {"sku": "MUG-ABC1"}, "status"), "void")
		self.assertEqual(frappe.get_doc(TASK, task).events[-1].event, "sku_voided")
		with self.assertRaisesRegex(frappe.ValidationError, "đã huỷ"):
			self.as_user(SELLER_A, design_task.revise, task, "Đổi màu nền")

	def test_a_revision_keeps_the_sku_and_earns_its_own_points(self):
		parent = self.done_task(quantity=2)
		with self.assertRaisesRegex(frappe.ValidationError, "yêu cầu sửa"):
			self.as_user(SELLER_A, design_task.revise, parent, " ")
		out = self.as_user(SELLER_A, design_task.revise, parent, "Đổi màu nền", designer=DRAWER)
		child = frappe.get_doc(TASK, out["task"])
		self.assertEqual(
			(child.sku, child.revision_of, child.status, child.quantity), ("MUG-ABC1", parent, "todo", 2)
		)
		self.assertEqual([(e.idx, e.event) for e in child.events], [(1, "revised")])
		self.as_user(DRAWER, design_task.claim, child.name, "todo")
		self.as_user(DRAWER, design_task.submit, child.name, "in_progress", result_links=LINK)
		self.as_user(SELLER_A, design_task.approve, child.name, 1)
		self.assertEqual((self.field(child.name, "points"), self.field(parent, "points")), (4, 4))
		self.assertEqual(self.counter("ABC").last_seq, 1)
		# Voiding a revision leaves the SKU, which is its parent's.
		again = self.as_user(SELLER_A, design_task.revise, parent, "Đổi chữ")["task"]
		self.as_user(SELLER_A, design_task.void, again, "todo", "Không cần nữa")
		self.assertEqual(frappe.db.get_value(SKU, {"sku": "MUG-ABC1"}, "status"), "active")
		with self.assertRaisesRegex(frappe.ValidationError, "đã duyệt"):
			self.as_user(SELLER_A, design_task.revise, self.new()["task"], "Sửa")

	def test_a_closed_store_takes_no_revision(self):
		parent = self.done_task()
		frappe.db.set_value(STORE, "ABC", "status", "closed")
		with self.assertRaisesRegex(frappe.ValidationError, "chưa dùng bảng thiết kế"):
			self.as_user(SELLER_A, design_task.revise, parent, "Đổi màu nền")
		self.assertFalse(frappe.db.exists(TASK, {"revision_of": parent}))

	def test_a_sibling_takes_the_design_code_on_another_product(self):
		first = self.new()
		source = frappe.db.get_value(SKU, {"sku": first["sku"]})
		out = self.new(category=self.tee, reuse_sku=source)
		self.assertEqual(out["sku"], "TEE-ABC1")
		self.assertEqual(frappe.db.get_value(SKU, {"sku": "TEE-ABC1"}, "first_task"), out["task"])
		self.assertEqual(self.counter("ABC").last_seq, 1)
		self.store("XYZ", CHANNEL_B)
		with self.assertRaisesRegex(frappe.ValidationError, "cùng store"):
			self.new(user=LEAD_SELLER, design_store="XYZ", category=self.tee, reuse_sku=source)

	def test_a_deadlock_while_minting_says_to_try_again_and_leaves_nothing(self):
		with (
			patch.object(design_sku, "mint", side_effect=frappe.QueryDeadlockError("deadlock")),
			self.assertRaisesRegex(frappe.ValidationError, "Thử lại"),
		):
			self.new()
		self.assertEqual(self.counter("ABC").last_seq, 0)
		self.assertFalse(frappe.db.exists(SKU, {"design_store": "ABC"}))
		self.assertFalse(frappe.db.exists(TASK, {"design_store": "ABC"}))


class TestResentRequests(TaskCase):
	"""A request sent again with the key of the first one (its answer was lost) gets the task the first one made."""

	KEY = "4f1c2a9e-7b3d-4e0a-9c1f-2d6b8e5a7c30"

	def test_a_create_sent_again_gets_the_same_task_and_mints_one_sku(self):
		first = self.new(request_key=self.KEY)
		self.assertEqual(self.new(request_key=self.KEY), first)
		self.assertEqual(frappe.db.count(TASK, {"design_store": "ABC"}), 1)
		self.assertEqual(self.counter("ABC").last_seq, 1)
		# Another key, or none, is another request.
		self.assertNotEqual(self.new(request_key=self.KEY[::-1])["task"], first["task"])
		self.assertNotEqual(self.new()["task"], first["task"])

	def test_a_revision_sent_again_gets_the_same_revision(self):
		parent = self.done_task()
		first = self.as_user(SELLER_A, design_task.revise, parent, "Đổi màu nền", request_key=self.KEY)
		again = self.as_user(SELLER_A, design_task.revise, parent, "Đổi màu nền", request_key=self.KEY)
		self.assertEqual(again, first)
		self.assertEqual(frappe.db.count(TASK, {"revision_of": parent}), 1)

	def test_a_key_is_one_persons_and_has_a_set_shape(self):
		self.new(request_key=self.KEY)
		with self.assertRaisesRegex(frappe.ValidationError, "Mã yêu cầu"):
			self.new(user=LEAD_SELLER, request_key=self.KEY)
		for bad in ("short", "x" * 65, "<b>key-1234</b>"):
			with self.subTest(key=bad), self.assertRaisesRegex(frappe.ValidationError, "Mã yêu cầu"):
				self.new(request_key=bad)
		with self.assertRaises(frappe.FrappeTypeError):  # the type of the argument is checked before the call
			self.new(request_key=12345678)

	def test_a_request_sent_again_while_the_first_runs_is_refused_with_one_message(self):
		self.new(request_key=self.KEY)
		frappe.local.message_log = []
		# The second connection read before the first committed: only the unique key stops it.
		with (
			patch.object(design_task, "_sent_before", return_value=None),
			self.assertRaisesRegex(frappe.ValidationError, "vừa được gửi"),
		):
			self.new(request_key=self.KEY)
		self.assertEqual(len(frappe.local.message_log), 1, frappe.local.message_log)


class TestBriefAndNotes(TaskCase):
	def test_the_brief_changes_only_while_nobody_works_on_it(self):
		task = self.new(designer=DRAWER)["task"]
		with self.assertRaisesRegex(frappe.ValidationError, "mã sản phẩm khác"):
			self.as_user(SELLER_A, design_task.update, task, "todo", {"category": self.tee})
		with self.assertRaisesRegex(frappe.ValidationError, "Chỉ đổi được"):
			self.as_user(SELLER_A, design_task.update, task, "todo", {"points": 9})
		self.as_user(SELLER_A, design_task.update, task, "todo", json.dumps({"quantity": 2, "theme": "Noel"}))
		doc = frappe.get_doc(TASK, task)
		self.assertEqual((doc.quantity, doc.theme), (2, "Noel"))
		self.assertEqual((doc.events[-1].event, doc.events[-1].note), ("updated", "quantity: 1 → 2, theme"))
		with self.assertRaisesRegex(frappe.ValidationError, "Số lượng phải từ 1 đến"):
			self.as_user(
				SELLER_A, design_task.update, task, "todo", {"quantity": design_task.MAX_QUANTITY + 1}
			)
		with self.assertRaisesRegex(frappe.ValidationError, "Chủ đề dài"):
			self.as_user(SELLER_A, design_task.update, task, "todo", {"theme": "x" * 141})
		with self.assertRaisesRegex(frappe.ValidationError, "Hạn đã qua"):
			self.as_user(SELLER_A, design_task.update, task, "todo", {"deadline": "2020-01-02 10:00:00"})
		with self.assertRaisesRegex(frappe.ValidationError, "Hạn đã qua"):
			self.new(deadline="2020-01-02 10:00:00")
		# A time with its own zone is refused as no time the form sends, never a failure of the server.
		with self.assertRaisesRegex(frappe.ValidationError, "Hạn không đúng dạng"):
			self.as_user(
				SELLER_A, design_task.update, task, "todo", {"deadline": "2999-01-02T10:00:00+07:00"}
			)
		# The deadline stays optional.
		self.assertIsNone(self.field(self.new(deadline=None)["task"], "deadline"))
		# A raw write skips the save's sanitizing: the text is stored as a save would store it.
		self.as_user(
			SELLER_A, design_task.update, task, "todo", {"request_text": "<img src=x onerror=alert(1)>Vẽ"}
		)
		self.assertNotIn("onerror", self.field(task, "request_text"))
		self.as_user(DRAWER, design_task.claim, task, "todo")
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"):
			self.as_user(SELLER_A, design_task.update, task, "todo", {"theme": "Tết"})

	def test_notes_go_on_done_tasks_only_and_take_known_values(self):
		task = self.new()["task"]
		with self.assertRaisesRegex(frappe.ValidationError, "task đã duyệt"):
			self.as_user(SELLER_A, design_task.annotate, task, "has_sales", 1)
		done = self.done_task()
		for field, value in (("points", 9), ("video_review", "tracking")):
			with self.subTest(field=field), self.assertRaisesRegex(frappe.ValidationError, "Không ghi được"):
				self.as_user(SELLER_A, design_task.annotate, done, field, value)
		with self.assertRaisesRegex(frappe.ValidationError, "không hợp lệ"):
			self.as_user(SELLER_A, design_task.annotate, done, "amazon_listing", "maybe")
		self.as_user(SELLER_A, design_task.annotate, done, "has_sales", "1")
		self.as_user(SELLER_A, design_task.annotate, done, "amazon_listing", "allowed")
		doc = frappe.get_doc(TASK, done)
		self.assertEqual((doc.has_sales, doc.has_sales_by, doc.amazon_listing), (1, SELLER_A, "allowed"))
		self.assertEqual(doc.events[-1].note, "amazon_listing:  → allowed")
		for field, value in (("amazon_listing", "allowed"), ("has_sales", 1)):
			self.as_user(SELLER_A, design_task.annotate, done, field, value)
		self.assertEqual(self.field(done, "events_count"), doc.events_count)

	def test_images_are_the_persons_own_uploads_and_are_attached_to_the_task(self):
		theirs = self.as_user(SELLER_B, self.private_file)
		with self.assertRaisesRegex(frappe.ValidationError, "Tải ảnh lên trước"):
			self.new(reference_files=[theirs.name])
		mine = self.as_user(SELLER_A, self.private_file)
		task = self.new(designer=DRAWER, reference_files=json.dumps([mine.name]))["task"]
		self.assertEqual(
			frappe.db.get_value("File", mine.name, ["attached_to_doctype", "attached_to_name"]), (TASK, task)
		)
		with self.assertRaisesRegex(frappe.ValidationError, "Tải ảnh lên trước"):
			self.new(reference_files=[mine.name])
		self.as_user(DRAWER, design_task.claim, task, "todo")
		image = self.as_user(DRAWER, self.private_file, b"result")
		self.as_user(DRAWER, design_task.submit, task, "in_progress", result_files=[image.name])
		self.assertEqual(frappe.get_doc(TASK, task).rounds[0].result_files, image.file_url)


class TestPausingAsTheDesigner(TaskCase):
	"""The designer who holds a task puts it aside and takes it up again, and gains no other move by it."""

	def held(self, status: str = "in_progress", **values) -> str:
		if status == "returned":
			task = self.submitted(**values)
			self.as_user(SELLER_A, design_task.return_, task, 1, "Chữ nhỏ")
			return task
		task = self.new(designer=DRAWER, **values)["task"]
		if status == "in_progress":
			self.as_user(DRAWER, design_task.claim, task, "todo")
		return task

	def test_the_holder_pauses_from_each_status_work_waits_in_and_takes_it_up_again(self):
		for status in ("todo", "in_progress", "returned"):
			with self.subTest(status=status):
				task = self.held(status, deadline="2026-12-30 10:00:00")
				self.assertEqual(self.as_user(DRAWER, design_task.pause, task, status, " Chờ ảnh "), "paused")
				doc = frappe.get_doc(TASK, task)
				self.assertEqual((doc.paused_from, str(doc.deadline)), (status, "2026-12-30 10:00:00"))
				last = doc.events[-1]
				self.assertEqual((last.event, last.by_user, last.note), ("paused", DRAWER, "Chờ ảnh"))
				self.assertEqual(self.as_user(DRAWER, design_task.resume, task), status)
				self.assertIsNone(self.field(task, "paused_from"))

	def test_the_holder_says_why(self):
		task = self.held()
		for reason in (None, "", "  \n", "x" * 1001):
			with self.subTest(reason=reason and len(reason)), self.assertRaises(frappe.ValidationError):
				self.as_user(DRAWER, design_task.pause, task, "in_progress", reason or "")
		self.assertEqual(self.field(task, "status"), "in_progress")

	def test_a_task_that_is_not_theirs_answers_like_one_that_does_not_exist(self):
		self.store("XYZ", CHANNEL_B)
		legacy = self.legacy_task()
		frappe.db.set_value(TASK, legacy, "designer", DRAWER)
		cases = {
			"of another designer": (DRAWER_2, self.held()),
			"of nobody": (DRAWER, self.new()["task"]),
			"of a store they do not see": (
				SELLER_DRAWER,
				self.new(user=LEAD_SELLER, design_store="XYZ")["task"],
			),
			"from Lark": (DRAWER, legacy),
			"not there": (DRAWER, "no-such-task"),
			"no name": (DRAWER, None),
		}
		for case, (user, task) in cases.items():
			for call, args in ((design_task.pause, ("todo", "x")), (design_task.resume, ())):
				with self.subTest(case=case, call=call.__name__), self.assertRaises(frappe.PermissionError):
					# Past the types of the arguments, which refuse a name that is no text before this.
					self.as_user(user, getattr(call, "__wrapped__", call), task, *args)

	def test_who_paused_decides_whether_the_designer_takes_it_up_again(self):
		task = self.held()
		self.as_user(DRAWER, design_task.pause, task, "in_progress", "Chờ ảnh")
		# A change of the brief meanwhile is no pause of its own.
		self.as_user(LEAD, design_task.update, task, "paused", {"theme": "Mèo"})
		self.assertEqual(self.as_user(DRAWER, design_task.resume, task), "in_progress")
		self.as_user(LEAD, design_task.pause, task, "in_progress", "Đơn gấp trước")
		with self.assertRaisesRegex(frappe.ValidationError, "Nhờ người quản lý mở lại"):
			self.as_user(DRAWER, design_task.resume, task)
		self.assertEqual(self.as_user(LEAD, design_task.resume, task), "in_progress")

	def test_a_paused_task_given_to_another_is_taken_up_by_who_manages_it_only(self):
		task = self.held()
		self.as_user(DRAWER, design_task.pause, task, "in_progress", "Chờ ảnh")
		self.as_user(LEAD, design_task.assign, task, DRAWER_2, "paused")
		self.assertRaises(frappe.PermissionError, self.as_user, DRAWER, design_task.resume, task)
		with self.assertRaisesRegex(frappe.ValidationError, "Nhờ người quản lý mở lại"):
			self.as_user(DRAWER_2, design_task.resume, task)
		self.assertEqual(self.as_user(LEAD, design_task.resume, task), "in_progress")

	def test_the_holder_gains_no_other_move_of_a_manager(self):
		task = self.held()
		for call, args in (
			(design_task.assign, (DRAWER_2, "in_progress")),
			(design_task.update, ("in_progress", {"theme": "x"})),
			(design_task.void, ("in_progress", "x")),
			(design_task.annotate, ("creative_ratio", "original")),
			(design_task.cancel_fix, ("done",)),
		):
			with self.subTest(call=call.__name__):
				self.assertRaises(frappe.PermissionError, self.as_user, DRAWER, call, task, *args)

	def test_a_task_given_away_at_that_moment_is_not_paused(self):
		task = self.held()
		self.as_user(LEAD, design_task.assign, task, DRAWER_2, "in_progress")
		self.assertRaises(
			frappe.PermissionError, self.as_user, DRAWER, design_task.pause, task, "in_progress", "x"
		)
		real = design_task._reason

		def given_back_meanwhile(*args):
			design_task.write(
				task, ("in_progress",), "in_progress", event={"event": "assigned"}, designer=DRAWER
			)
			return real(*args)

		with (
			patch.object(design_task, "_reason", side_effect=given_back_meanwhile),
			self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"),
		):
			self.as_user(DRAWER_2, design_task.pause, task, "in_progress", "x")
		self.assertEqual(self.field(task, "status"), "in_progress")


class TestAssigningWhatWasSeen(TaskCase):
	"""`assign` with the round the person saw, and with a priority and a note that go with it or not at all."""

	def state(self, task: str) -> tuple:
		row = frappe.db.get_value(TASK, task, ["designer", "priority", "events_count"])
		return (*row, frappe.db.count(COMMENT, {"task": task}))

	def assign(self, task: str, designer=DRAWER_2, seen="in_progress", user=LEAD, **more):
		return self.as_user(user, design_task.assign, task, designer, seen, **more)

	def working(self) -> str:
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		return task

	def test_a_task_handed_in_and_taken_back_meanwhile_is_not_given_on(self):
		task = self.working()
		self.as_user(DRAWER, design_task.submit, task, "in_progress", LINK)
		self.as_user(DRAWER, design_task.recall_submission, task, 1, 0)
		status, designer = self.field(task, "status"), self.field(task, "designer")
		before = self.state(task)
		self.assertEqual(designer, DRAWER)
		for to in (DRAWER_2, DRAWER):  # also when it would change nothing
			with self.subTest(to=to), self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
				self.assign(task, to, status, seen_round=0)
		self.assertEqual(self.state(task), before)
		self.assertEqual(self.assign(task, seen=status, seen_round=1), status)
		self.assertEqual(self.field(task, "designer"), DRAWER_2)

	def test_the_write_itself_holds_the_round(self):
		task = self.working()
		real = design_task._designer

		def one_more_round(*args):
			frappe.db.set_value(TASK, task, "rounds_count", 1)
			return real(*args)

		with (
			patch.object(design_task, "_designer", side_effect=one_more_round),
			self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"),
		):
			self.assign(task, seen_round=0)
		self.assertEqual(self.field(task, "designer"), DRAWER)

	def test_a_round_that_is_no_number_is_refused(self):
		task = self.working()
		for seen in ("x", [0], True, 1.5):
			with self.subTest(seen=seen), self.assertRaises((frappe.ValidationError, frappe.FrappeTypeError)):
				self.assign(task, seen_round=seen)
		self.assertEqual(self.field(task, "designer"), DRAWER)

	def test_a_priority_and_a_note_go_with_the_task_in_one_step(self):
		task = self.working()
		events = self.field(task, "events_count")
		self.assign(task, seen_round=0, priority=2, note=" Gấp, khách đang chờ ")
		self.assertEqual(self.state(task), (DRAWER_2, 2, events + 1, 1))
		self.assertEqual(
			frappe.get_doc(TASK, task).events[-1].note,
			f"designer: {DRAWER} → {DRAWER_2}, priority: 0 → 2",
		)
		self.assertEqual(frappe.db.get_value(COMMENT, {"task": task}, "body"), "Gấp, khách đang chờ")
		told = frappe.get_all(
			"Notification Log",
			filters={"for_user": DRAWER_2, "document_name": task},
			pluck="subject",
			order_by="creation asc, name asc",
		)
		self.assertCountEqual([words.split(":")[0] for words in told], ["Được giao việc", "Bình luận mới"])

	def test_a_note_that_grows_as_it_is_cleaned_is_measured_as_typed(self):
		task = self.working()
		self.assign(task, note="x" * (design_comment.MAX_BODY - 3) + "S<M")
		body = frappe.db.get_value(COMMENT, {"task": task}, "body")
		self.assertEqual(len(body), design_comment.MAX_BODY + 1)

	def test_an_empty_note_and_the_same_priority_write_nothing_more(self):
		task = self.working()
		self.assign(task, priority=0, note="  ")
		self.assertEqual(frappe.get_doc(TASK, task).events[-1].note, f"designer: {DRAWER} → {DRAWER_2}")
		self.assertEqual(frappe.db.count(COMMENT, {"task": task}), 0)

	def test_nothing_is_written_when_one_part_is_refused(self):
		task = self.working()
		before = self.state(task)
		# SELLER_DRAWER manages the tasks of the store as a Seller and did not ask for this one.
		cases = (
			({"priority": 9}, LEAD, frappe.ValidationError),
			({"note": "x" * (design_comment.MAX_BODY + 1)}, LEAD, frappe.ValidationError),
			({"priority": 1, "note": "Gấp", "seen_round": 3}, LEAD, frappe.ValidationError),
			({"priority": 1, "note": "Gấp"}, SELLER_DRAWER, frappe.PermissionError),
		)
		for more, user, refused in cases:
			with self.subTest(more=list(more), user=user), self.assertRaises(refused):
				self.assign(task, user=user, **more)
			self.assertEqual(self.state(task), before)
		with (
			patch.object(design_comment, "PER_MINUTE", 0),
			self.assertRaisesRegex(frappe.ValidationError, "quá nhanh"),
		):
			self.assign(task, note="Gấp")
		self.assertEqual(self.state(task), before)

	def test_the_designer_who_holds_it_already_gets_neither(self):
		task = self.working()
		before = self.state(task)
		self.assertEqual(self.assign(task, DRAWER, priority=2, note="Gấp"), "in_progress")
		self.assertEqual(self.state(task), before)


class TestLegacyAndWrites(TaskCase):
	def test_a_legacy_row_takes_no_move_but_notes_once_done(self):
		legacy = self.legacy_task()
		for user, call, args in (
			(DRAWER, design_task.claim, ("todo",)),
			# On purpose: who manages the task hears that it is only read, while the designer who holds it is answered as
			# for a task that is not theirs (`TestPausingAsTheDesigner`).
			(SELLER_A, design_task.pause, ("todo", "x")),
			(SELLER_A, design_task.void, ("todo", "x")),
			(LEAD, design_task.assign, (DRAWER, "todo")),
			(SELLER_A, design_task.update, ("todo", {"theme": "x"})),
			(SELLER_A, design_task.approve, (1,)),
			(SELLER_A, design_task.return_, (1, "x")),
			(SELLER_A, design_task.resume, ()),
			(LEAD, design_task.void_sku, ("x",)),
		):
			with (
				self.subTest(call=call.__name__),
				self.assertRaisesRegex(frappe.ValidationError, "chỉ để xem"),
			):
				self.as_user(user, call, legacy, *args)
		self.assertFalse(design_task.write(legacy, ("todo",), "in_progress", event={"event": "claimed"}))
		self.assertEqual((self.field(legacy, "status"), self.field(legacy, "events_count")), ("todo", 1))
		done = self.legacy_task("done")
		with self.assertRaisesRegex(frappe.ValidationError, "chỉ để xem"):
			self.as_user(SELLER_A, design_task.revise, done, "Sửa")
		self.as_user(SELLER_A, design_task.annotate, done, "creative_ratio", "original")
		self.assertEqual(self.field(done, "creative_ratio"), "original")

	def test_only_the_service_writes_a_task_and_none_is_deleted_or_renamed(self):
		task = self.new()["task"]
		doc = frappe.get_doc(TASK, task)
		doc.theme = "Desk"
		with self.assertRaises(frappe.PermissionError):
			doc.save(ignore_permissions=True)
		with self.assertRaises(frappe.ValidationError):
			frappe.delete_doc(TASK, task, ignore_permissions=True)
		with self.assertRaises(frappe.ValidationError):
			frappe.rename_doc(TASK, task, "renamed-task", force=True)
		with writing(TASK_WRITE), self.assertRaises(frappe.PermissionError):
			frappe.get_doc(
				{"doctype": TASK, "work_type": "order", "is_legacy": 1, "status": "done", "legacy_key": "k1"}
			).insert(ignore_permissions=True)


class TestMockups(TaskCase):
	"""Pictures of the work on the product, sent beside the result of a round."""

	def setUp(self):
		super().setUp()
		self.task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, self.task, "todo")

	def mockups(self, count: int) -> list[str]:
		return [self.as_user(DRAWER, private_upload, picture()).name for _ in range(count)]

	def submit(self, results: int = 1, **kwargs):
		files = [self.as_user(DRAWER, private_upload, picture(), "result.png").name for _ in range(results)]
		return self.as_user(
			DRAWER, design_task.submit, self.task, "in_progress", result_files=files, **kwargs
		)

	def assert_not_sent(self) -> None:
		self.assertEqual(
			(self.field(self.task, "status"), self.field(self.task, "rounds_count")), ("in_progress", 0)
		)
		self.assertEqual(frappe.db.count("File", {"attached_to_name": self.task}), 0)

	def test_a_round_takes_nine_mockups_and_ten_files_in_all(self):
		many = self.mockups(design_task.MAX_FILES)
		for results, count, said in ((1, 10, "tối đa 9 mockup"), (2, 9, "tính cả mockup")):
			with self.subTest(results=results), self.assertRaisesRegex(frappe.ValidationError, said):
				self.submit(results, mockups=many[:count])
			self.assert_not_sent()
		self.assertEqual(self.submit(1, mockups=many[:9]), "submitted")
		round_ = frappe.get_doc(TASK, self.task).rounds[0]
		self.assertEqual(len(round_.mockup_files.splitlines()), 9)
		self.assertEqual(len(round_.result_files.splitlines()), 1)
		self.assertEqual(self.field(self.task, "has_mockup"), 1)
		self.assertEqual(
			frappe.db.count("File", {"attached_to_name": self.task, "attached_to_field": design_task.MOCKUP}),
			9,
		)

	def test_a_mockup_goes_with_a_link_and_never_alone(self):
		(mockup,) = self.mockups(1)
		with self.assertRaisesRegex(frappe.ValidationError, "ít nhất một link"):
			self.submit(0, mockups=[mockup])
		self.assert_not_sent()
		self.assertEqual(self.submit(0, result_links=LINK, mockups=[mockup]), "submitted")

	def test_a_mockup_is_judged_by_its_bytes(self):
		for reason, (data, name) in not_mockups().items():
			file = self.as_user(DRAWER, private_upload, data, name)
			with self.subTest(reason), self.assertRaisesRegex(frappe.ValidationError, "Mockup phải là"):
				self.submit(mockups=[file.name])
			self.assert_not_sent()
		(mockup,) = self.mockups(1)
		with (
			patch.object(task_cover, "MAX_PIXELS", 8 * 8 - 1),
			self.assertRaisesRegex(frappe.ValidationError, "quá lớn"),
		):
			self.submit(mockups=[mockup])
		self.assert_not_sent()
		for kind, name in (("JPEG", "a.jpg"), ("WEBP", "b.webp")):
			file = self.as_user(DRAWER, private_upload, picture(kind), name)
			self.assertEqual(
				self.as_user(DRAWER, design_task._mockups, [file.name], 1), [(file.name, file.file_url)]
			)

	def test_a_mockup_too_heavy_for_a_preview_is_refused(self):
		file = self.as_user(DRAWER, private_upload, picture())
		size = len(file.get_content(encodings=[]))
		with patch.object(task_cover, "MAX_BYTES", size - 1):
			with (
				patch.object(type(file), "get_content", side_effect=AssertionError("read")),
				self.assertRaisesRegex(frappe.ValidationError, "quá lớn"),
			):
				self.submit(0, result_links=LINK, mockups=[file.name])
			self.assert_not_sent()
			# The size of the File says less than its bytes.
			frappe.db.set_value("File", file.name, "file_size", 1)
			with self.assertRaisesRegex(frappe.ValidationError, "quá lớn"):
				self.submit(0, result_links=LINK, mockups=[file.name])
			self.assert_not_sent()
		with patch.object(task_cover, "MAX_BYTES", size):
			self.assertEqual(self.submit(0, result_links=LINK, mockups=[file.name]), "submitted")

	def test_an_upload_changed_since_it_was_checked_is_refused_and_nothing_stays(self):
		"""Another request makes the File public, or gives it another URL, between the check and the attaching."""
		real = design_task._attach
		for role in ("result", "mockup"):
			for change in ({"is_private": 0}, {"file_url": "/private/files/other.png"}):
				files = [self.as_user(DRAWER, private_upload, picture()) for _ in range(2)]
				moved = files[0] if role == "result" else files[1]

				def attach(*args, moved=moved, change=change):
					frappe.db.set_value("File", moved.name, change)
					real(*args)

				# The request that is refused is rolled back whole, so nothing of it may be committed before.
				frappe.db.savepoint("request")
				with (
					self.subTest(role=role, change=change),
					patch.object(frappe.db, "commit", side_effect=AssertionError("committed")),
					patch.object(design_task, "_attach", side_effect=attach),
					self.assertRaisesRegex(frappe.ValidationError, "Tải ảnh lên trước"),
				):
					self.as_user(
						DRAWER,
						design_task.submit,
						self.task,
						"in_progress",
						result_files=[files[0].name],
						mockups=[files[1].name],
					)
				frappe.db.rollback(save_point="request")
				self.assert_not_sent()
				self.assertEqual(frappe.db.count("VET Design Task Round", {"parent": self.task}), 0)

	def test_two_uploads_of_one_picture_are_not_result_and_mockup(self):
		data = picture()
		one, other = (self.as_user(DRAWER, private_upload, data) for _ in range(2))
		self.assertNotEqual(one.name, other.name)
		self.assertEqual(one.file_url, other.file_url)
		with self.assertRaisesRegex(frappe.ValidationError, "không vừa là"):
			self.as_user(
				DRAWER,
				design_task.submit,
				self.task,
				"in_progress",
				result_files=[one.name],
				mockups=[other.name],
			)
		self.assert_not_sent()

	def test_a_mockup_of_an_earlier_round_never_answers_for_a_result(self):
		data = picture()
		mockup, result = (
			self.as_user(DRAWER, private_upload, data, name) for name in ("mockup.png", "result.png")
		)
		self.submit(mockups=[mockup.name])
		self.as_user(DRAWER, design_task.recall_submission, self.task, 1, 0)
		self.as_user(DRAWER, design_task.submit, self.task, "in_progress", result_files=[result.name])
		self.assertEqual(result.file_url, mockup.file_url)
		# Whichever File the database gives first.
		for first, last in ((mockup, result), (result, mockup)):
			frappe.db.set_value("File", first.name, "creation", "2026-01-01")
			frappe.db.set_value("File", last.name, "creation", "2026-01-02")
			with self.subTest(first=first.file_name):
				self.assertEqual(task_cover._source(self.task).name, result.name)
				(facts,) = file_check._facts(self.task, result.file_url)
				self.assertEqual(facts["file"], "result.png")
		frappe.db.delete("File", {"name": result.name})
		self.assertIsNone(task_cover.pick(self.task))
		(facts,) = file_check._facts(self.task, result.file_url)
		self.assertEqual(facts["warnings"], [file_check.UNREADABLE_IMAGE])

	def test_a_phone_picture_with_a_second_one_inside_is_a_mockup(self):
		data = phone_jpeg()
		self.assertEqual(Image.open(io.BytesIO(data)).format, "MPO")
		file = self.as_user(DRAWER, private_upload, data, "phone.jpg")
		self.assertEqual(self.submit(mockups=[file.name]), "submitted")
		made = {}
		with (
			patch.object(thumbs, "enabled", return_value=True),
			patch.object(thumbs, "put", side_effect=lambda key, body, kind: made.update({key: (body, kind)})),
		):
			task_cover.make_thumbs(self.task, [file.file_url])
		((key, (body, kind)),) = made.items()
		self.assertEqual((key, kind), (task_cover.thumb_key(file.content_hash), "image/webp"))
		small = Image.open(io.BytesIO(body))
		self.assertEqual((small.format, small.size), ("WEBP", (256, 171)))
		# The first of its two pictures.
		first = Image.open(io.BytesIO(data)).convert("RGB").getpixel((300, 200))
		self.assertTrue(
			all(abs(a - b) < 12 for a, b in zip(small.convert("RGB").getpixel((128, 85)), first, strict=True))
		)

	def test_the_thumbnails_of_the_results_and_of_the_mockups_are_made(self):
		with patch.object(task_cover, "queue_thumbs") as queued:
			self.submit(mockups=self.mockups(2))
		round_ = frappe.get_doc(TASK, self.task).rounds[0]
		queued.assert_called_once_with(
			self.task, [*round_.result_files.splitlines(), *round_.mockup_files.splitlines()]
		)


class TestTasksAcrossConnections(IntegrationTestCase):
	"""What two connections see needs committed rows: each test commits a store and its tasks, and the class removes
	them at the end. The rounds are handed in by a designer name that needs no user, and Administrator decides."""

	stores: ClassVar[list[str]] = []
	DESIGNER = "race-designer@example.test"

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		testing.make_user(DRAWER, ("VET Designer",))

	def setUp(self):
		super().setUp()
		code = "RACE" + "".join(random.choices(string.ascii_uppercase, k=6))
		frappe.get_doc(
			{"doctype": STORE, "store_code": code, "label": code, "status": "live", "no_lark_history": 1}
		).insert(ignore_permissions=True)
		self.stores.append(code)
		self.code = code
		self.tasks = [self.submitted(n) for n in (1, 2)]
		frappe.db.commit()  # nosemgrep

	@classmethod
	def tearDownClass(cls):
		frappe.db.rollback()
		for code in cls.stores:
			tasks = frappe.get_all(TASK, filters={"design_store": code}, pluck="name")
			for child in (ROUND, EVENT):
				frappe.db.delete(child, {"parent": ["in", tasks or [""]]})
			frappe.db.delete(TASK, {"design_store": code})
			frappe.db.delete("VET Design", {"name": ["like", f"MUG-{code}%"]})
			frappe.db.delete(COUNTER, {"name": code})
			frappe.db.delete(STORE, {"name": code})
		frappe.db.commit()  # nosemgrep
		super().tearDownClass()

	def submitted(self, n: int) -> str:
		task = design_task._insert(
			{
				"work_type": "design",
				"design_store": self.code,
				"sku": f"MUG-{self.code}{n}",
				"product": "MUG",
			},
			"created",
		).name
		frappe.set_user(self.DESIGNER)
		try:
			design_task.write(
				task, ("todo",), "submitted", event={"event": "submitted"}, new_round={"result_links": LINK}
			)
		finally:
			frappe.set_user("Administrator")
		return task

	def test_a_decision_waits_for_the_one_taken_first_and_then_finds_the_task_moved(self):
		task = self.tasks[0]
		design_task.approve(task, 1)  # held, not committed

		def return_with_short_wait():
			frappe.db.sql("set session innodb_lock_wait_timeout = 1")
			return design_task.return_(task, 1, "Sai màu")

		self.assertIn("error", on_another_connection(return_with_short_wait))
		frappe.db.commit()  # nosemgrep
		after = on_another_connection(lambda: design_task.return_(task, 1, "Sai màu"))
		self.assertIn("đã đổi trạng thái", str(after.get("error")))
		doc = frappe.get_doc(TASK, task)
		self.assertEqual(doc.status, "done")
		self.assertEqual([r.decision for r in doc.rounds], ["approved"])
		self.assertEqual([e.idx for e in doc.events], list(range(1, doc.events_count + 1)))

	def test_a_note_that_fails_after_the_move_takes_the_move_back(self):
		task = design_task._insert(
			{"work_type": "design", "design_store": self.code, "sku": f"MUG-{self.code}8", "product": "MUG"},
			"created",
		).name
		frappe.db.commit()  # nosemgrep

		def written() -> dict:
			row = frappe.db.get_value(TASK, task, ["designer", "priority", "status", "events_count"])
			told = frappe.db.count("Notification Log", {"document_name": task})
			events = frappe.db.count(EVENT, {"parent": task})
			return {
				"row": list(row),
				"told": told,
				"events": events,
				"notes": frappe.db.count(COMMENT, {"task": task}),
			}

		before, moved = written(), []

		def fail(*_args):
			moved.append((written(), len(frappe.db.after_commit)))
			raise RuntimeError("the note is not written")

		jobs = len(frappe.db.after_commit)
		with patch.object(design_comment, "write", side_effect=fail), self.assertRaises(RuntimeError):
			design_task.assign(task, DRAWER, "todo", seen_round=0, priority=2, note="Gấp")
		# The move and its notice were there by then, and another connection never saw them.
		self.assertEqual(moved[0][0]["row"][:2], [DRAWER, 2])
		self.assertGreater(moved[0][0]["told"], before["told"])
		self.assertGreater(moved[0][1], jobs)
		self.assertEqual(on_another_connection(written), {"result": before})
		frappe.db.rollback()  # what a request does with an error
		self.assertEqual(written(), before)
		self.assertEqual(len(frappe.db.after_commit), 0)

	def test_two_tasks_move_at_once_without_waiting(self):
		first, second = self.tasks
		design_task.approve(first, 1)  # held, not committed

		def approve_with_short_wait():
			frappe.db.sql("set session innodb_lock_wait_timeout = 1")
			return design_task.approve(second, 1)

		self.assertEqual(on_another_connection(approve_with_short_wait), {"result": "done"})
		frappe.db.commit()  # nosemgrep
		self.assertEqual(
			frappe.get_all(TASK, filters={"name": ["in", self.tasks]}, pluck="status"), ["done", "done"]
		)

	def test_a_designer_who_also_decides_cannot_approve_a_round_handed_in_after_their_read(self):
		task = design_task._insert(
			{"work_type": "design", "design_store": self.code, "sku": f"MUG-{self.code}9", "product": "MUG"},
			"created",
		).name
		design_task.write(
			task, ("todo",), "in_progress", event={"event": "claimed"}, designer="Administrator"
		)
		frappe.db.commit()  # nosemgrep
		# Production reads without snapshot isolation: the UPDATE sees a row committed after this read.
		frappe.db.sql("set session innodb_snapshot_isolation = OFF")
		try:
			self.assertEqual(frappe.db.get_value(TASK, task, "status"), "in_progress")  # this request's read
			handed_in = on_another_connection(
				lambda: design_task.submit(task, "in_progress", result_links=LINK)
			)
			self.assertEqual(handed_in, {"result": "submitted"})
			with self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"):
				design_task.approve(task, 1)
		finally:
			frappe.db.rollback()
			frappe.db.sql("set session innodb_snapshot_isolation = DEFAULT")
		self.assertEqual(frappe.db.get_value(TASK, task, "status"), "submitted")
