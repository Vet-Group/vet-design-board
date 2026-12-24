"""What each move of a design task tells people: the bell, the Web Push and the board's realtime event (and no ToDo, so
nothing in My Work); and that nothing of a task of another store reaches a seller."""

import json
from unittest.mock import patch

import frappe
from vet_erp.contract import notices, testing

from vet_design_board import design_task
from vet_design_board.design_board_setup import TASK
from vet_design_board.tests.design_board_testing import CHANNEL_B, DRAWER, LEAD, LEAD_SELLER, SELLER_A
from vet_design_board.tests.test_design_task_flow import DRAWER_2, LINK, TaskCase

NOTICE = "vet_design_board.design_task_notice"
PUSH = f"{NOTICE}.push_to"
SKU_1 = "MUG-ABC1"


class NoticeCase(TaskCase):
	def bells(self, user: str, task: str) -> list[str]:
		return frappe.get_all(
			"Notification Log",
			filters={"for_user": user, "document_type": TASK, "document_name": task},
			order_by="creation asc",
			pluck="subject",
		)


class TestNoTodo(NoticeCase):
	def assert_no_todo(self, task: str) -> None:
		self.assertFalse(frappe.db.exists("ToDo", {"reference_type": TASK, "reference_name": task}))
		for user in (DRAWER, DRAWER_2, SELLER_A):
			work = self.as_user(user, testing.get_my_work)["tasks"]
			self.assertNotIn(task, [r["reference_name"] for r in work])

	def test_no_move_writes_a_todo_or_lists_the_task_in_my_work(self):
		task = self.new(designer=DRAWER)["task"]
		self.assert_no_todo(task)
		steps = (
			(DRAWER, design_task.claim, ("todo",)),
			(DRAWER, design_task.submit, ("in_progress", LINK)),
			(SELLER_A, design_task.return_, (1, "Chữ chưa rõ")),
			(LEAD, design_task.assign, (DRAWER_2, "returned")),
			(SELLER_A, design_task.pause, ("returned", "Chờ khách")),
			(SELLER_A, design_task.resume, ()),
			(DRAWER_2, design_task.submit, ("returned", LINK)),
			(SELLER_A, design_task.approve, (2,)),
		)
		for user, move, args in steps:
			with self.subTest(move=move.__name__, user=user):
				self.as_user(user, move, task, *args)
				self.assert_no_todo(task)

	def test_a_hand_made_todo_still_lists_as_design_work(self):
		task = self.new(designer=DRAWER)["task"]
		frappe.get_doc(
			{
				"doctype": "ToDo",
				"reference_type": TASK,
				"reference_name": task,
				"allocated_to": DRAWER,
				"description": "x",
			}
		).insert(ignore_permissions=True)
		rows = [r for r in self.as_user(DRAWER, testing.get_my_work)["tasks"] if r["reference_name"] == task]
		self.assertEqual([r["kind"] for r in rows], ["design_task"])


