"""The designer taking back the round waiting for a decision ("Rút kết quả về làm"): who may, from where, what it
writes (the round closed as recalled, the task in progress, the history, the bell), and that nobody decides it after."""

import frappe

from vet_design_board import design_task
from vet_design_board.design_board_setup import ROUND, TASK
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import DRAWER, SELLER_A, picture, private_upload
from vet_design_board.tests.test_design_submission_edit import OTHER_LINK, EditCase
from vet_design_board.tests.test_design_task_flow import DRAWER_2, LINK


class RecallCase(EditCase):
	def recall(self, task: str, seen_round: int = 1, seen_edits: int = 0, user=DRAWER):
		return self.as_user(user, design_task.recall_submission, task, seen_round, seen_edits)

	def full_round(self, task: str, round_no: int = 1) -> frappe._dict:
		return frappe.db.get_value(
			ROUND,
			{"parent": task, "parenttype": TASK, "round_no": round_no},
			["decision", "decided_by", "decided_at", "result_links", "edits"],
			as_dict=True,
		)


class TestRecall(RecallCase):
	def test_the_designer_takes_the_round_back_and_the_next_submit_is_round_two(self):
		task = self.handed_in(self.upload(b"image a"))
		self.assertEqual(self.recall(task), "in_progress")
		row = self.full_round(task)
		self.assertEqual((row.decision, row.decided_by, row.result_links), ("recalled", DRAWER, LINK))
		self.assertTrue(row.decided_at)
		doc = frappe.get_doc(TASK, task)
		self.assertEqual((doc.status, doc.rounds_count, doc.points), ("in_progress", 1, 0))
		self.assertEqual((doc.events[-1].event, doc.events[-1].note), ("submission_recalled", "Lần 1"))
		self.assertEqual(
			self.as_user(DRAWER, design_task.submit, task, "in_progress", result_links=OTHER_LINK),
			"submitted",
		)
		doc = frappe.get_doc(TASK, task)
		self.assertEqual([(r.round_no, r.decision) for r in doc.rounds], [(1, "recalled"), (2, None)])
		self.assertEqual(self.as_user(SELLER_A, design_task.approve, task, 2, 0), "done")

	def test_the_person_who_asked_hears_of_it(self):
		task = self.handed_in(self.upload(b"image a"))
		self.recall(task)
		subjects = frappe.get_all(
			"Notification Log",
			filters={"for_user": SELLER_A, "document_type": TASK, "document_name": task},
			pluck="subject",
		)
		self.assertIn(f"Kết quả đã rút về làm: {frappe.db.get_value(TASK, task, 'sku')}", subjects)

	def test_only_the_designer_of_the_task_recalls(self):
		task = self.handed_in(self.upload(b"image a"))
		for user in (DRAWER_2, SELLER_A):
			with self.subTest(user=user), self.assertRaises(frappe.PermissionError):
				self.recall(task, user=user)
		self.assertEqual((self.field(task, "status"), self.full_round(task).decision), ("submitted", None))

	def test_only_a_round_waiting_for_a_decision_is_recalled(self):
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.recall(task, seen_round=0)
		approved = self.handed_in(self.upload(b"image a"))
		self.as_user(SELLER_A, design_task.approve, approved, 1, 0)
		returned = self.handed_in(self.upload(b"image b"))
		self.as_user(SELLER_A, design_task.return_, returned, 1, "Chữ mờ", 0)
		for decided in (approved, returned):
			with self.subTest(task=decided), self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
				self.recall(decided)
		self.assertEqual(
			(self.full_round(approved).decision, self.full_round(returned).decision), ("approved", "returned")
		)

	def test_a_recall_of_an_older_edit_is_refused(self):
		task = self.handed_in(self.upload(b"image a"))
		self.edit(task, [], links=OTHER_LINK)
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.recall(task, seen_edits=0)
		self.assertEqual((self.field(task, "status"), self.full_round(task).decision), ("submitted", None))
		self.assertEqual(self.recall(task, seen_edits=1), "in_progress")

	def test_a_recalled_round_is_not_approved_returned_or_recalled_again(self):
		task = self.handed_in(self.upload(b"image a"))
		self.recall(task)
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.as_user(SELLER_A, design_task.approve, task, 1, 0)
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.as_user(SELLER_A, design_task.return_, task, 1, "Chữ mờ", 0)
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.recall(task)
		self.assertEqual(
			(self.field(task, "status"), self.full_round(task).decision), ("in_progress", "recalled")
		)

	def test_the_sheet_offers_the_recall_to_the_designer_of_a_round_waiting_for_a_decision(self):
		task = self.handed_in(self.upload(b"image a"))

		def reason(user):
			return self.as_user(user, design_board.task, task)["actions"]["recall_submission"]["reason"]

		self.assertIsNone(reason(DRAWER))
		self.assertEqual(reason(DRAWER_2), design_board.RECALL_NOT_DESIGNER)
		self.assertEqual(reason(SELLER_A), design_board.NO_RIGHT)
		self.recall(task)
		self.assertEqual(reason(DRAWER), design_board.NOT_NOW)

	def test_a_round_sent_again_without_a_mockup_leaves_the_task_with_none(self):
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		mockup = self.as_user(DRAWER, private_upload, picture())
		self.as_user(
			DRAWER, design_task.submit, task, "in_progress", result_links=LINK, mockups=[mockup.name]
		)
		self.assertEqual(self.field(task, "has_mockup"), 1)
		self.recall(task)
		self.as_user(DRAWER, design_task.submit, task, "in_progress", result_links=OTHER_LINK)
		self.assertEqual(self.field(task, "has_mockup"), 0)
