"""Taking back the approval of a done design task ("Rút duyệt"): who may, what is refused, and that the task goes back
to its designer with the points of the approval gone until it is approved again."""

from decimal import Decimal

import frappe
from vet_erp.contract.testing import SENSITIVE_LOG

from vet_design_board import design_order, design_points, design_task
from vet_design_board.design_board_setup import CATEGORY, MONTH, ROUND, SETTINGS, TASK
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import DRAWER, LEAD, OUTSIDER, SELLER_A, SELLER_B
from vet_design_board.tests.test_design_task_flow import LINK, TaskCase

REASON = "Sai file, ảnh nhầm"


def set_fence(last_lark_month: str | None) -> None:
	settings = frappe.get_single(SETTINGS)
	settings.last_lark_month = last_lark_month
	settings.save(ignore_permissions=True)


class WithdrawCase(TaskCase):
	def setUp(self):
		super().setUp()
		set_fence("2026-05")  # the months from June on are the ERP's; the test site sets none

	def withdraw(self, task: str, user=SELLER_A, round_no: int = 1, reason: str = REASON):
		return self.as_user(user, design_task.withdraw_approval, task, round_no, reason)

	def points(self):
		return design_points.points_by_day(frappe.utils.getdate().strftime("%Y-%m"), DRAWER)

	def decisions(self, task: str) -> list:
		return frappe.get_all(
			ROUND, filters={"parent": task}, order_by="round_no", pluck="decision", parent_doctype=TASK
		)


