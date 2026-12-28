"""The design tasks of order items, through vet_erp's own case for them (`testing.OrderDesignCase`): a line of the upload
tests, a designer's file as the board holds it, and the real `take_in_board_file` the submit calls. The board's tasks
are the ones this app registers, so vet_erp asks `of_designs` for the designer, as it does in production."""

import hashlib
import re
from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

import frappe
from frappe.utils import getdate, now_datetime
from vet_erp.contract import testing

from vet_design_board import (
	design_lark,
	design_order,
	design_points,
	design_reminder,
	design_task,
	design_task_notice,
	design_withdraw,
	task_cover,
)
from vet_design_board.core import board_free_filter as free_filter
from vet_design_board.core import design_lark_card
from vet_design_board.design_board_setup import (
	CATEGORY,
	COMMENT,
	CREATIVE_LEAD,
	PRODUCT,
	SETTINGS,
	SKU,
	STORE,
	TASK,
)
from vet_design_board.screens import design_board, design_overview
from vet_design_board.screens import design_points as points_screen
from vet_design_board.tests.design_board_testing import (
	channel_store,
	not_mockups,
	picture,
	private_upload,
)
from vet_design_board.tests.test_design_task_flow import file_bytes

DRAWER, APPROVER, OUTSIDER, DESIGN = (
	testing.DRAWER,
	testing.APPROVER,
	testing.OUTSIDER,
	testing.REQUEST_SKU,
)
DESIGNER_B = testing.email("order-designer-b")
# A Fulfillment person who also has the board's own read role: the board may not let them read the task by its store rule.
STAFF_COORDINATOR = testing.email("order-staff-coordinator")
# A Seller, who manages the tasks of her stores but is no Creative Lead.
SELLER = testing.email("order-seller")
# A person who manages the tasks as a Seller and works them as a Designer, with no Creative Lead role.
SELLER_DESIGNER = testing.email("order-seller-designer")
# A Creative Lead who reads the stores of another channel store only.
CREATIVE = testing.email("order-creative-lead")
# The internal store's own channel store: an internal store shares its channel store with no other store.
FALLBACK_CHANNEL = "DESBOARD-ORDER-IN"
GIF = b"GIF89a" + bytes(40)
KEY = f"{DESIGN}|front"
TASK_FIELDS = [
	"status",
	"fix_requested",
	"fix_note",
	"designer",
	"points",
	"points_status",
	"done_day",
	"rounds_count",
	"order_key",
	"order_line",
	"order_design",
	"placement",
	"work_type",
	"sku_ref",
	"design_store",
]


