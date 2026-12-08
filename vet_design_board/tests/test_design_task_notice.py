"""What each move of a design task tells people: the ToDo of the person it waits on (and My Work), the bell, the Web
Push and the board's realtime event; and that nothing of a task of another store reaches a seller."""

import json
from unittest.mock import patch

import frappe
from vet_erp.vet_governance import my_work
from vet_erp.vet_workspace import notifications

from vet_design_board import design_task
from vet_design_board.design_board_setup import TASK
from vet_design_board.tests.design_board_testing import CHANNEL_B, DRAWER, LEAD, SELLER_A
from vet_design_board.tests.test_design_task_flow import DRAWER_2, LINK, TaskCase

NOTICE = "vet_design_board.design_task_notice"
PUSH = f"{NOTICE}.push_to"
SKU_1 = "MUG-ABC1"
NEW, FIX, CHECK = (f"{words}: {SKU_1}" for words in ("Task thiết kế mới", "Sửa thiết kế", "Duyệt thiết kế"))


class NoticeCase(TaskCase):
	def todos(self, task: str) -> list[tuple[str, str]]:
		return [
			(t.allocated_to, t.description)
			for t in frappe.get_all(
				"ToDo",
				filters={"reference_type": TASK, "reference_name": task, "status": "Open"},
				fields=["allocated_to", "description"],
			)
		]

	def bells(self, user: str, task: str) -> list[str]:
		return frappe.get_all(
			"Notification Log",
			filters={"for_user": user, "document_type": TASK, "document_name": task},
			order_by="creation asc",
			pluck="subject",
		)


class TestTodos(NoticeCase):
	def test_each_move_leaves_one_todo_for_the_person_the_task_waits_on(self):
		task = self.new(designer=DRAWER)["task"]
		self.assertEqual(self.todos(task), [(DRAWER, NEW)])
		steps = (
			(DRAWER, design_task.claim, ("todo",), [(DRAWER, NEW)]),
			(DRAWER, design_task.submit, ("in_progress", LINK), [(SELLER_A, CHECK)]),
			(SELLER_A, design_task.return_, (1, "Chữ chưa rõ"), [(DRAWER, FIX)]),
			(LEAD, design_task.assign, (DRAWER_2, "returned"), [(DRAWER_2, FIX)]),
			(SELLER_A, design_task.pause, ("returned", "Chờ khách"), []),
			(SELLER_A, design_task.resume, (), [(DRAWER_2, FIX)]),
			(DRAWER_2, design_task.submit, ("returned", LINK), [(SELLER_A, CHECK)]),
			(SELLER_A, design_task.approve, (2,), []),
		)
		for user, move, args, expected in steps:
			with self.subTest(move=move.__name__, user=user):
				self.as_user(user, move, task, *args)
				self.assertEqual(self.todos(task), expected)

	def test_a_task_nobody_was_given_waits_on_its_designer_once_claimed_and_on_nobody_once_void(self):
		task = self.new()["task"]
		self.assertEqual(self.todos(task), [])
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.assertEqual(self.todos(task), [(DRAWER, NEW)])
		self.as_user(SELLER_A, design_task.void, task, "in_progress", "Khách huỷ")
		self.assertEqual(self.todos(task), [])

	def test_a_closed_todo_leaves_the_assignment_of_the_task_and_says_so(self):
		task = self.new(designer=DRAWER)["task"]
		self.assertEqual(frappe.parse_json(self.field(task, "_assign")), [DRAWER])
		self.as_user(SELLER_A, design_task.pause, task, "todo", "Chờ khách")
		self.assertFalse(frappe.parse_json(self.field(task, "_assign") or "[]"))
		self.assertTrue(
			frappe.db.exists(
				"Comment",
				{"reference_doctype": TASK, "reference_name": task, "comment_type": "Assignment Completed"},
			)
		)

	def test_my_work_lists_the_todo_as_design_work(self):
		task = self.new(designer=DRAWER, deadline="2030-01-02 10:00:00")["task"]
		rows = [r for r in self.as_user(DRAWER, my_work.get_my_work)["tasks"] if r["reference_name"] == task]
		self.assertEqual(
			[(r["kind"], r["title"], str(r["due"])) for r in rows], [("design_task", NEW, "2030-01-02")]
		)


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
		items = [i for i in self.as_user(DRAWER, notifications.unread)["items"] if i["document_type"] == TASK]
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
		# The Creative Lead hears of the submission, though the seller asked for the task.
		self.assertEqual(self.bells(LEAD, task), [f"Chờ duyệt: {SKU_1}"])

	def test_a_lead_who_asked_for_the_task_hears_of_a_submission_once(self):
		task = self.new(user=LEAD, designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(DRAWER, design_task.submit, task, "in_progress", LINK)
		self.assertEqual(self.bells(LEAD, task), [f"Đã nhận việc: {SKU_1}", f"Chờ duyệt: {SKU_1}"])

	def test_the_person_who_moves_is_not_told(self):
		with patch(PUSH) as push:
			task = self.new(designer=DRAWER)["task"]
			push.reset_mock()
			self.as_user(DRAWER, design_task.claim, task, "todo")
			self.as_user(SELLER_A, design_task.pause, task, "in_progress", "Chờ khách")
		self.assertEqual(self.bells(DRAWER, task), [f"Được giao việc: {SKU_1}", f"Task tạm ngưng: {SKU_1}"])
		self.assertEqual(self.bells(SELLER_A, task), [f"Đã nhận việc: {SKU_1}"])
		push.assert_not_called()

	def test_a_push_that_cannot_be_queued_never_fails_the_move(self):
		# The log's title masks the address.
		logged = {"method": ["like", "Web Push not queued for%"]}
		before = frappe.db.count("Error Log", logged)
		with patch("vet_erp.vet_workspace.push.notify", side_effect=OSError("queue down")) as notify:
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
		task = self.new(user=LEAD, design_store="XYZ")["task"]
		self.assertIsNone(notifications.notify_record(TASK, SELLER_A, task, "Đã nhận việc: MUG-XYZ1"))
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
		work = self.as_user(SELLER_A, my_work.get_my_work)["tasks"]
		self.assertNotIn(task, [r["reference_name"] for r in work])
		bell = self.as_user(SELLER_A, notifications.unread)
		self.assertFalse([i for i in bell["items"] if i["document_type"] == TASK])
		self.assertEqual(self.as_user(SELLER_A, notifications.boot_count, SELLER_A), 0)

	def test_a_creative_lead_who_may_not_read_the_task_hears_nothing_of_its_submission(self):
		self.store("XYZ", CHANNEL_B)
		task = self.new(user=LEAD, design_store="XYZ", designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		# The seller of another store stands for a Creative Lead the store's read rules keep away.
		with patch(f"{NOTICE}.get_users_with_role", return_value=[SELLER_A, LEAD]):
			self.as_user(DRAWER, design_task.submit, task, "in_progress", LINK)
		self.assertEqual(self.bells(SELLER_A, task), [])
		self.assertEqual(self.bells(LEAD, task), ["Đã nhận việc: MUG-XYZ1", "Chờ duyệt: MUG-XYZ1"])
