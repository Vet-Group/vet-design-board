"""The category of a task changes in every status but `void`, by the Creative Lead: before the approval only the
category is written, a done task is scored again; an order task takes only a category of the order kind and its
designer's submit keeps the one changed after their claim; the designer hears of it and the board reads the card again."""

import json
from unittest.mock import patch

import frappe
from frappe.utils import getdate
from vet_erp.contract import testing

from vet_design_board import design_order, design_points, design_task
from vet_design_board.design_board_setup import CATEGORY, CREATIVE_LEAD, EVENT, SETTINGS, TASK
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import DRAWER, LEAD, SELLER_A
from vet_design_board.tests.test_design_order import DRAWER as ORDER_DRAWER
from vet_design_board.tests.test_design_order import OrderTaskCase
from vet_design_board.tests.test_design_points import FENCE, PointsCase

BELL = "Đổi loại thiết kế"


def bells(user: str, task: str) -> list[str]:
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


class TestEveryStatus(PointsCase):
	def setUp(self):
		super().setUp()
		self.settings(last_lark_month=FENCE)

	def in_status(self, status: str) -> str:
		"""A task of the designer `DRAWER` in `status`."""
		if status == "done":
			return self.done_task()
		if status == "submitted":
			return self.submitted()
		if status == "returned":
			task = self.submitted()
			self.as_user(SELLER_A, design_task.return_, task, 1, "Sai màu")
			return task
		task = self.new(designer=DRAWER)["task"]
		if status == "in_progress":
			self.as_user(DRAWER, design_task.claim, task, "todo")
		elif status == "paused":
			self.as_user(LEAD, design_task.pause, task, "todo", "Chờ khách")
		elif status == "void":
			self.as_user(SELLER_A, design_task.void, task, "todo", "Khách huỷ")
		return task

	def test_the_lead_changes_the_category_in_every_status_but_void(self):
		for status in ("todo", "in_progress", "submitted", "returned", "paused", "done"):
			task = self.in_status(status)
			done = status == "done"
			before = self.field(task, "points")
			with self.subTest(status=status):
				# A reason is asked of a done task only.
				if done:
					with self.assertRaisesRegex(frappe.ValidationError, "lý do"):
						self.as_user(LEAD, design_points.change_category, task, self.premium, "")
				out = self.as_user(
					LEAD, design_points.change_category, task, self.premium, "Đúng loại" if done else None
				)
				self.assertEqual(out["status"], status)
				self.assertEqual(self.field(task, "status"), status)
				self.assertEqual(self.field(task, "category"), self.premium)
				events = frappe.get_all(EVENT, filters={"parent": task}, pluck="event", order_by="idx asc")
				self.assertEqual(events[-1], "category_changed")
				if done:
					self.assertEqual(
						(out["points"], out["was_points"], self.field(task, "points")), (5, before, 5)
					)
				else:
					# Nothing scores a task before its approval.
					self.assertEqual((out["points"], self.field(task, "points")), (None, before))
				self.assertEqual(bells(DRAWER, task), [f"{BELL}: {self.field(task, 'sku')}"])
				self.assertEqual(bells(LEAD, task), [])

	def test_a_voided_task_keeps_its_category(self):
		task = self.in_status("void")
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"):
			self.as_user(LEAD, design_points.change_category, task, self.premium, "")
		self.assertEqual(self.field(task, "category"), self.mug)
		self.assertEqual(bells(DRAWER, task), [])

	def test_the_approval_scores_the_category_changed_while_it_waited(self):
		task = self.in_status("submitted")
		self.as_user(LEAD, design_points.change_category, task, self.premium)
		self.as_user(SELLER_A, design_task.approve, task, 1)
		self.assertEqual(self.field(task, "points"), 5)

	def test_an_approval_refuses_when_the_category_changed_after_it_read_it(self):
		task = self.in_status("submitted")
		real = design_task.write

		def changed_meanwhile(*args, **kwargs):
			frappe.db.set_value(TASK, task, "category", self.premium)
			return real(*args, **kwargs)

		with (
			patch.object(design_task, "write", side_effect=changed_meanwhile),
			self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"),
		):
			self.as_user(SELLER_A, design_task.approve, task, 1)
		self.assertEqual(self.field(task, "status"), "submitted")

	def test_the_same_category_writes_nothing_and_tells_nobody(self):
		task = self.in_status("in_progress")
		events = frappe.get_all(EVENT, filters={"parent": task}, pluck="event")
		self.as_user(LEAD, design_points.change_category, task, self.mug)
		self.assertEqual(frappe.get_all(EVENT, filters={"parent": task}, pluck="event"), events)
		self.assertEqual(bells(DRAWER, task), [])

	def test_a_grid_that_saw_another_status_is_told_the_task_changed_not_that_a_reason_is_needed(self):
		task = self.in_status("done")
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"):
			self.as_user(LEAD, design_points.change_category, task, self.premium, None, "in_progress")
		self.assertEqual(self.field(task, "category"), self.mug)

	def test_a_category_of_another_product_a_stranger_and_a_stale_read_change_nothing(self):
		task = self.in_status("in_progress")
		with self.assertRaisesRegex(frappe.ValidationError, "mã sản phẩm khác"):
			self.as_user(LEAD, design_points.change_category, task, self.tee)
		for user in (SELLER_A, DRAWER):
			with self.subTest(user=user), self.assertRaises(frappe.PermissionError):
				self.as_user(user, design_points.change_category, task, self.premium)
		self.assertEqual(self.field(task, "category"), self.mug)
		# A move of the task since it was read is refused, not written over.
		with (
			patch.object(design_task, "write", return_value=False),
			self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"),
		):
			self.as_user(LEAD, design_points.change_category, task, self.premium)

	def test_a_done_task_keeps_the_rules_of_its_month_and_its_points(self):
		task = self.in_status("done")
		frappe.db.set_value(TASK, task, "done_day", "2026-04-20")
		with self.assertRaisesRegex(frappe.ValidationError, "tháng của Lark"):
			self.as_user(LEAD, design_points.change_category, task, self.premium, "Đúng loại")
		frappe.db.set_value(TASK, task, "done_day", getdate())
		self.as_user(LEAD, design_points.lock_points, [task])
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"):
			self.as_user(LEAD, design_points.change_category, task, self.premium, "Đúng loại")
		self.assertEqual(self.field(task, "category"), self.mug)

	def test_the_card_and_the_grid_offer_the_change_where_the_server_takes_it(self):
		# The grid has no reason to ask for: it offers the move to a task not done yet; the sheet changes a done one.
		for status in ("todo", "in_progress", "submitted", "returned", "paused", "done", "void"):
			task = self.in_status(status)
			with self.subTest(status=status):
				action = self.as_user(LEAD, design_board.task, task)["actions"]["change_category"]
				self.assertEqual(action["allowed"], status != "void")
				if status == "void":
					continue
				rows = {r.name: r for r in self.as_user(LEAD, design_board.grid, None)["rows"]}
				self.assertEqual(rows[task].editable["rescore"], status != "done")
				if status == "done":
					# The cell sends the Lead to the sheet, which asks the reason.
					self.assertEqual(rows[task].locked["rescore"], "sheet")
				# The seller who asked for it has no right to the points: the brief's own edit stays theirs.
				rows = {r.name: r for r in self.as_user(SELLER_A, design_board.grid, None)["rows"]}
				self.assertFalse(rows[task].editable["rescore"])

	def test_the_board_reads_the_card_again(self):
		task = self.in_status("in_progress")
		with patch("frappe.publish_realtime") as publish:
			self.as_user(LEAD, design_points.change_category, task, self.premium)
		sent = [call for call in publish.call_args_list if call.args[0] == "vet_design_task"]
		self.assertTrue(sent)
		self.assertEqual({json.dumps(call.args[1]) for call in sent}, {json.dumps({"task": task})})