class OrderTaskCase(testing.OrderDesignCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		testing.make_user(DESIGNER_B, ("VET Designer",))
		testing.make_user(STAFF_COORDINATOR, ("VET Coordinator", "VET Staff"))

	def setUp(self):
		super().setUp()
		if not frappe.db.exists(PRODUCT, "MUG"):
			frappe.get_doc({"doctype": PRODUCT, "product_code": "MUG", "label": "Mug"}).insert(
				ignore_permissions=True
			)
		self.category = frappe.db.get_value(CATEGORY, {"category_name": "Order mug"}) or (
			frappe.get_doc({"doctype": CATEGORY, "category_name": "Order mug", "product": "MUG", "points": 2})
			.insert(ignore_permissions=True)
			.name
		)
		# The kind a designer picks an order task's category from as they claim it.
		frappe.db.set_value(CATEGORY, self.category, {"design_kind": design_order.ORDER_KIND, "active": 1})
		self.board_store = self.make_store("ORD")
		# vet_erp makes the design of the line before it opens a task (`order_design.open_task`); these tests open directly
		if not frappe.db.exists("VET Design", DESIGN):
			frappe.get_doc({"doctype": "VET Design", "design_code": DESIGN}).insert(ignore_permissions=True)

	def make_store(self, code: str, **values) -> str:
		found = frappe.db.get_value(STORE, {"store_code": code})
		if found:
			frappe.db.set_value(STORE, found, {"channel_store": self.store(), **values})
			return found
		return (
			frappe.get_doc(
				{
					"doctype": STORE,
					"store_code": code,
					"label": f"Store {code}",
					"channel_store": self.store(),
					"status": "live",
					"no_lark_history": 1,
					**values,
				}
			)
			.insert(ignore_permissions=True)
			.name
		)

	def open(self, user=APPROVER, placement="front", files=None, **kwargs) -> dict:
		"""What vet_erp passes the board once the person's ask is checked."""
		return self.as_user(
			user,
			design_order.open_for_line,
			self.line,
			DESIGN,
			placement,
			self.store(),
			"Missing file",
			kwargs.pop("note", "Logo to hơn"),
			files or [],
			now_datetime() + timedelta(hours=24),
			**kwargs,
		)

	def claimed(self, user=DRAWER) -> str:
		task = self.open()["task"]
		self.as_user(user, design_task.claim, task, "todo", self.category)
		return task

	def hand_in(self, task: str, data: bytes | None = None, user=DRAWER, name="front.png", **kwargs):
		file = self.board_file(data or self.master(), name, user)
		seen = frappe.db.get_value(TASK, task, "status")
		return self.as_user(user, design_task.submit, task, seen, result_files=[file.name], **kwargs)

	def row(self, task: str) -> frappe._dict:
		return frappe.db.get_value(TASK, task, TASK_FIELDS, as_dict=True)

	def events(self, task: str) -> list[str]:
		return frappe.get_all(
			"VET Design Task Event", filters={"parent": task}, pluck="event", order_by="idx asc"
		)


class TestOpening(OrderTaskCase):
	def test_opening_twice_gives_one_task_and_no_sku(self):
		skus = frappe.db.count(SKU)
		mine = self.board_file(b"reference one", "reference.png", APPROVER)
		first = self.open(files=[(mine.name, mine.file_url)])
		second = self.open(user=testing.LEAD)
		self.assertEqual((first["created"], second["created"]), (True, False))
		self.assertEqual(first["task"], second["task"])
		self.assertEqual(frappe.db.count(TASK, {"order_key": KEY}), 1)
		self.assertEqual(frappe.db.count(SKU), skus)
		row = self.row(first["task"])
		self.assertEqual(
			(row.work_type, row.status, row.sku_ref, row.design_store, row.order_key),
			("order", "todo", None, self.board_store, KEY),
		)
		self.assertEqual((row.order_line, row.order_design, row.placement), (self.line, DESIGN, "front"))
		task = frappe.get_doc(TASK, first["task"])
		self.assertEqual((task.requested_by, task.quantity), (APPROVER, 1))
		self.assertIn("Logo to hơn", task.request_text)
		self.assertEqual(
			frappe.db.get_value("File", mine.name, ["attached_to_doctype", "attached_to_name"]),
			(TASK, first["task"]),
		)
		self.assertEqual(first["route"], f"/design/board?task={first['task']}")

	def test_a_done_task_does_not_hold_the_key_so_the_next_ask_makes_a_new_task(self):
		task = self.claimed()
		self.hand_in(task)
		again = self.open()
		self.assertTrue(again["created"])
		self.assertNotEqual(again["task"], task)

	def test_no_store_and_several_stores_make_no_task(self):
		if fallback := frappe.db.get_value(STORE, {"store_code": design_order.ORDER_FALLBACK_STORE}):
			frappe.db.set_value(STORE, fallback, "status", "closed")
		frappe.db.set_value(STORE, self.board_store, "status", "closed")
		self.assertEqual(self.open(), {"no_store": self.store()})
		frappe.db.set_value(STORE, self.board_store, "status", "live")
		other = self.make_store("ORE")
		asked = self.open()
		self.assertEqual({row["name"] for row in asked["stores"]}, {self.board_store, other})
		self.assertEqual(frappe.db.count(TASK, {"order_key": KEY}), 0)
		made = self.open(design_store=other)
		self.assertEqual(frappe.db.get_value(TASK, made["task"], "design_store"), other)

	def test_an_order_no_live_store_takes_goes_to_the_fallback_store(self):
		for name in frappe.get_all(STORE, {"channel_store": self.store()}, pluck="name"):
			frappe.db.set_value(STORE, name, "status", "closed")
		channel_store(FALLBACK_CHANNEL)
		code = design_order.ORDER_FALLBACK_STORE
		fallback = frappe.db.get_value(STORE, {"store_code": code})
		if fallback:
			frappe.db.set_value(STORE, fallback, {"status": "live", "internal": 1, "partner": 0})
		else:
			fallback = (
				frappe.get_doc(
					{
						"doctype": STORE,
						"store_code": code,
						"label": f"Store {code}",
						"channel_store": FALLBACK_CHANNEL,
						"status": "live",
						"internal": 1,
						"no_lark_history": 1,
					}
				)
				.insert(ignore_permissions=True)
				.name
			)
		made = self.open()
		self.assertTrue(made["created"])
		self.assertEqual(frappe.db.get_value(TASK, made["task"], "design_store"), fallback)
		# An open queue still: a designer claims it and hands the file in.
		self.as_user(DRAWER, design_task.claim, made["task"], "todo", self.category)
		self.assertEqual(self.hand_in(made["task"])["status"], "done")


class TestSubmitting(OrderTaskCase):
	def test_an_order_task_has_no_pins_to_tick_and_ignores_the_list(self):
		task = self.claimed()
		self.assertEqual(self.hand_in(task, fixed_pins="not json")["status"], "done")

	def test_a_submit_takes_the_file_in_and_pays_once(self):
		task = self.claimed()
		frappe.db.set_value(TASK, task, "category", self.category)
		data = self.master()
		self.assertEqual(self.hand_in(task, data), {"status": "done", "state": "taken_in"})
		row = self.row(task)
		self.assertEqual(
			(row.status, row.points, row.done_day, row.rounds_count, row.order_key, row.fix_requested),
			("done", 2, getdate(), 1, None, 0),
		)
		artwork = self.artwork(DESIGN)
		self.assertEqual((artwork.status, artwork.source, artwork.drawn_by), ("Approved", "board", DRAWER))
		self.assertEqual(artwork.checksum, hashlib.sha256(data).hexdigest())
		self.assertEqual(self.events(task)[-1], "file_taken_in")

	def answered(self, answer: dict) -> tuple[str, dict]:
		"""A hand-in that vet_erp answers with `answer`."""
		task = self.claimed()
		with patch.object(design_order.erp_design, "take_in_board_file", return_value=answer):
			return task, self.hand_in(task)

	def bells_of_the_file(self) -> list[str]:
		told = frappe.get_all(
			"Notification Log", filters={"for_user": APPROVER, "document_name": self.line}, pluck="subject"
		)
		return [subject for subject in told if not subject.startswith("Đã nhận việc")]

	def test_a_customize_file_waits_for_fulfillment_and_the_board_rings_nobody(self):
		task, answer = self.answered({"state": "taken_in", "in_use": False, "published": False})
		self.assertEqual(answer, {"status": "done", "state": "waits"})
		self.assertEqual((self.row(task).status, self.events(task)[-1]), ("done", "file_waits"))
		self.assertEqual(self.bells_of_the_file(), [])

	def test_an_erp_that_does_not_say_whether_the_file_is_in_use_keeps_the_words_of_before(self):
		task, answer = self.answered({"state": "taken_in", "published": True})
		self.assertEqual(answer, {"status": "done", "state": "taken_in"})
		self.assertEqual(self.events(task)[-1], "file_taken_in")
		self.assertEqual(self.bells_of_the_file(), [f"File đã vào đơn: {DESIGN}"])

	def test_a_file_that_a_person_put_in_use_is_kept_and_the_task_is_still_done(self):
		self.send(self.master(), user=testing.DUAL)
		task = self.claimed()
		answer = self.hand_in(task, self.master(pixel=(1, 2, 3, 255)))
		self.assertEqual(answer, {"status": "done", "state": "kept_existing"})
		self.assertEqual(self.row(task).status, "done")
		self.assertEqual(self.events(task)[-1], "file_kept")
		self.assertEqual(self.artwork(DESIGN).source, "upload")

	def test_the_same_bytes_in_use_already_are_done_and_kept_and_the_requester_is_told_so(self):
		self.send(self.master(), user=testing.DUAL)
		task = self.claimed()
		answer = self.hand_in(task, self.master())
		self.assertEqual(answer, {"status": "done", "state": "duplicate"})
		self.assertEqual(self.events(task)[-1], "file_kept")
		self.assertEqual(self.row(task).status, "done")

	def test_the_requester_who_cannot_read_the_board_is_told_in_the_bell_through_the_order_item(self):
		task = self.claimed()
		self.hand_in(task)
		told = frappe.get_all(
			"Notification Log",
			filters={"for_user": APPROVER, "document_type": "VET Order Line", "document_name": self.line},
			pluck="subject",
		)
		# the claim is told too ("Đã nhận việc"); the submit tells the take-in once
		self.assertEqual([s for s in told if s.startswith("File đã vào đơn")], [f"File đã vào đơn: {DESIGN}"])
		self.assertFalse(
			frappe.get_all("Notification Log", filters={"for_user": APPROVER, "document_type": TASK})
		)
		self.assertTrue(design_order.line_route(self.line).startswith("/fulfillment/orders/"))

	def test_a_refusal_of_the_take_in_rolls_the_submit_back(self):
		task = self.claimed()
		before = self.row(task)
		file = self.board_file(GIF, "front.png", DRAWER)
		with self.assertRaisesRegex(frappe.ValidationError, "not the PNG or JPG"):
			self.as_user(DRAWER, design_task.submit, task, "in_progress", result_files=[file.name])
		self.assertEqual(self.row(task), before)
		self.assertEqual(self.events(task), ["created", "claimed"])
		self.assertEqual(frappe.db.count("VET Design Task Round", {"parent": task}), 0)
		self.assertFalse(frappe.db.get_value("File", file.name, "attached_to_name"))
		self.assertEqual(frappe.get_all("VET Artwork", filters={"parent": DESIGN}), [])

	def test_only_the_designer_of_the_task_submits_and_only_a_file(self):
		task = self.claimed()
		file = self.board_file(self.master(), "front.png", DESIGNER_B)
		for user in (DESIGNER_B, OUTSIDER):
			with self.subTest(user=user), self.assertRaises(frappe.PermissionError):
				self.as_user(user, design_task.submit, task, "in_progress", result_files=[file.name])
		mine = self.board_file(self.master(), "front.png", DRAWER)
		for kwargs in (
			{"result_links": "https://example.test/x"},
			{"result_files": [mine.name, self.board_file(self.master(), "b.png", DRAWER).name]},
			{},
		):
			with self.subTest(kwargs), self.assertRaisesRegex(frappe.ValidationError, "(một file|ít nhất)"):
				self.as_user(DRAWER, design_task.submit, task, "in_progress", **kwargs)
		self.assertEqual(self.row(task).status, "in_progress")
		self.assertEqual(frappe.get_all("VET Artwork", filters={"parent": DESIGN}), [])

	def test_nobody_approves_or_returns_an_order_task(self):
		task = self.claimed()
		self.hand_in(task)
		for fn, args in (
			(design_task.approve, (task, 1)),
			(design_task.return_, (task, 1, "again")),
			(design_task.revise, (task, "again")),
			(design_task.void_sku, (task, "no")),
			(design_task.withdraw_approval, (task, 1, "wrong file")),
		):
			with (
				self.subTest(fn.__name__),
				self.assertRaises((frappe.ValidationError, frappe.PermissionError)),
			):
				self.as_user("Administrator", fn, *args)
		# the order refusal itself, not the older "design or video tasks only" guard behind it
		with self.assertRaisesRegex(frappe.ValidationError, re.escape(design_order.NOT_FOR_ORDER)):
			self.as_user("Administrator", design_task.withdraw_approval, task, 1, "wrong file")
		self.assertEqual(self.row(task).status, "done")
		sheet = self.as_user("Administrator", design_board.task, task)
		self.assertEqual(
			sheet["actions"]["withdraw_approval"], {"allowed": False, "reason": design_order.NOT_FOR_ORDER}
		)

	def test_the_designer_does_not_edit_the_file_of_an_order_task(self):
		task = self.claimed()
		self.hand_in(task)
		with self.assertRaisesRegex(frappe.ValidationError, re.escape(design_order.NOT_FOR_ORDER)):
			self.as_user(
				DRAWER, design_task.edit_submission, task, 1, 0, result_links="https://example.test/x"
			)
		sheet = self.as_user(DRAWER, design_board.task, task)
		self.assertEqual(
			sheet["actions"]["edit_submission"], {"allowed": False, "reason": design_order.NOT_FOR_ORDER}
		)

	def test_the_designer_does_not_recall_the_file_of_an_order_task(self):
		task = self.claimed()
		self.hand_in(task)
		with self.assertRaisesRegex(frappe.ValidationError, re.escape(design_order.NOT_FOR_ORDER)):
			self.as_user(DRAWER, design_task.recall_submission, task, 1, 0)
		sheet = self.as_user(DRAWER, design_board.task, task)
		self.assertEqual(
			sheet["actions"]["recall_submission"], {"allowed": False, "reason": design_order.NOT_FOR_ORDER}
		)


class TestFixing(OrderTaskCase):
	def done_task(self) -> str:
		task = self.claimed()
		frappe.db.set_value(TASK, task, "category", self.category)
		self.hand_in(task)
		return task

	def test_a_fix_returns_the_task_and_the_next_submit_replaces_the_file_without_paying_again(self):
		task = self.done_task()
		done = self.row(task)
		# Not before Fulfillment asks.
		with self.assertRaisesRegex(frappe.ValidationError, "(đổi trạng thái)"):
			self.hand_in(task, self.master(pixel=(9, 9, 9, 255)))
		out = self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Cạnh bị cắt")
		self.assertEqual(out, {"task": task, "status": "done"})
		row = self.row(task)
		self.assertEqual(
			(row.status, row.fix_requested, row.fix_note, row.order_key), ("done", 1, "Cạnh bị cắt", KEY)
		)
		self.assertEqual(self.events(task)[-1], "fix_requested")
		again = self.open()
		self.assertEqual((again["task"], again["created"]), (task, False))
		with self.assertRaisesRegex(frappe.ValidationError, "đang chờ"):
			self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Again")
		second = self.master(pixel=(1, 2, 3, 255))
		self.hand_in(task, second)
		row = self.row(task)
		self.assertEqual(
			(row.status, row.fix_requested, row.fix_note, row.order_key, row.rounds_count),
			("done", 0, None, None, 2),
		)
		self.assertEqual((row.points, row.done_day), (done.points, done.done_day))
		self.assertEqual(self.artwork(DESIGN).checksum, hashlib.sha256(second).hexdigest())

	def test_the_same_file_does_not_answer_a_fix(self):
		task = self.done_task()
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Cạnh bị cắt")
		before = self.row(task)
		with self.assertRaisesRegex(frappe.ValidationError, "giống hệt"):
			self.hand_in(task, self.master())
		self.assertEqual(self.row(task), before)
		self.assertEqual(frappe.db.count("VET Design Task Round", {"parent": task}), 1)

	def test_a_fix_resubmit_changes_nothing_of_a_task_whose_points_are_locked(self):
		task = self.done_task()
		frappe.db.set_value(TASK, task, "points_status", "locked")
		locked = self.row(task)
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Cạnh bị cắt")
		self.hand_in(task, self.master(pixel=(1, 2, 3, 255)))
		row = self.row(task)
		self.assertEqual(
			(row.points, row.points_status, row.done_day), (locked.points, "locked", locked.done_day)
		)
		self.assertEqual((row.status, row.fix_requested), ("done", 0))

	def test_fulfillment_takes_a_fix_back_and_the_task_stays_done_with_its_points(self):
		task = self.done_task()
		done = self.row(task)
		with self.assertRaises(frappe.ValidationError):
			self.as_user(APPROVER, design_task.cancel_fix, task, "done")  # nothing is asked yet
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Cạnh bị cắt")
		for user in (DRAWER, OUTSIDER):
			with self.subTest(user=user), self.assertRaises(frappe.PermissionError):
				self.as_user(user, design_task.cancel_fix, task, "done")
		self.assertEqual(self.as_user(APPROVER, design_task.cancel_fix, task, "done"), "done")
		row = self.row(task)
		self.assertEqual(
			(row.status, row.fix_requested, row.fix_note, row.order_key, row.points, row.done_day),
			("done", 0, None, None, done.points, done.done_day),
		)
		self.assertEqual(self.events(task)[-1], "fix_cancelled")
		# The key is free again: the next ask is a new task, and the designer has nothing to fix.
		self.assertTrue(self.open()["created"])
		with self.assertRaises(frappe.ValidationError):
			self.hand_in(task, self.master(pixel=(9, 9, 9, 255)))

	def test_no_fix_without_a_done_task_and_none_over_a_newer_open_one(self):
		with self.assertRaisesRegex(frappe.ValidationError, "Chưa có file"):
			self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Fix")
		task = self.done_task()
		newer = self.open()["task"]
		self.assertNotEqual(newer, task)
		with self.assertRaisesRegex(frappe.ValidationError, "task mới"):
			self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Fix")


class TestPendingFix(OrderTaskCase):
	"""An order task with a fix asked stays done, with its points, and is open work for its designer: it stands in
	"Cần sửa" on every board until the designer hands the file in again."""

	def done_task(self) -> str:
		task = self.claimed()
		frappe.db.set_value(TASK, task, "category", self.category)
		self.hand_in(task)
		return task

	def fix(self) -> None:
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Cạnh bị cắt")

	def held(self, user, filters=None) -> dict[str, tuple[int, list[str]]]:
		"""(count, names of the first cards) of each column the board answers."""
		columns = self.as_user(user, design_board.board, filters)["columns"]
		return {
			status: (col["count"], [card.name for card in col["cards"]]) for status, col in columns.items()
		}

	def test_a_fix_moves_the_task_from_done_to_need_fix_on_every_board_and_the_cut_of_done_leaves_it(self):
		task = self.done_task()
		for filters in ({"scope": "order"}, {}):
			with self.subTest(filters=filters, step="done"):
				held = self.held(testing.LEAD, filters)
				self.assertEqual((held["done"], held["returned"]), ((1, [task]), (0, [])))
		self.fix()
		for filters in ({"scope": "order"}, {}, {"assigned": "me", "open": 1}):
			with self.subTest(filters=filters, step="fix"):
				held = self.held(DRAWER if "open" in filters else testing.LEAD, filters)
				self.assertEqual((held["returned"], held["done"]), ((1, [task]), (0, [])))
		# The column pages as it counts.
		page = self.as_user(testing.LEAD, design_board.column, "returned", {"scope": "order"})
		self.assertEqual((page["count"], [card.name for card in page["cards"]]), (1, [task]))
		# Done a long time ago, it is still wanted until the designer answers; a done task of the same age leaves the board.
		frappe.db.set_value(TASK, task, "done_day", getdate() - timedelta(days=design_board.DONE_DAYS + 10))
		self.assertEqual(self.held(testing.LEAD, {"scope": "order"})["returned"], (1, [task]))
		on_board = self.as_user(testing.LEAD, design_board.filter_totals, {"scope": "order"}, 1)["erp"]
		self.assertEqual(on_board["tasks"], 1)
		self.as_user(APPROVER, design_task.cancel_fix, task, "done")
		held = self.held(testing.LEAD, {"scope": "order"})
		self.assertEqual((held["returned"], held["done"]), ((0, []), (0, [])))

	def test_a_pending_fix_is_in_the_queue_of_its_designer_and_in_the_list_of_open_tasks(self):
		task = self.done_task()
		queue = {"assigned": "me", "open": 1}

		def listed(user, filters, order_by="deadline") -> list[str]:
			return [
				row.name for row in self.as_user(user, design_board.rows, filters, 0, 100, order_by)["rows"]
			]

		self.assertEqual(listed(DRAWER, queue, "queue"), [])
		self.fix()
		for order_by in ("deadline", "queue"):
			self.assertEqual(listed(DRAWER, queue, order_by), [task])
		self.assertEqual(listed(testing.LEAD, {"open": 1, "scope": "order"}), [task])
		# The open queue of the order screen (given to me, or to nobody yet) holds it too, in the list and the columns.
		open_queue = {"assigned": "me_or_none", "open": 1, "scope": "order"}
		self.assertEqual(listed(DRAWER, open_queue, "queue"), [task])
		self.assertEqual(listed(DESIGNER_B, open_queue, "queue"), [])
		self.assertEqual(self.held(DRAWER, open_queue)["returned"], (1, [task]))
		self.assertEqual(self.held(DESIGNER_B, open_queue)["returned"], (0, []))
		moved = self.as_user(DRAWER, design_board.changed, [task], open_queue)["columns"]
		self.assertEqual((moved["returned"]["count"], moved["returned"]["names"]), (1, [task]))
		self.assertEqual((moved["done"]["count"], moved["done"]["names"]), (0, []))
		self.assertEqual(listed(DESIGNER_B, queue, "queue"), [])
		self.assertEqual(self.as_user(DRAWER, design_board.grid, queue, page_length=0)["total"], 1)
		# Taken back, it is done and out of the queue again.
		self.as_user(APPROVER, design_task.cancel_fix, task, "done")
		self.assertEqual(listed(DRAWER, queue, "queue"), [])

	def test_a_fix_gets_a_fresh_deadline_of_24_hours_and_the_points_stay(self):
		task = self.done_task()
		done = self.row(task)
		frappe.db.set_value(TASK, task, "deadline", now_datetime() - timedelta(days=3))
		before = now_datetime()
		self.fix()
		wait = frappe.db.get_value(TASK, task, "deadline") - before
		self.assertLess(abs(wait - timedelta(hours=24)), timedelta(minutes=2))
		row = self.row(task)
		self.assertEqual(
			(row.status, row.points, row.done_day, row.points_status),
			("done", done.points, done.done_day, done.points_status),
		)

	def test_a_pending_fix_is_late_and_urgent_as_any_open_task(self):
		task = self.done_task()
		self.fix()
		card = self.as_user(DRAWER, design_board.board, {"scope": "order"})["columns"]["returned"]["cards"][0]
		self.assertEqual((card.overdue, card.due_soon), (False, False))
		for deadline, overdue, soon in (
			(now_datetime() - timedelta(hours=1), True, False),
			(now_datetime() + timedelta(hours=5), False, True),
		):
			frappe.db.set_value(TASK, task, "deadline", deadline)
			columns = self.as_user(DRAWER, design_board.board, {"scope": "order"})["columns"]
			(card,) = columns["returned"]["cards"]
			with self.subTest(overdue=overdue):
				self.assertEqual((card.overdue, card.due_soon), (overdue, soon))
				self.assertEqual((columns["returned"]["late"], columns["done"]["late"]), (int(overdue), 0))
		frappe.db.set_value(TASK, task, "deadline", now_datetime() - timedelta(hours=1))
		late = self.as_user(DRAWER, design_board.rows, {"due": "overdue", "scope": "order"}, 0, 100)
		self.assertEqual([row.name for row in late["rows"]], [task])
		# A done task is never late, and a fix taken back is done again.
		self.as_user(APPROVER, design_task.cancel_fix, task, "done")
		self.assertEqual(
			self.as_user(DRAWER, design_board.rows, {"due": "overdue", "scope": "order"}, 0, 100)["rows"], []
		)

	def test_the_reminder_lists_a_pending_fix_of_its_designer_and_no_other_done_task(self):
		task = self.done_task()
		now = now_datetime()
		frappe.db.set_value(TASK, task, "deadline", now - timedelta(hours=2))
		self.assertNotIn(DRAWER, design_reminder.due_tasks(now))
		self.fix()
		frappe.db.set_value(TASK, task, "deadline", now - timedelta(hours=2))
		found = design_reminder.due_tasks(now)
		self.assertEqual([row.name for row in found[DRAWER][design_lark_card.OVERDUE]], [task])
		self.assertEqual(found[DRAWER][design_lark_card.TODAY], [])

	def test_the_status_filter_follows_the_column_a_task_stands_in(self):
		task = self.done_task()
		other = self.done_task()
		self.fix()  # the latest done task of the placement is asked
		pending = frappe.db.get_value(TASK, {"fix_requested": 1}, "name")
		(plain,) = {task, other} - {pending}
		scope = {"scope": "order"}

		def listed(**filters) -> set[str]:
			rows = self.as_user(testing.LEAD, design_board.rows, {**scope, **filters}, 0, 100)
			self.assertEqual(rows["total"], len(rows["rows"]))
			return {row.name for row in rows["rows"]}

		self.assertEqual(listed(status="returned"), {pending})
		self.assertEqual(listed(status="done"), {plain})
		self.assertEqual(self.held(testing.LEAD, scope)["returned"], (1, [pending]))
		# Done tasks of any age: the list has no cut of 30 days.
		frappe.db.set_value(TASK, plain, "done_day", getdate() - timedelta(days=design_board.DONE_DAYS + 5))
		self.assertEqual(listed(status="done"), {plain})
		for op, value, expected in (
			("is", "returned", {pending}),
			("is", "done", {plain}),
			("is_not", "returned", {plain}),
			("is_not", "done", {pending}),
		):
			cond = {"match": "all", "rows": [{"field": "status", "op": op, "value": value}]}
			with self.subTest(op=op, value=value):
				self.assertEqual(listed(cond=cond), expected)

	def test_the_stats_judge_the_first_hand_in_by_the_deadline_it_was_made_for(self):
		task = self.done_task()
		first = now_datetime() - timedelta(hours=3)
		frappe.db.set_value(TASK, task, "deadline", first)
		self.fix()
		self.assertLess(
			abs(frappe.db.get_value(TASK, task, "original_deadline") - first), timedelta(seconds=1)
		)

		def drawer_stats() -> dict:
			rows = self.as_user("Administrator", design_overview.designer_stats)["rows"]
			(row,) = [r for r in rows if r["designer"] == DRAWER]
			return {key: row[key] for key in ("done", "with_deadline", "on_time")}

		# Late, and the fresh deadline of the fix does not make it on time; neither does the answer to the fix.
		self.assertEqual(drawer_stats(), {"done": 1, "with_deadline": 1, "on_time": 0})
		self.hand_in(task, self.master(pixel=(1, 2, 3, 255)))
		self.fix()
		self.assertLess(
			abs(frappe.db.get_value(TASK, task, "original_deadline") - first), timedelta(seconds=1)
		)
		self.as_user(APPROVER, design_task.cancel_fix, task, "done")
		self.assertEqual(drawer_stats(), {"done": 1, "with_deadline": 1, "on_time": 0})
		# A task handed in before its deadline stays on time after a fix.
		other = self.done_task()
		frappe.db.set_value(TASK, other, "deadline", now_datetime() + timedelta(hours=5))
		self.fix()
		self.assertEqual(drawer_stats(), {"done": 2, "with_deadline": 2, "on_time": 1})
		sheet = self.as_user(DRAWER, design_board.task, other)
		self.assertNotIn("original_deadline", sheet["task"])

	def test_the_overview_the_digest_and_the_still_list_count_a_pending_fix_as_open(self):
		task = self.done_task()
		self.fix()
		frappe.db.set_value(TASK, task, "deadline", now_datetime() - timedelta(hours=1))
		cells = self.as_user(testing.LEAD, design_overview.overview)["cells"]
		mine = [c for c in cells if c["designer"] == DRAWER]
		self.assertEqual((sum(c["overdue"] for c in mine), sum(c["done"] for c in mine)), (1, 1))
		self.assertEqual(sum(c["returned"] for c in mine), 0)
		late = free_filter.joined(
			[
				["design_store", "=", self.board_store],
				*design_board.overdue_filters(now_datetime(), fixes=True),
			],
			"and",
		)
		self.assertEqual(frappe.get_all(TASK, filters=late, pluck="name"), [task])
		self.assertEqual(
			frappe.get_all(TASK, filters=late, fields=[{"COUNT": "*", "as": "total"}])[0].total, 1
		)
		found = design_lark._activity(self.board_store, now_datetime() + timedelta(days=1))
		self.assertEqual([row[0] for row in found], [task])
		self.as_user(APPROVER, design_task.cancel_fix, task, "done")
		self.assertEqual(design_lark._activity(self.board_store, now_datetime() + timedelta(days=1)), [])

	def test_a_pending_fix_of_someone_else_is_in_no_overdue_or_mine_count_of_another_designer(self):
		task = self.done_task()
		self.fix()
		frappe.db.set_value(TASK, task, "deadline", now_datetime() - timedelta(hours=1))
		for filters in (
			{"mine": 1, "due": "overdue"},
			{"mine": 1, "open": 1},
			{"mine": 1, "status": "returned"},
		):
			with self.subTest(filters=filters):
				columns = self.as_user(DESIGNER_B, design_board.board, filters)["columns"]
				self.assertEqual(
					{s: (c["count"], c["late"]) for s, c in columns.items() if c["count"] or c["late"]}, {}
				)
				mine = self.as_user(DRAWER, design_board.board, filters)["columns"]["returned"]
				self.assertEqual((mine["count"], [card.name for card in mine["cards"]]), (1, [task]))

	def test_the_board_hears_of_the_move_and_reads_the_task_in_its_new_column(self):
		task = self.done_task()
		filters = {"scope": "order"}
		before = self.as_user(DRAWER, design_board.changed, [task], filters)
		self.assertEqual(
			(before["columns"]["done"]["names"], before["columns"]["returned"]["names"]), ([task], [])
		)
		with patch("frappe.publish_realtime") as publish:
			self.fix()
		heard = [call for call in publish.call_args_list if call.args[0] == design_task_notice.REALTIME]
		self.assertTrue(heard)
		self.assertEqual({call.args[1]["task"] for call in heard}, {task})
		after = self.as_user(DRAWER, design_board.changed, [task], filters)
		self.assertEqual(
			(after["columns"]["returned"]["names"], after["columns"]["done"]["names"]), ([task], [])
		)
		self.assertEqual((after["columns"]["returned"]["count"], after["columns"]["done"]["count"]), (1, 0))
		self.assertEqual(after["cards"][task].fix_requested, 1)
		# The designer hands the file in again: the task goes back to done, in the same read.
		self.hand_in(task, self.master(pixel=(1, 2, 3, 255)))
		again = self.as_user(DRAWER, design_board.changed, [task], filters)
		self.assertEqual(
			(again["columns"]["done"]["names"], again["columns"]["returned"]["names"]), ([task], [])
		)


class TestReassigningAFix(OrderTaskCase):
	"""The Creative Lead gives a pending fix of an order task to another designer: the new one answers it, the deadline
	and the points stay, and the points stay with the designer who first handed the task in."""

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		testing.make_user(CREATIVE, (CREATIVE_LEAD,))
		testing.make_user(SELLER, ("VET Seller",))
		testing.make_user(SELLER_DESIGNER, ("VET Seller", "VET Designer"))

	def done_task(self, user=DRAWER) -> str:
		task = self.claimed(user)
		frappe.db.set_value(TASK, task, "category", self.category)
		self.hand_in(task, user=user)
		return task

	def fix(self) -> None:
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Cạnh bị cắt")

	def give(self, task: str, designer=DESIGNER_B, seen="done", user=CREATIVE):
		return self.as_user(user, design_task.assign, task, designer, seen)

	def points_of(self, designer: str, task: str) -> float:
		"""The points the month gives `designer` for what is done today, read the three ways a person reads them."""
		month = design_points.month_of(frappe.db.get_value(TASK, task, "done_day"))
		by_day = float(sum(points for _who, _day, points in design_points.points_by_day(month, designer)))
		screen = self.as_user("Administrator", points_screen.designer_month, month, designer)
		self.assertEqual(sum(day["points"] for day in screen["days"]), by_day)
		self.assertEqual([row["name"] for row in screen["tasks"]], [task] if by_day else [])
		return by_day

	def test_the_new_designer_answers_the_fix_and_the_points_stay_with_the_first_designer(self):
		task = self.done_task()
		before = self.row(task)
		self.fix()
		pending = frappe.db.get_value(TASK, task, ["deadline", "original_deadline"], as_dict=True)
		self.assertEqual(self.points_of(DRAWER, task), before.points)
		self.assertEqual(self.points_of(DESIGNER_B, task), 0)

		self.assertEqual(self.give(task), "done")
		row = self.row(task)
		self.assertEqual(
			(row.status, row.fix_requested, row.designer, row.order_key, row.points, row.done_day),
			("done", 1, DESIGNER_B, KEY, before.points, before.done_day),
		)
		self.assertEqual(
			frappe.db.get_value(
				TASK, task, ["first_designer", "deadline", "original_deadline"], as_dict=True
			),
			{
				"first_designer": DRAWER,
				"deadline": pending.deadline,
				"original_deadline": pending.original_deadline,
			},
		)
		last = frappe.get_all(
			"VET Design Task Event",
			filters={"parent": task},
			fields=["event", "note"],
			order_by="idx desc",
			limit=1,
		)[0]
		self.assertEqual((last.event, last.note), ("assigned", f"designer: {DRAWER} → {DESIGNER_B}"))
		self.assertEqual(self.points_of(DRAWER, task), before.points)
		self.assertEqual(self.points_of(DESIGNER_B, task), 0)

		# The new designer hands the fix in; the old one no longer may.
		actions = lambda user: self.as_user(user, design_board.task, task)["actions"]  # noqa: E731
		self.assertTrue(actions(DESIGNER_B)["submit"]["allowed"])
		self.assertFalse(actions(DRAWER)["submit"]["allowed"])
		with self.assertRaises(frappe.PermissionError):
			self.hand_in(task, self.master(pixel=(9, 9, 9, 255)), user=DRAWER)
		self.hand_in(task, self.master(pixel=(1, 2, 3, 255)), user=DESIGNER_B)
		row = self.row(task)
		self.assertEqual(
			(row.status, row.fix_requested, row.designer, row.points, row.done_day, row.rounds_count),
			("done", 0, DESIGNER_B, before.points, before.done_day, 2),
		)
		self.assertEqual(self.field_of(task, "first_designer"), DRAWER)
		self.assertEqual(self.points_of(DRAWER, task), before.points)
		self.assertEqual(self.points_of(DESIGNER_B, task), 0)

	def test_the_stats_keep_the_task_and_its_on_time_with_the_first_designer(self):
		task = self.done_task()
		frappe.db.set_value(TASK, task, "deadline", now_datetime() - timedelta(hours=3))
		self.fix()
		self.give(task)
		self.hand_in(task, self.master(pixel=(1, 2, 3, 255)), user=DESIGNER_B)
		rows = {
			r["designer"]: r for r in self.as_user("Administrator", design_overview.designer_stats)["rows"]
		}
		self.assertEqual(
			{key: rows[DRAWER][key] for key in ("done", "with_deadline", "on_time")},
			{"done": 1, "with_deadline": 1, "on_time": 0},
		)
		self.assertNotIn(DESIGNER_B, rows)

	def test_a_reassignment_before_the_first_hand_in_pays_the_final_designer(self):
		task = self.claimed()
		frappe.db.set_value(TASK, task, "category", self.category)
		self.give(task, seen="in_progress")
		self.hand_in(task, user=DESIGNER_B)
		row = self.row(task)
		self.assertEqual((row.status, row.designer, row.points), ("done", DESIGNER_B, 2))
		self.assertEqual(self.field_of(task, "first_designer"), DESIGNER_B)
		self.assertEqual(self.points_of(DESIGNER_B, task), 2)
		self.assertEqual(self.points_of(DRAWER, task), 0)

	def test_only_a_pending_fix_of_an_order_task_is_given_on(self):
		task = self.done_task()
		with self.assertRaisesRegex(frappe.ValidationError, "chờ sửa file"):
			self.give(task)
		self.assertEqual(self.row(task).designer, DRAWER)
		assign = self.as_user(CREATIVE, design_board.task, task)["actions"]["assign"]
		self.assertEqual(assign["allowed"], False)
		self.fix()
		self.assertTrue(self.as_user(CREATIVE, design_board.task, task)["actions"]["assign"]["allowed"])
		# A done task of another kind with a fix asked is no order task's fix.
		frappe.db.set_value(TASK, task, "work_type", "design")
		with self.assertRaisesRegex(frappe.ValidationError, "chờ sửa file"):
			self.give(task)
		self.assertEqual(self.row(task).designer, DRAWER)

	def test_a_fix_taken_back_meanwhile_is_not_given_on(self):
		task = self.done_task()
		self.fix()
		self.as_user(APPROVER, design_task.cancel_fix, task, "done")
		with self.assertRaisesRegex(frappe.ValidationError, "chờ sửa file"):
			self.give(task)

	def test_only_the_creative_lead_gives_a_fix_on_to_a_designer_who_takes_the_store(self):
		task = self.done_task()
		self.fix()
		for user in (DRAWER, DESIGNER_B, OUTSIDER, SELLER, SELLER_DESIGNER):
			with self.subTest(user=user), self.assertRaises(frappe.PermissionError):
				self.give(task, user=user)
		# A Designer role does not make a Seller a lead: the sheet, when it opens for them at all, offers no assign.
		try:
			sheet = self.as_user(SELLER_DESIGNER, design_board.task, task)
		except frappe.PermissionError:
			sheet = None
		self.assertFalse(sheet and sheet["actions"]["assign"]["allowed"])
		with self.assertRaisesRegex(frappe.ValidationError, "không nhận"):
			self.give(task, OUTSIDER)
		self.assertEqual(self.row(task).designer, DRAWER)

	def test_the_new_designer_is_told_as_for_any_assignment(self):
		task = self.done_task()
		self.fix()
		self.give(task)
		bells = frappe.get_all(
			"Notification Log",
			filters={"for_user": DESIGNER_B, "document_type": TASK, "document_name": task},
			pluck="subject",
		)
		self.assertEqual(len(bells), 1)
		self.assertTrue(bells[0].startswith("Được giao việc"))

	def test_the_month_and_the_bonus_read_the_first_designer_unfiltered(self):
		task = self.done_task()
		self.fix()
		self.give(task)
		self.hand_in(task, self.master(pixel=(1, 2, 3, 255)), user=DESIGNER_B)
		month = design_points.month_of(self.field_of(task, "done_day"))
		rows = {row["designer"]: row for row in design_points.compute_month(month)["rows"]}
		self.assertEqual(rows[DRAWER]["points"], Decimal(2))
		self.assertEqual(rows.get(DESIGNER_B, {"points": 0})["points"], 0)

	def test_a_category_changed_after_the_reassignment_rescores_the_first_designers_points_and_tells_them(
		self,
	):
		frappe.db.set_single_value(SETTINGS, "last_lark_month", "2026-01")
		task = self.done_task()
		self.fix()
		self.give(task)
		better = frappe.get_doc(
			{"doctype": CATEGORY, "category_name": "Order mug premium", "product": "MUG", "points": 5}
		).insert(ignore_permissions=True)
		frappe.db.set_value(CATEGORY, better.name, {"design_kind": design_order.ORDER_KIND, "active": 1})
		self.as_user(CREATIVE, design_points.change_category, task, better.name, "Wrong type")
		self.assertEqual(self.row(task).points, 5)
		self.assertEqual(self.points_of(DRAWER, task), 5)
		self.assertEqual(self.points_of(DESIGNER_B, task), 0)
		heard = lambda user: [  # noqa: E731
			subject for subject in self.bells(user, task) if subject.startswith("Đổi loại thiết kế")
		]
		self.assertEqual((len(heard(DRAWER)), heard(DESIGNER_B)), (1, []))

	def test_the_old_designer_is_told_the_fix_was_taken_away_and_the_new_one_gets_the_fix_card(self):
		task = self.done_task()
		self.fix()
		with patch.object(design_lark, "queue_designer") as queue:
			self.give(task)
		queue.assert_called_once_with(task, design_lark_card.FIX, 1)
		told = [s for s in self.bells(DRAWER, task) if s.startswith("Việc sửa đã giao cho người khác")]
		self.assertEqual(len(told), 1)
		# A second ask goes to the designer who holds the fix now.
		self.hand_in(task, self.master(pixel=(1, 2, 3, 255)), user=DESIGNER_B)
		self.fix()
		self.assertEqual(self.row(task).designer, DESIGNER_B)
		self.assertEqual(self.field_of(task, "first_designer"), DRAWER)
		self.assertEqual(frappe.db.count("VET Design Task Round", {"parent": task}), 2)

	def bells(self, user: str, task: str) -> list[str]:
		return frappe.get_all(
			"Notification Log",
			filters={"for_user": user, "document_type": TASK, "document_name": task},
			pluck="subject",
		)

	def field_of(self, task: str, field: str):
		return frappe.db.get_value(TASK, task, field)


class TestWatching(OrderTaskCase):
	def test_the_tasks_are_read_without_a_write_and_without_free_text(self):
		done = self.claimed()
		self.hand_in(done)
		open_ = self.open()["task"]
		before = frappe.db.sql("select name, modified, events_count from `tabVET Design Task` order by name")
		rows = design_order.of_designs([(DESIGN, "front"), (DESIGN, "back")])
		self.assertEqual(
			frappe.db.sql("select name, modified, events_count from `tabVET Design Task` order by name"),
			before,
		)
		self.assertEqual({row["task"] for row in rows}, {done, open_})
		self.assertEqual(design_order.of_designs([(DESIGN, "front"), (DESIGN, "back")], lock=False), rows)
		by_task = {row["task"]: row for row in rows}
		self.assertEqual(
			(by_task[done]["status"], by_task[done]["designer"], by_task[done]["rounds"]), ("done", DRAWER, 1)
		)
		self.assertEqual((by_task[open_]["status"], by_task[open_]["line"]), ("todo", self.line))
		allowed = {
			"task",
			"design",
			"placement",
			"line",
			"status",
			"fix_requested",
			"designer",
			"rounds",
			"route",
			# The link on the NAS a designer handed in, never words a person typed.
			"result_link",
		}
		self.assertTrue(all(set(row) == allowed for row in rows))
		self.assertEqual(design_order.of_designs([]), [])

	def test_a_done_task_waiting_for_a_fix_is_open_and_a_voided_one_is_not_listed(self):
		task = self.claimed()
		self.hand_in(task)
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Fix")
		(row,) = design_order.of_designs([(DESIGN, "front")])
		self.assertEqual((row["task"], row["status"], row["fix_requested"]), (task, "done", True))
		frappe.db.set_value(TASK, task, "status", "void")
		self.assertEqual(design_order.of_designs([(DESIGN, "front")]), [])

	def test_the_sheet_shows_the_line_to_the_designer_and_to_fulfillment_and_to_no_one_else(self):
		task = self.claimed()
		for user in (DRAWER, APPROVER):
			sheet = self.as_user(user, design_board.task, task)
			self.assertIn("print_specs", sheet["order"], user)
			self.assertIn("brief", sheet["order"])
			self.assertEqual(
				sheet["order"]["order"], frappe.db.get_value("VET Order Line", self.line, "order")
			)
			self.assertIsInstance(sheet["order"]["order_open"], bool)
			self.assertEqual(sheet["task"]["work_type"], "order")
			self.assertNotIn("order_key", sheet["task"])
		with self.assertRaises(frappe.PermissionError):
			self.as_user(OUTSIDER, design_board.task, task)
		self.assertNotIn("brief", frappe.get_doc(TASK, task).as_dict())

	def test_a_person_who_reads_the_task_only_as_fulfillment_is_told_no_points_comments_or_names(self):
		task = self.claimed()
		self.hand_in(task, user=DRAWER, note="Một ghi chú")
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Cạnh bị cắt")
		sheet = self.as_user(APPROVER, design_board.task, task)
		self.assertEqual((sheet["task"]["points"], sheet["task"]["points_status"]), (None, None))
		self.assertNotIn("sales", sheet["task"])
		self.assertEqual((sheet["comments"], sheet["related"]["siblings"]), ([], []))
		self.assertEqual(sheet["task"]["fix_note"], "Cạnh bị cắt")
		self.assertEqual([r["designer"] for r in sheet["rounds"]], [DRAWER])
		self.assertTrue(all(not r["pins"] and r["decision"] is None for r in sheet["rounds"]))
		self.assertTrue(all(e["note"] is None for e in sheet["events"]))
		self.assertTrue(all(e["by_user"] in (None, DRAWER) for e in sheet["events"]))
		self.assertTrue(sheet["actions"]["cancel_fix"]["allowed"])

	def test_a_fulfillment_person_who_also_has_the_board_role_reads_and_voids_the_task(self):
		task = self.open()["task"]
		sheet = self.as_user(STAFF_COORDINATOR, design_board.task, task)
		self.assertEqual(sheet["task"]["work_type"], "order")
		self.assertEqual(
			self.as_user(STAFF_COORDINATOR, design_task.void, task, "todo", "not needed"), "void"
		)
		self.assertIsNone(self.row(task).order_key)

	def test_fulfillment_voids_an_order_task_of_a_line_it_reads_and_nobody_else_does(self):
		task = self.open()["task"]
		with self.assertRaises(frappe.PermissionError):
			self.as_user(OUTSIDER, design_task.void, task, "todo", "not needed")
		self.assertEqual(self.as_user(APPROVER, design_task.void, task, "todo", "not needed"), "void")
		self.assertIsNone(self.row(task).order_key)
		self.assertEqual(self.events(task)[-1], "voided")

	def test_the_requester_withdrawing_a_task_frees_its_key(self):
		task = self.open(user=testing.LEAD)["task"]
		self.assertEqual(
			self.as_user(testing.LEAD, design_withdraw.withdraw, task, "todo", "taken back"), "void"
		)
		self.assertIsNone(self.row(task).order_key)
		self.assertTrue(self.open()["created"])

	def test_an_order_task_is_voided_only_before_it_is_done_and_frees_its_key(self):
		task = self.open()["task"]
		self.assertEqual(self.as_user("Administrator", design_task.void, task, "todo", "not needed"), "void")
		self.assertIsNone(self.row(task).order_key)
		again = self.open()
		self.assertTrue(again["created"])
		self.as_user(DRAWER, design_task.claim, again["task"], "todo", self.category)
		self.hand_in(again["task"])
		with self.assertRaises(frappe.ValidationError):
			self.as_user("Administrator", design_task.void, again["task"], "done", "late")


class TestOrderTaskUx(OrderTaskCase):
	"""The category picked at the claim, the hand-in as a preview and a NAS link, the urgent mark and the brief's shape."""

	LINK = "https://nas.example.test/prints/front.png"

	def setUp(self):
		super().setUp()
		self.harder = frappe.db.get_value(CATEGORY, {"category_name": "Order mug hard"}) or (
			frappe.get_doc(
				{
					"doctype": CATEGORY,
					"category_name": "Order mug hard",
					"product": "MUG",
					"points": 5,
					"design_kind": design_order.ORDER_KIND,
					"active": 1,
				}
			)
			.insert(ignore_permissions=True)
			.name
		)
		self.other_kind = frappe.db.get_value(CATEGORY, {"category_name": "Mug design"}) or (
			frappe.get_doc(
				{"doctype": CATEGORY, "category_name": "Mug design", "product": "MUG", "points": 3}
			)
			.insert(ignore_permissions=True)
			.name
		)

	def by_link(self, task: str, links: str | None = None, name: str = "preview.png", **kwargs):
		preview = self.board_file(self.master(), name, DRAWER)
		seen = frappe.db.get_value(TASK, task, "status")
		return self.as_user(
			DRAWER,
			design_task.submit,
			task,
			seen,
			result_links=links or self.LINK,
			result_files=[preview.name],
			**kwargs,
		)

	def test_the_designer_picks_an_order_category_as_they_claim(self):
		task = self.open()["task"]
		with self.assertRaisesRegex(frappe.ValidationError, "Chọn loại thiết kế trước khi nhận"):
			self.as_user(DRAWER, design_task.claim, task, "todo")
		with self.assertRaisesRegex(frappe.ValidationError, "không dùng cho task trả đơn"):
			self.as_user(DRAWER, design_task.claim, task, "todo", self.other_kind)
		self.assertEqual(self.row(task).status, "todo")
		self.assertEqual(self.as_user(DRAWER, design_task.claim, task, "todo", self.harder), "in_progress")
		self.assertEqual(frappe.db.get_value(TASK, task, "category"), self.harder)
		note = frappe.get_all(
			"VET Design Task Event", filters={"parent": task, "event": "claimed"}, pluck="note"
		)[0]
		# The history names the category, never its id.
		self.assertIn("category:  → Order mug hard", note)
		offered = {
			c["name"]: c["points"] for c in self.as_user(DRAWER, design_board.options)["order_categories"]
		}
		self.assertEqual((offered.get(self.category), offered.get(self.harder)), (2, 5))
		self.assertNotIn(self.other_kind, offered)

	def test_the_category_may_change_at_the_first_submit_which_scores_the_task(self):
		task = self.claimed()
		self.hand_in(task, category=self.harder)
		self.assertEqual(
			(self.row(task).points, frappe.db.get_value(TASK, task, "category")), (5, self.harder)
		)

	def test_a_preview_and_a_nas_link_make_the_task_done_without_touching_the_order(self):
		task = self.claimed()
		with patch.object(
			design_order.erp_design, "take_in_board_file", side_effect=AssertionError("no take-in")
		):
			self.assertEqual(self.by_link(task), {"status": "done", "state": "link"})
		row = self.row(task)
		self.assertEqual((row.status, row.points, row.order_key), ("done", 2, None))
		(rnd,) = frappe.get_all(
			"VET Design Task Round", filters={"parent": task}, fields=["result_links", "result_files"]
		)
		self.assertEqual(rnd.result_links, self.LINK)
		self.assertEqual(len(rnd.result_files.splitlines()), 1)
		self.assertEqual(self.events(task)[-1], "file_linked")
		self.assertEqual(frappe.get_all("VET Artwork", filters={"parent": DESIGN}), [])
		# The same placement asked again gets the task with the link, not a second one.
		again = self.open()
		self.assertEqual((again["task"], again["created"]), (task, False))
		(found,) = design_order.of_designs([(DESIGN, "front")])
		self.assertEqual((found["task"], found["result_link"]), (task, self.LINK))

	def test_a_link_hand_in_needs_one_web_link_and_one_preview_image(self):
		task = self.claimed()
		for links, name, words in (
			("javascript:alert(1)", "preview.png", "một file"),
			("https:///prints/front.png", "preview.png", "một file"),
			(f"{self.LINK}\nhttps://nas.example.test/b.png", "preview.png", "một file"),
			(self.LINK, "print.pdf", "Ảnh xem trước"),
		):
			with self.subTest(links=links, name=name), self.assertRaisesRegex(frappe.ValidationError, words):
				self.by_link(task, links, name)
		self.assertEqual(self.row(task).status, "in_progress")

	def test_an_order_task_due_within_six_hours_is_urgent(self):
		task = self.open()["task"]
		for hours, urgent in ((5.98, True), (6.02, False), (-1, False)):
			frappe.db.set_value(TASK, task, "deadline", now_datetime() + timedelta(hours=hours))
			with self.subTest(hours=hours):
				(row,) = [r for r in design_board.rows({}, 0, 500)["rows"] if r.name == task]
				self.assertEqual(row.due_soon, urgent)

	def test_the_task_keeps_the_shape_of_the_brief_and_no_value(self):
		real = design_order.erp_design.order_line_sheet

		def with_brief(line, placement):
			return {
				**real(line, placement),
				"brief": [{"name": "Name", "value": "Anna Secret", "hidden": False}],
			}

		with patch.object(design_order.erp_design, "order_line_sheet", side_effect=with_brief):
			task = self.open()["task"]
		stored = frappe.db.get_value(TASK, task, "brief_shape")
		self.assertNotIn("Anna", stored)
		self.assertNotIn("Name", stored)  # a channel may put the customer's words in a field's name
		self.assertEqual(
			design_board.task(task)["task"]["brief_shape"], {"fields": 1, "photos": 0, "personalized": True}
		)

	def test_a_windows_path_or_smb_link_is_taken_as_written_and_a_fix_of_a_link_takes_a_link(self):
		task = self.claimed()
		unc, smb = "\\\\nas\\prints\\front.png", "smb://nas/prints/front-2.png"
		self.assertEqual(self.by_link(task, unc)["state"], "link")
		self.assertEqual(design_order.of_designs([(DESIGN, "front")])[0]["result_link"], unc)
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Cạnh bị cắt")
		self.assertEqual(self.by_link(task, smb, "preview-2.png")["state"], "link")
		self.assertEqual(design_order.of_designs([(DESIGN, "front")])[0]["result_link"], smb)

	def test_a_pause_reaches_fulfillment_at_the_item_without_its_reason(self):
		task = self.claimed()
		self.as_user(DRAWER, design_task.pause, task, "in_progress", "Khách đổi tên")
		told = frappe.get_all(
			"Notification Log",
			filters={"for_user": APPROVER, "document_type": "VET Order Line", "document_name": self.line},
			fields=["subject", "email_content"],
		)
		paused = [row for row in told if "tạm ngưng" in row.subject]
		self.assertEqual(len(paused), 1)
		self.assertNotIn("Khách đổi tên", str(told))

	def test_an_order_asked_to_be_fixed_is_not_paused_and_a_second_fix_is_not_given_on_unseen(self):
		testing.make_user(CREATIVE, (CREATIVE_LEAD,))
		task = self.claimed()
		self.hand_in(task)
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Cạnh bị cắt")
		with self.assertRaises(frappe.ValidationError):
			self.as_user(DRAWER, design_task.pause, task, "done", "x")
		seen = self.row(task).rounds_count
		self.hand_in(task, self.master(pixel=(1, 2, 3, 255)))
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Vẫn bị cắt")
		assign = (CREATIVE, design_task.assign, task, DESIGNER_B, "done")
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.as_user(*assign, seen_round=seen)
		self.assertEqual(self.row(task).designer, DRAWER)

		def written() -> tuple:
			row = self.row(task)
			told = frappe.db.count("Notification Log", {"document_name": task})
			return (
				row.designer,
				row.priority,
				row.events_count,
				frappe.db.count(COMMENT, {"task": task}),
				told,
			)

		# A done task keeps its priority, on this way as on that of its own; and then nothing else goes with it either.
		before = written()
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.as_user(CREATIVE, design_task.set_priority, task, 2)
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.as_user(*assign, seen_round=seen + 1, priority=2, note="Gấp")
		self.assertEqual(written(), before)
		self.as_user(*assign, seen_round=seen + 1, priority=0)
		self.assertEqual(self.row(task).designer, DESIGNER_B)

	def test_the_requester_hears_that_the_link_is_ready(self):
		self.by_link(self.claimed())
		told = frappe.get_all(
			"Notification Log",
			filters={"for_user": APPROVER, "document_type": "VET Order Line", "document_name": self.line},
			pluck="subject",
		)
		self.assertEqual([s for s in told if s.startswith("Đã có link")], [f"Đã có link file in: {DESIGN}"])

	def test_a_fix_of_a_file_in_the_order_needs_a_print_file_and_one_of_a_link_takes_a_link(self):
		task = self.claimed()
		self.hand_in(task)
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Cạnh bị cắt")
		with self.assertRaisesRegex(frappe.ValidationError, "đã có file trong đơn"):
			self.by_link(task)
		self.assertEqual(self.row(task).fix_requested, 1)

	def test_an_order_task_is_claimed_and_paid_nothing_while_no_order_category_exists(self):
		frappe.db.set_value(CATEGORY, {"active": 1}, "active", 0)
		task = self.open()["task"]
		self.assertEqual(self.as_user(DRAWER, design_task.claim, task, "todo"), "in_progress")
		self.assertEqual(self.by_link(task), {"status": "done", "state": "link"})
		self.assertEqual((self.row(task).points, frappe.db.get_value(TASK, task, "category")), (0, None))

	def test_the_order_kind_is_found_however_it_was_typed(self):
		frappe.db.set_value(CATEGORY, self.harder, "design_kind", " Trả đơn ")
		task = self.open()["task"]
		self.assertEqual(self.as_user(DRAWER, design_task.claim, task, "todo", self.harder), "in_progress")


class TestMockup(OrderTaskCase):
	"""One picture of the work on the product beside the print file: it stays on the round and never enters the order."""

	def mockup(self, user=DRAWER, data: bytes | None = None, name: str = "mockup.png", **values):
		return self.as_user(user, private_upload, data or picture(), name, **values)

	def assert_nothing_written(self, task: str, *files) -> None:
		self.assertEqual((self.row(task).status, self.events(task)), ("in_progress", ["created", "claimed"]))
		self.assertEqual(frappe.db.count("VET Design Task Round", {"parent": task}), 0)
		for file in files:
			self.assertFalse(frappe.db.get_value("File", file.name, "attached_to_name"))

	def test_the_print_file_goes_into_the_order_and_the_mockup_stays_on_the_round(self):
		task, mockup = self.claimed(), self.mockup()
		with patch.object(
			design_order.erp_design,
			"take_in_board_file",
			wraps=design_order.erp_design.take_in_board_file,
		) as taken:
			self.assertEqual(self.hand_in(task, mockups=[mockup.name])["state"], "taken_in")
		self.assertEqual(taken.call_count, 1)
		self.assertNotIn(mockup.name, taken.call_args.args)
		round_ = frappe.get_doc(TASK, task).rounds[0]
		self.assertEqual(round_.mockup_files, mockup.file_url)
		self.assertNotIn(mockup.file_url, round_.result_files)
		self.assertEqual(
			frappe.db.get_value("File", mockup.name, ["attached_to_name", "attached_to_field"]),
			(task, design_task.MOCKUP),
		)
		self.assertEqual(frappe.db.count("VET Artwork", {"parent": DESIGN}), 1)

	def test_what_is_no_mockup_of_an_order_task_is_refused_and_nothing_is_written(self):
		task = self.claimed()
		free = [self.mockup(), self.mockup()]
		public = self.mockup(is_private=0)
		taken = self.mockup(attached_to_doctype="User", attached_to_name=DRAWER)
		for reason, names in {
			"two": [file.name for file in free],
			"PDF": [self.mockup(data=file_bytes("mockup.pdf"), name="mockup.pdf").name],
			"of another person": [self.mockup(user=DESIGNER_B).name],
			"public": [public.name],
			"attached": [taken.name],
		}.items():
			with self.subTest(reason), self.assertRaises(frappe.ValidationError):
				self.hand_in(task, mockups=names)
			self.assert_nothing_written(task, *free)
		both = self.board_file(self.master(), "front.png", DRAWER)
		with self.assertRaisesRegex(frappe.ValidationError, "không vừa là"):
			self.as_user(
				DRAWER,
				design_task.submit,
				task,
				"in_progress",
				result_files=[both.name],
				mockups=[both.name],
			)
		with self.assertRaisesRegex(frappe.ValidationError, "ít nhất|đúng một file"):
			self.as_user(DRAWER, design_task.submit, task, "in_progress", mockups=[free[0].name])
		self.assert_nothing_written(task, both, *free)

	def test_a_mockup_is_judged_by_its_bytes(self):
		task = self.claimed()
		for reason, (data, name) in not_mockups().items():
			file = self.mockup(data=data, name=name)
			with self.subTest(reason), self.assertRaisesRegex(frappe.ValidationError, "Mockup phải là"):
				self.hand_in(task, mockups=[file.name])
			self.assert_nothing_written(task, file)
		file = self.mockup()
		with (
			patch.object(task_cover, "MAX_PIXELS", 8 * 8 - 1),
			self.assertRaisesRegex(frappe.ValidationError, "quá lớn"),
		):
			self.hand_in(task, mockups=[file.name])
		self.assert_nothing_written(task, file)

	def test_a_print_file_vet_erp_refuses_leaves_both_uploads_free(self):
		task, mockup = self.claimed(), self.mockup()
		wrong = self.board_file(GIF, "front.png", DRAWER)
		with self.assertRaisesRegex(frappe.ValidationError, "not the PNG or JPG"):
			self.as_user(
				DRAWER,
				design_task.submit,
				task,
				"in_progress",
				result_files=[wrong.name],
				mockups=[mockup.name],
			)
		self.assert_nothing_written(task, wrong, mockup)
		self.assertEqual(self.hand_in(task, mockups=[mockup.name])["state"], "taken_in")

	def test_of_two_requests_with_one_upload_the_second_is_refused(self):
		task, mockup = self.claimed(), self.mockup()
		# Both read the upload while it was free.
		first, second = (
			self.as_user(DRAWER, design_task._mockups, [mockup.name], 1),
			self.as_user(DRAWER, design_task._mockups, [mockup.name], 1),
		)
		self.as_user(DRAWER, design_task._attach, task, first, design_task.MOCKUP)
		with self.assertRaisesRegex(frappe.ValidationError, "Tải ảnh lên trước"):
			self.as_user(DRAWER, design_task._attach, task, second, design_task.MOCKUP)

	def test_an_upload_changed_since_it_was_checked_is_refused_and_nothing_is_written(self):
		"""Another request makes the File public, or gives it another URL, between the check and the attaching."""
		task = self.claimed()
		real = design_task._attach
		for role in ("print file", "mockup"):
			for change in ({"is_private": 0}, {"file_url": "/private/files/other.png"}):
				file, mockup = self.board_file(self.master(), "front.png", DRAWER), self.mockup()
				moved = file if role == "print file" else mockup

				def attach(*args, moved=moved, change=change):
					frappe.db.set_value("File", moved.name, change)
					real(*args)

				with (
					self.subTest(role=role, change=change),
					patch.object(design_task, "_attach", side_effect=attach),
					self.assertRaisesRegex(frappe.ValidationError, "Tải ảnh lên trước"),
				):
					self.as_user(
						DRAWER,
						design_task.submit,
						task,
						"in_progress",
						result_files=[file.name],
						mockups=[mockup.name],
					)
				self.assert_nothing_written(task, file, mockup)
				self.assertFalse(frappe.db.exists("VET Artwork", {"parent": DESIGN}))

	def test_two_uploads_of_one_picture_are_not_print_file_and_mockup(self):
		task, data = self.claimed(), self.master()
		file, mockup = self.board_file(data, "front.png", DRAWER), self.mockup(data=data, name="front.png")
		self.assertNotEqual(file.name, mockup.name)
		self.assertEqual(file.file_url, mockup.file_url)
		with self.assertRaisesRegex(frappe.ValidationError, "không vừa là"):
			self.as_user(
				DRAWER,
				design_task.submit,
				task,
				"in_progress",
				result_files=[file.name],
				mockups=[mockup.name],
			)
		self.assert_nothing_written(task, file, mockup)

	def test_vet_erp_is_told_where_the_mockup_of_the_newest_round_is_read(self):
		task = self.claimed()

		def told() -> tuple[dict, int]:
			with patch.object(frappe.db, "sql", wraps=frappe.db.sql) as asked:
				(row,) = design_order.of_designs([(DESIGN, "front")])
			return row, asked.call_count

		before, reads = told()
		self.assertNotIn("mockup", before)
		self.hand_in(task, mockups=[self.mockup().name])
		row, asked = told()
		self.assertEqual(
			row["mockup"], f"/api/method/vet_design_board.screens.design_board.mockup?task={task}"
		)
		self.assertEqual(asked, reads)
		self.assertNotIn("mockup", design_order.of_lines([self.line])[0])
		self.as_user(APPROVER, design_order.request_fix, DESIGN, "front", "Fix")
		self.hand_in(task, data=self.master(pixel=(10, 20, 30, 255)))
		self.assertNotIn("mockup", told()[0])