class TestBellAndPush(NoticeCase):
	def test_the_bell_and_the_push_follow_the_move(self):
		with patch(PUSH) as push:
			task = self.new(designer=DRAWER)["task"]
			link = f"/workspace/design/board?task={task}"
			push.assert_called_once_with(DRAWER, "Task thiết kế mới", SKU_1, link)
			push.reset_mock()
			self.as_user(DRAWER, design_task.claim, task, "todo")
			push.assert_not_called()
			self.assertEqual(self.bells(SELLER_A, task), [f"Đã nhận việc: {SKU_1}"])
			self.as_user(DRAWER, design_task.submit, task, "in_progress", LINK)
			push.assert_called_once_with(SELLER_A, "Duyệt thiết kế", SKU_1, f"{link}&decide=1")
			push.reset_mock()
			self.assertEqual(self.bells(SELLER_A, task), [f"Đã nhận việc: {SKU_1}", f"Chờ duyệt: {SKU_1}"])
			self.as_user(SELLER_A, design_task.approve, task, 1)
			push.assert_called_once_with(DRAWER, "Đã duyệt", SKU_1, link)
		self.assertEqual(self.bells(DRAWER, task), [f"Được giao việc: {SKU_1}", f"Đã duyệt: {SKU_1}"])
		items = [i for i in self.as_user(DRAWER, testing.unread)["items"] if i["document_type"] == TASK]
		self.assertEqual(
			{(i["subject"], i["link"]) for i in items},
			{(f"{words}: {SKU_1}", f"/design/board?task={task}") for words in ("Được giao việc", "Đã duyệt")},
		)

	def test_assigning_returning_and_submitting_reach_the_bell_of_the_people_they_concern(self):
		task = self.new()["task"]
		self.as_user(LEAD, design_task.assign, task, DRAWER, "todo")
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(DRAWER, design_task.submit, task, "in_progress", LINK)
		self.as_user(SELLER_A, design_task.return_, task, 1, "Chữ chưa rõ")
		self.assertEqual(self.bells(DRAWER, task), [f"Được giao việc: {SKU_1}", f"Trả sửa: {SKU_1}"])
		self.assertEqual(self.bells(SELLER_A, task), [f"Đã nhận việc: {SKU_1}", f"Chờ duyệt: {SKU_1}"])
		# The Creative Lead hears of a design task made with no designer, to give it out; the seller asked for it, so its
		# submission rings the seller only and the lead finds it on the approval screen.
		self.assertEqual(self.bells(LEAD, task), [f"Chờ giao việc: {SKU_1}"])

	def test_a_lead_who_asked_for_the_task_hears_of_a_submission_once(self):
		task = self.new(user=LEAD_SELLER, designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(DRAWER, design_task.submit, task, "in_progress", LINK)
		self.assertEqual(self.bells(LEAD_SELLER, task), [f"Đã nhận việc: {SKU_1}", f"Chờ duyệt: {SKU_1}"])

	def test_the_person_who_moves_is_not_told(self):
		with patch(PUSH) as push:
			task = self.new(designer=DRAWER)["task"]
			push.reset_mock()
			self.as_user(DRAWER, design_task.claim, task, "todo")
			self.as_user(SELLER_A, design_task.pause, task, "in_progress", "Chờ khách")
		self.assertEqual(self.bells(DRAWER, task), [f"Được giao việc: {SKU_1}", f"Task tạm ngưng: {SKU_1}"])
		self.assertEqual(self.bells(SELLER_A, task), [f"Đã nhận việc: {SKU_1}"])
		push.assert_not_called()

	def test_a_pause_tells_the_other_party_and_never_why(self):
		with patch(PUSH) as push:
			task = self.new(designer=DRAWER)["task"]
			push.reset_mock()
			self.as_user(DRAWER, design_task.pause, task, "todo", "Chờ ảnh của khách")
			self.assertEqual(self.bells(SELLER_A, task), [f"Task tạm ngưng: {SKU_1}"])
			self.assertEqual(self.bells(DRAWER, task), [f"Được giao việc: {SKU_1}"])
			self.as_user(DRAWER, design_task.resume, task)
			self.as_user(LEAD, design_task.pause, task, "todo", "Đơn gấp trước")
			self.assertEqual(
				self.bells(DRAWER, task), [f"Được giao việc: {SKU_1}", f"Task tạm ngưng: {SKU_1}"]
			)
			self.assertEqual(self.bells(SELLER_A, task), [f"Task tạm ngưng: {SKU_1}"])
		push.assert_not_called()

	def test_a_push_that_cannot_be_queued_never_fails_the_move(self):
		# The log's title masks the address.
		logged = {"method": ["like", "Web Push not queued for%"]}
		before = frappe.db.count("Error Log", logged)
		with patch(testing.PUSH_NOTIFY_TARGET, side_effect=OSError("queue down")) as notify:
			task = self.new(designer=DRAWER)["task"]
		notify.assert_called_once()
		self.assertEqual(self.field(task, "status"), "todo")
		self.assertEqual(frappe.db.count("Error Log", logged), before + 1)

	def test_the_board_hears_the_task_name_only(self):
		with patch("frappe.publish_realtime") as publish:
			task = self.new()["task"]
		sent = [call for call in publish.call_args_list if call.args[0] == "vet_design_task"]
		self.assertTrue(sent)
		self.assertEqual({json.dumps(call.args[1]) for call in sent}, {json.dumps({"task": task})})


class TestOtherStore(NoticeCase):
	def test_nothing_of_a_task_of_another_store_reaches_a_seller(self):
		self.store("XYZ", CHANNEL_B)
		task = self.new(user=LEAD_SELLER, design_store="XYZ")["task"]
		self.assertIsNone(notices.notify_record(TASK, SELLER_A, task, "Đã nhận việc: MUG-XYZ1"))
		# Written past the service, as Frappe's own assignment could: the read rules still keep them away.
		frappe.get_doc(
			{
				"doctype": "ToDo",
				"reference_type": TASK,
				"reference_name": task,
				"allocated_to": SELLER_A,
				"description": "x",
			}
		).insert(ignore_permissions=True)
		frappe.get_doc(
			{
				"doctype": "Notification Log",
				"for_user": SELLER_A,
				"type": "Assignment",
				"document_type": TASK,
				"document_name": task,
				"subject": "x",
			}
		).insert(ignore_permissions=True)
		work = self.as_user(SELLER_A, testing.get_my_work)["tasks"]
		self.assertNotIn(task, [r["reference_name"] for r in work])
		bell = self.as_user(SELLER_A, testing.unread)
		self.assertFalse([i for i in bell["items"] if i["document_type"] == TASK])
		self.assertEqual(self.as_user(SELLER_A, testing.boot_count, SELLER_A), 0)

	def test_a_creative_lead_who_may_not_read_the_task_hears_nothing_of_its_submission(self):
		self.store("XYZ", CHANNEL_B)
		task = self.new(user=LEAD_SELLER, design_store="XYZ", designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		# The seller of another store stands for a Creative Lead the store's read rules keep away.
		with patch(f"{NOTICE}.get_users_with_role", return_value=[SELLER_A, LEAD_SELLER]):
			self.as_user(DRAWER, design_task.submit, task, "in_progress", LINK)
		self.assertEqual(self.bells(SELLER_A, task), [])
		self.assertEqual(self.bells(LEAD_SELLER, task), ["Đã nhận việc: MUG-XYZ1", "Chờ duyệt: MUG-XYZ1"])