class TestOrderTask(OrderTaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		testing.make_user(LEAD, (CREATIVE_LEAD,))

	def setUp(self):
		super().setUp()
		settings = frappe.get_single(SETTINGS)
		settings.last_lark_month = FENCE
		settings.save(ignore_permissions=True)
		self.harder = frappe.get_doc(
			{
				"doctype": CATEGORY,
				"category_name": "Order mug any time",
				"product": "MUG",
				"points": 5,
				"design_kind": design_order.ORDER_KIND,
				"active": 1,
			}
		).insert(ignore_permissions=True)
		self.other_kind = frappe.get_doc(
			{"doctype": CATEGORY, "category_name": "Mug design any time", "product": "MUG", "points": 3}
		).insert(ignore_permissions=True)

	def change(self, task: str, category: str, reason: str | None = None):
		return self.as_user(LEAD, design_points.change_category, task, category, reason)

	def test_an_order_task_takes_a_category_of_the_order_kind_in_progress_and_done(self):
		task = self.claimed()
		with self.assertRaisesRegex(frappe.ValidationError, "không dùng cho task trả đơn"):
			self.change(task, self.other_kind.name)
		self.change(task, self.harder.name)
		self.assertEqual(frappe.db.get_value(TASK, task, "category"), self.harder.name)
		self.assertEqual(bells(ORDER_DRAWER, task), [f"{BELL}: {frappe.db.get_value(TASK, task, 'sku')}"])
		self.hand_in(task)
		self.assertEqual(self.row(task).points, 5)
		# A done order task is checked the same way, and scored again with a reason, for one as at its first hand-in.
		frappe.db.set_value(TASK, task, "quantity", 3)
		with self.assertRaisesRegex(frappe.ValidationError, "không dùng cho task trả đơn"):
			self.change(task, self.other_kind.name, "Đúng loại")
		self.change(task, self.category, "Đúng loại")
		self.assertEqual(
			(self.row(task).points, frappe.db.get_value(TASK, task, "category")), (2, self.category)
		)

	def test_the_designers_submit_keeps_the_category_the_lead_changed_after_the_claim(self):
		task = self.claimed()
		self.assertFalse(design_board.task(task)["task"]["category_locked"])
		self.change(task, self.harder.name)
		self.assertTrue(design_board.task(task)["task"]["category_locked"])
		# A pick of another category, from a sheet opened before the change, is refused; none keeps the Lead's.
		with self.assertRaisesRegex(frappe.ValidationError, "Creative Lead đã chọn loại thiết kế"):
			self.hand_in(task, category=self.category)
		self.assertEqual(self.row(task).status, "in_progress")
		self.hand_in(task)
		self.assertEqual(
			(self.row(task).points, frappe.db.get_value(TASK, task, "category")), (5, self.harder.name)
		)

	def test_the_lock_outlives_an_unclaim_and_binds_the_claim_too(self):
		task = self.claimed()
		self.change(task, self.harder.name)
		self.as_user(ORDER_DRAWER, design_task.unclaim, task, "in_progress")
		self.assertTrue(design_board.task(task)["task"]["category_locked"])
		card = next(c for c in design_board.rows({}, 0, 500)["rows"] if c.name == task)
		self.assertTrue(card.category_locked)
		with self.assertRaisesRegex(frappe.ValidationError, "Creative Lead đã chọn loại thiết kế"):
			self.as_user(ORDER_DRAWER, design_task.claim, task, "todo", self.category)
		self.assertEqual(self.row(task).status, "todo")
		self.as_user(ORDER_DRAWER, design_task.claim, task, "todo")
		self.assertEqual(frappe.db.get_value(TASK, task, "category"), self.harder.name)
		self.hand_in(task, category=self.harder.name)
		self.assertEqual(self.row(task).points, 5)

	def test_a_change_before_the_claim_is_the_leads_choice_too(self):
		task = self.open()["task"]
		self.change(task, self.harder.name)
		with self.assertRaisesRegex(frappe.ValidationError, "Creative Lead đã chọn loại thiết kế"):
			self.as_user(ORDER_DRAWER, design_task.claim, task, "todo", self.category)
		self.as_user(ORDER_DRAWER, design_task.claim, task, "todo", self.harder.name)
		self.assertEqual(frappe.db.get_value(TASK, task, "category"), self.harder.name)

	def test_a_lock_on_a_category_no_longer_in_use_lets_the_designer_pick_again(self):
		task = self.claimed()
		self.change(task, self.harder.name)
		frappe.db.set_value(CATEGORY, self.harder.name, "active", 0)
		self.assertFalse(design_board.task(task)["task"]["category_locked"])
		self.hand_in(task, category=self.category)
		self.assertEqual(
			(self.row(task).points, frappe.db.get_value(TASK, task, "category")), (2, self.category)
		)

	def test_a_brief_edit_of_the_category_does_not_lock_the_designers_pick(self):
		task = self.claimed()
		self.as_user(LEAD, design_task.pause, task, "in_progress", "Chờ khách")
		self.as_user(LEAD, design_task.update, task, "paused", {"category": self.harder.name})
		self.assertFalse(design_board.task(task)["task"]["category_locked"])
		with self.assertRaisesRegex(frappe.ValidationError, "không dùng cho task trả đơn"):
			self.as_user(LEAD, design_task.update, task, "paused", {"category": self.other_kind.name})
		self.as_user(LEAD, design_task.resume, task)
		self.hand_in(task, category=self.category)
		self.assertEqual(frappe.db.get_value(TASK, task, "category"), self.category)

	def test_the_same_category_changes_nothing(self):
		task = self.claimed()
		events = self.events(task)
		out = self.change(task, self.category)
		self.assertEqual(out["points"], None)
		self.assertEqual(self.events(task), events)
		self.assertEqual(bells(ORDER_DRAWER, task), [])
		self.assertFalse(design_board.task(task)["task"]["category_locked"])