class TestWithdraw(WithdrawCase):
	def test_a_withdrawn_approval_counts_as_a_time_sent_back(self):
		task = self.done_task()
		self.withdraw(task)
		cards = self.as_user(SELLER_A, design_board.changed, [task])["cards"]
		self.assertEqual(cards[task]["returns"], 1)

	def test_the_task_goes_back_to_its_designer_and_the_points_go(self):
		task = self.done_task(quantity=3)
		self.assertEqual(self.points()[0][2], Decimal("6.00"))
		self.assertEqual(self.withdraw(task), "returned")
		row = frappe.db.get_value(
			TASK,
			task,
			["status", "points", "points_status", "done_day", "done_at", "designer", "sku_ref"],
			as_dict=True,
		)
		self.assertEqual((row.status, row.points, row.done_day, row.done_at), ("returned", 0, None, None))
		self.assertEqual(row.points_status, "open")
		self.assertEqual(row.designer, DRAWER)
		self.assertEqual(self.points(), [])
		doc = frappe.get_doc(TASK, task)
		self.assertEqual((doc.rounds[0].decision, doc.rounds[0].return_reason), ("withdrawn", REASON))
		self.assertEqual((doc.events[-1].event, doc.events[-1].note), ("approval_withdrawn", "Lần 1"))
		self.assertEqual(frappe.db.get_value("VET Design SKU", row.sku_ref, "status"), "active")
		self.assertTrue(frappe.db.exists(SENSITIVE_LOG, {"action": "design_approval_withdrawn"}))

	def test_a_resubmission_approved_again_counts_the_points_once_and_the_history_keeps_both_rounds(self):
		task = self.done_task()
		self.withdraw(task)
		self.as_user(DRAWER, design_task.submit, task, "returned", result_links=LINK)
		self.assertEqual(self.points(), [])
		self.as_user(SELLER_A, design_task.approve, task, 2)
		self.assertEqual(self.points()[0][2], Decimal("2.00"))
		self.assertEqual(self.decisions(task), ["withdrawn", "approved"])
		events = [e.event for e in frappe.get_doc(TASK, task).events]
		self.assertEqual(
			[e for e in events if e in ("approved", "approval_withdrawn", "submitted")],
			["submitted", "approved", "approval_withdrawn", "submitted", "approved"],
		)

	def test_locked_points_are_taken_back_by_the_points_manager_only(self):
		task = self.done_task()
		self.as_user(LEAD, design_points.lock_points, [task])
		with self.assertRaisesRegex(frappe.ValidationError, "Điểm đã chốt"):
			self.withdraw(task)
		frappe.set_user(SELLER_A)
		try:
			state = design_board.task(task)["actions"]["withdraw_approval"]
		finally:
			frappe.set_user("Administrator")
		self.assertEqual((state["allowed"], state["reason"]), (False, design_task.POINTS_LOCKED))
		self.withdraw(task, LEAD)
		self.assertEqual(self.field(task, "points_status"), "open")

	def test_the_creative_lead_may_and_the_designer_is_told(self):
		task = self.done_task()
		self.assertEqual(self.withdraw(task, LEAD), "returned")
		bells = frappe.get_all(
			"Notification Log", filters={"for_user": DRAWER, "document_name": task}, pluck="subject"
		)
		self.assertIn("Rút duyệt: MUG-ABC1", bells)

	def test_the_reason_is_required(self):
		task = self.done_task()
		with self.assertRaisesRegex(frappe.ValidationError, "lý do"):
			self.withdraw(task, reason=" ")
		self.assertEqual(self.field(task, "status"), "done")

	def test_people_without_the_right_are_refused(self):
		task = self.done_task()
		for user in (SELLER_B, DRAWER, OUTSIDER):
			with self.subTest(user=user), self.assertRaises(frappe.PermissionError):
				self.withdraw(task, user)
		self.assertEqual(self.field(task, "status"), "done")

	def test_only_a_done_task_of_the_round_the_person_saw(self):
		task = self.submitted()
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.withdraw(task)
		done = self.done_task()
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.withdraw(done, round_no=2)
		self.assertEqual(self.field(done, "status"), "done")

	def test_a_task_of_lark_is_read_only(self):
		task = self.legacy_task("done")
		with self.assertRaisesRegex(frappe.ValidationError, "Lark"):
			self.withdraw(task, LEAD)

	def test_a_void_sku_is_refused(self):
		task = self.done_task()
		self.as_user(LEAD, design_task.void_sku, task, "Trùng mẫu")
		with self.assertRaisesRegex(frappe.ValidationError, "SKU của task này đã huỷ"):
			self.withdraw(task)
		self.assertEqual(self.field(task, "status"), "done")

	def test_a_closed_month_is_refused_until_it_is_reopened(self):
		task = self.done_task()
		frappe.db.set_value(TASK, task, "done_day", "2026-06-10", update_modified=False)
		design_points.close_month("2026-06")
		with self.assertRaisesRegex(
			frappe.ValidationError, "Tháng 2026-06 đã chốt điểm, cần mở lại tháng đó."
		):
			self.withdraw(task)
		self.assertEqual(self.field(task, "status"), "done")
		self.assertEqual(frappe.db.get_value(MONTH, "2026-06", "status"), "closed")
		design_points.reopen_month("2026-06", "Duyệt nhầm")
		self.assertEqual(self.withdraw(task), "returned")

	def test_an_open_erp_month_is_locked_and_allowed(self):
		task = self.done_task()
		frappe.db.set_value(TASK, task, "done_day", "2026-06-10", update_modified=False)
		self.assertFalse(frappe.db.exists(MONTH, "2026-06"))
		self.assertEqual(self.withdraw(task), "returned")
		self.assertEqual(frappe.db.get_value(MONTH, "2026-06", "status"), "open")

	def test_a_month_lark_paid_goes_through_without_a_month_row(self):
		task = self.done_task()
		frappe.db.set_value(TASK, task, "done_day", "2026-04-10", update_modified=False)
		self.assertEqual(self.withdraw(task), "returned")
		self.assertFalse(frappe.db.exists(MONTH, "2026-04"))
		row = frappe.db.get_value(TASK, task, ["points", "done_day", "done_at"], as_dict=True)
		self.assertEqual((row.points, row.done_day, row.done_at), (0, None, None))

	def test_without_a_last_lark_month_it_goes_through_too(self):
		task = self.done_task()
		set_fence(None)
		self.assertEqual(self.withdraw(task), "returned")
		self.assertEqual(self.field(task, "status"), "returned")
		self.assertFalse(frappe.db.exists(MONTH, frappe.utils.getdate().strftime("%Y-%m")))

	def approve_again(self, task: str) -> None:
		self.as_user(DRAWER, design_task.submit, task, "returned", result_links=LINK)
		self.as_user(SELLER_A, design_task.approve, task, 2)

	def test_a_withdrawal_in_a_lark_month_earns_no_erp_points_on_re_approval(self):
		task = self.done_task()
		frappe.db.set_value(TASK, task, "done_day", "2026-04-10", update_modified=False)
		self.withdraw(task)
		self.assertEqual(self.field(task, "points_paid_elsewhere"), 1)
		self.approve_again(task)  # today, in an ERP month
		row = frappe.db.get_value(TASK, task, ["status", "points", "done_day"], as_dict=True)
		self.assertEqual((row.status, row.points), ("done", 0))
		self.assertIsNotNone(row.done_day)
		# The done day is set, so the day has a row; it carries no points.
		self.assertEqual(self.points(), [(DRAWER, frappe.utils.getdate(), Decimal("0.00"))])

	def test_a_withdrawal_without_a_last_lark_month_is_treated_as_lark_paid(self):
		task = self.done_task()
		set_fence(None)
		self.withdraw(task)
		set_fence("2026-05")  # a later fence does not make the points the ERP's
		self.approve_again(task)
		self.assertEqual((self.field(task, "points"), self.field(task, "points_paid_elsewhere")), (0, 1))
		# The done day is set, so the day has a row; it carries no points.
		self.assertEqual(self.points(), [(DRAWER, frappe.utils.getdate(), Decimal("0.00"))])

	def test_a_category_change_keeps_the_points_of_a_lark_paid_task_at_zero(self):
		task = self.done_task()
		set_fence(None)
		self.withdraw(task)
		set_fence("2026-05")
		self.approve_again(task)
		premium = frappe.get_doc(
			{"doctype": CATEGORY, "category_name": "Mug cao cấp rút duyệt", "product": "MUG", "points": 5}
		).insert(ignore_permissions=True)
		self.as_user(LEAD, design_points.change_category, task, premium.name, "Đúng loại")
		self.assertEqual(self.field(task, "points"), 0)

	def test_a_withdrawal_in_an_erp_month_pays_once_on_re_approval(self):
		task = self.done_task()
		self.withdraw(task)
		self.assertEqual(self.field(task, "points_paid_elsewhere"), 0)
		self.approve_again(task)
		self.assertEqual(self.points()[0][2], Decimal("2.00"))

	def test_an_order_task_is_refused(self):
		task = self.done_task()
		frappe.db.set_value(TASK, task, "work_type", "order", update_modified=False)
		with self.assertRaisesRegex(frappe.ValidationError, design_order.NOT_FOR_ORDER):
			self.withdraw(task)
		self.assertEqual(self.field(task, "status"), "done")

	def test_two_withdrawals_in_a_row_the_second_is_refused(self):
		task = self.done_task()
		self.withdraw(task)
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.withdraw(task, LEAD)
		self.assertEqual(self.decisions(task), ["withdrawn"])
		self.assertEqual([e.event for e in frappe.get_doc(TASK, task).events].count("approval_withdrawn"), 1)

	def test_the_sheet_offers_the_move_by_the_same_rules(self):
		task = self.done_task()
		for user, allowed in ((SELLER_A, True), (LEAD, True), (DRAWER, False)):
			with self.subTest(user=user):
				frappe.set_user(user)
				try:
					state = design_board.task(task)["actions"]["withdraw_approval"]
				finally:
					frappe.set_user("Administrator")
				self.assertEqual(state["allowed"], allowed, state)
		self.as_user(LEAD, design_task.void_sku, task, "Trùng mẫu")
		frappe.set_user(LEAD)
		try:
			state = design_board.task(task)["actions"]["withdraw_approval"]
		finally:
			frappe.set_user("Administrator")
		self.assertEqual((state["allowed"], state["reason"]), (False, design_board.SKU_VOID))
