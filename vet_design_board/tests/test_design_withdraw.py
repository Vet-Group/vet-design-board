"""Withdrawing a design task: who may, until when, what it writes, and who is told. The server decides, so a refused
withdrawal writes nothing."""

import frappe
from vet_erp.vet_governance.tests import governance_testing as gt

from vet_design_board import design_task, design_withdraw
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import EVENT, SKU, TASK
from vet_design_board.tests.design_board_testing import DRAWER, LEAD, SELLER_A, SELLER_B
from vet_design_board.tests.test_design_task_flow import SELLER_DRAWER, TaskCase

OPS_LEAD, ADMIN_USER = (gt.email(f"desboard-{n}") for n in ("ops-lead", "admin"))
REFUSED = (frappe.ValidationError, frappe.exceptions.FrappeTypeError)
TOLD = "Yêu cầu đã được rút"
REASON = "Khách đổi ý"


class WithdrawCase(TaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		gt.make_user(OPS_LEAD, ("VET Operations Lead",))
		gt.make_user(ADMIN_USER, ("System Manager",))

	def withdraw(self, user, task, seen="todo", reason=REASON):
		return self.as_user(user, design_withdraw.withdraw, task, seen, reason)

	def untouched(self, task: str, status: str, events: int):
		self.assertEqual(self.field(task, "status"), status)
		self.assertEqual(frappe.db.count(EVENT, {"parent": task}), events)

	def told(self, user=DRAWER) -> list[str]:
		return frappe.get_all(
			"Notification Log",
			filters={"for_user": user, "document_type": TASK, "subject": ["like", f"{TOLD}%"]},
			pluck="subject",
		)


class TestWho(WithdrawCase):
	def test_the_requester_the_creative_lead_and_the_admins_may_withdraw(self):
		for user in (SELLER_A, LEAD, OPS_LEAD, ADMIN_USER):
			with self.subTest(user=user):
				task = self.new()["task"]
				self.assertEqual(self.withdraw(user, task), flow.VOID)
				self.assertEqual(self.field(task, "status"), flow.VOID)

	def test_a_designer_and_a_seller_who_did_not_ask_are_refused_and_nothing_is_written(self):
		task = self.new(designer=DRAWER)["task"]
		for user in (DRAWER, SELLER_DRAWER):
			with self.subTest(user=user):
				self.assertRaises(frappe.PermissionError, self.withdraw, user, task)
		self.untouched(task, flow.TODO, 1)

	def test_a_task_of_another_store_answers_like_one_that_is_not_there(self):
		task = self.new()["task"]
		self.assertRaises(frappe.PermissionError, self.withdraw, SELLER_B, task)
		self.assertRaises(frappe.PermissionError, self.withdraw, SELLER_B, "no-such-task")
		self.untouched(task, flow.TODO, 1)


class TestWhat(WithdrawCase):
	def test_it_voids_the_task_with_its_reason_its_sku_and_a_history_line(self):
		out = self.new()
		task = out["task"]
		self.withdraw(SELLER_A, task, reason=f"  {REASON} ")
		self.assertEqual((self.field(task, "status"), self.field(task, "void_reason")), ("void", REASON))
		self.assertEqual(frappe.db.get_value(SKU, {"sku": out["sku"]}, "status"), "void")
		last = frappe.get_doc(TASK, task).events[-1]
		self.assertEqual((last.event, last.by_user), ("withdrawn", SELLER_A))
		self.assertTrue(
			frappe.db.exists(
				"VET Sensitive Action Log", {"action": "design_task_voided", "target": f"{TASK}/{task}"}
			)
		)

	def test_a_claimed_and_a_paused_task_with_no_round_may_be_withdrawn(self):
		claimed = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, claimed, "todo")
		self.withdraw(SELLER_A, claimed, "in_progress")
		paused = self.new()["task"]
		self.as_user(SELLER_A, design_task.pause, paused, "todo", "Chờ khách")
		self.withdraw(SELLER_A, paused, "paused")
		self.assertEqual((self.field(claimed, "status"), self.field(paused, "status")), ("void", "void"))

	def test_the_open_todo_of_the_designer_is_closed(self):
		task = self.new(designer=DRAWER)["task"]
		self.assertTrue(frappe.db.exists("ToDo", {"reference_name": task, "status": "Open"}))
		self.withdraw(SELLER_A, task)
		self.assertFalse(frappe.db.exists("ToDo", {"reference_name": task, "status": "Open"}))

	def test_a_reason_is_required(self):
		task = self.new()["task"]
		for reason in (None, "", "   "):
			with self.subTest(reason=reason):
				self.assertRaises(REFUSED, self.withdraw, SELLER_A, task, "todo", reason)
		self.untouched(task, flow.TODO, 1)

	def test_a_task_that_changed_since_the_person_looked_is_refused(self):
		task = self.new()["task"]
		self.assertRaises(frappe.ValidationError, self.withdraw, SELLER_A, task, "in_progress")
		self.untouched(task, flow.TODO, 1)


class TestUntil(WithdrawCase):
	def test_a_task_with_a_round_cannot_be_withdrawn(self):
		submitted = self.submitted()
		returned = self.submitted()
		self.as_user(SELLER_A, design_task.return_, returned, 1, "Sửa màu")
		for task, status in ((submitted, "submitted"), (returned, "returned")):
			with self.subTest(status=status):
				with self.assertRaisesRegex(frappe.ValidationError, "bài nộp"):
					self.withdraw(SELLER_A, task, status)
				self.assertEqual(self.field(task, "status"), status)

	def test_a_done_or_a_voided_task_cannot_be_withdrawn(self):
		done = self.done_task()
		voided = self.new()["task"]
		self.as_user(SELLER_A, design_task.void, voided, "todo", "Khách huỷ")
		for task, status in ((done, "done"), (voided, "void")):
			with self.subTest(status=status):
				self.assertRaises(frappe.ValidationError, self.withdraw, LEAD, task, status)
				self.assertEqual(self.field(task, "status"), status)

	def test_a_task_taken_over_from_lark_cannot_be_withdrawn(self):
		task = self.legacy_task()
		with self.assertRaisesRegex(frappe.ValidationError, "chỉ để xem"):
			self.withdraw(LEAD, task)
		self.assertEqual(self.field(task, "status"), flow.TODO)


class TestTold(WithdrawCase):
	def test_the_designer_is_told_in_the_bell_and_nobody_else(self):
		task = self.new(designer=DRAWER)["task"]
		self.withdraw(SELLER_A, task)
		self.assertEqual(len(self.told(DRAWER)), 1)
		self.assertTrue(self.told(DRAWER)[0].startswith(TOLD))
		for user in (SELLER_A, LEAD, SELLER_DRAWER):
			with self.subTest(user=user):
				self.assertEqual(self.told(user), [])

	def test_a_task_nobody_was_given_tells_nobody(self):
		task = self.new()["task"]
		self.withdraw(SELLER_A, task)
		self.assertEqual(self.told(DRAWER), [])

	def test_a_refused_withdrawal_tells_nobody(self):
		task = self.new(designer=DRAWER)["task"]
		self.assertRaises(frappe.ValidationError, self.withdraw, SELLER_A, task, "todo", "")
		self.assertEqual(self.told(DRAWER), [])
