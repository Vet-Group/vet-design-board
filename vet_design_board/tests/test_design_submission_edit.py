"""The designer changing the round waiting for a decision ("Sửa kết quả"): who may, what an edit writes (the round, its
edit count, the history), the undo that puts removed images back, and that a decision names the edit it saw."""

import frappe

from vet_design_board import design_task
from vet_design_board.design_board_setup import ROUND, TASK
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import DRAWER, SELLER_A, picture, private_upload
from vet_design_board.tests.test_design_task_flow import DRAWER_2, LINK, TaskCase

OTHER_LINK = "https://example.test/result-2"


class EditCase(TaskCase):
	def upload(self, data: bytes, user=DRAWER):
		return self.as_user(user, self.private_file, data)

	def handed_in(self, *files, **brief) -> str:
		task = self.new(**{"designer": DRAWER, **brief})["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(
			DRAWER,
			design_task.submit,
			task,
			"in_progress",
			result_links=LINK,
			result_files=[f.name for f in files],
		)
		return task

	def edit(
		self, task: str, files: list[str], seen_edits: int = 0, user=DRAWER, links: str = LINK, **kwargs
	):
		return self.as_user(
			user,
			design_task.edit_submission,
			task,
			1,
			seen_edits,
			result_links=links,
			result_files=files,
			**kwargs,
		)

	def round(self, task: str) -> frappe._dict:
		return frappe.db.get_value(
			ROUND,
			{"parent": task, "parenttype": TASK, "round_no": 1},
			["result_links", "result_files", "edits", "edited_at", "file_check", "decision"],
			as_dict=True,
		)

	def url(self, file) -> str:
		return frappe.db.get_value("File", file.name, "file_url")


class TestEdit(EditCase):
	def test_the_designer_adds_removes_and_replaces_images_and_takes_it_back(self):
		a, b, c = (self.upload(data) for data in (b"image a", b"image b", b"image c"))
		task = self.handed_in(a, b)
		frappe.db.set_value(ROUND, {"parent": task, "round_no": 1}, "file_check", "[]")
		# b's slot takes c: one image out, one in, and new links.
		self.assertEqual(
			self.edit(task, [self.url(a), c.name], links=OTHER_LINK, note="Đổi nền"),
			{"status": "submitted", "edits": 1},
		)
		row = self.round(task)
		self.assertEqual(row.result_files, f"{self.url(a)}\n{self.url(c)}")
		self.assertEqual((row.result_links, row.edits, row.file_check), (OTHER_LINK, 1, None))
		self.assertTrue(row.edited_at)
		doc = frappe.get_doc(TASK, task)
		self.assertEqual((doc.status, doc.rounds_count), ("submitted", 1))
		self.assertEqual(
			(doc.events[-1].event, doc.events[-1].note),
			("submission_edited", "Lần 1: Thêm 1 ảnh · Gỡ 1 ảnh · Đổi link"),
		)
		self.assertEqual([e.idx for e in doc.events], list(range(1, doc.events_count + 1)))
		self.assertEqual(frappe.db.get_value("File", c.name, "attached_to_name"), task)
		# The image taken out keeps its File on the task, neither a result nor a brief image.
		self.assertEqual(
			frappe.db.get_value("File", b.name, ["attached_to_name", "attached_to_field"]),
			(task, design_task.REMOVED_RESULT),
		)
		sheet = self.as_user(SELLER_A, design_board.task, task)
		self.assertEqual(sheet["reference_files"], [])
		self.assertEqual((sheet["rounds"][0]["edits"], sheet["comments"][-1]["body"]), (1, "Đổi nền"))
		# The undo sends the round as it was, against the edit it made.
		self.edit(task, [self.url(a), self.url(b)], seen_edits=1)
		row = self.round(task)
		self.assertEqual(
			(row.result_files, row.result_links, row.edits), (f"{self.url(a)}\n{self.url(b)}", LINK, 2)
		)
		self.assertFalse(frappe.db.get_value("File", b.name, "attached_to_field"))
		self.assertEqual(frappe.db.get_value("File", c.name, "attached_to_field"), design_task.REMOVED_RESULT)

	def test_the_round_keeps_its_lists_from_just_before_the_latest_edit(self):
		a, b, c = (self.upload(data) for data in (b"image a", b"image b", b"image c"))
		task = self.handed_in(a, b)

		def previous():
			return tuple(
				frappe.db.get_value(
					ROUND, {"parent": task, "round_no": 1}, ["previous_links", "previous_files"]
				)
			)

		self.assertEqual(previous(), (None, None))
		self.edit(task, [self.url(a), c.name], links=OTHER_LINK)
		self.assertEqual(previous(), (LINK, f"{self.url(a)}\n{self.url(b)}"))
		self.edit(task, [self.url(c)], seen_edits=1, links=OTHER_LINK)
		self.assertEqual(previous(), (OTHER_LINK, f"{self.url(a)}\n{self.url(c)}"))
		sheet = self.as_user(SELLER_A, design_board.task, task)
		self.assertEqual(
			(sheet["rounds"][0]["previous_links"], sheet["rounds"][0]["previous_files"]), previous()
		)

	def test_an_edit_that_changes_nothing_writes_nothing(self):
		a = self.upload(b"image a")
		task = self.handed_in(a)
		events = frappe.db.get_value(TASK, task, "events_count")
		# The count it answers is the one sent: nothing to take back.
		self.assertEqual(self.edit(task, [self.url(a)]), {"status": "submitted", "edits": 0})
		self.assertEqual(
			(self.round(task).edits, frappe.db.get_value(TASK, task, "events_count")), (0, events)
		)

	def test_a_brief_image_of_the_same_content_stays_a_brief_image_when_the_result_leaves(self):
		brief = self.upload(b"same picture", user=SELLER_A)
		mine = self.upload(b"same picture")
		# The File of the same content shares the URL of the first one.
		self.assertEqual(self.url(brief), self.url(mine))
		task = self.handed_in(mine, reference_files=[brief.name])
		self.edit(task, [])
		self.assertFalse(frappe.db.get_value("File", brief.name, "attached_to_field"))
		self.assertEqual(
			frappe.db.get_value("File", mine.name, "attached_to_field"), design_task.REMOVED_RESULT
		)
		self.assertEqual(
			self.as_user(SELLER_A, design_board.task, task)["reference_files"], [self.url(brief)]
		)

	def test_the_person_who_asked_hears_of_an_edit(self):
		task = self.handed_in(self.upload(b"image a"))
		self.edit(task, [], links=OTHER_LINK)
		subjects = frappe.get_all(
			"Notification Log",
			filters={"for_user": SELLER_A, "document_type": TASK, "document_name": task},
			pluck="subject",
		)
		self.assertIn(f"Kết quả đã sửa: {frappe.db.get_value(TASK, task, 'sku')}", subjects)

	def test_an_edit_keeps_a_link_or_an_image_and_the_most_images_of_a_round(self):
		a = self.upload(b"image a")
		task = self.handed_in(a)
		with self.assertRaisesRegex(frappe.ValidationError, "ít nhất một link"):
			self.edit(task, [], links="")
		many = [self.upload(f"image {n}".encode()).name for n in range(design_task.MAX_FILES)]
		with self.assertRaisesRegex(frappe.ValidationError, "tối đa"):
			self.edit(task, [self.url(a), *many])
		self.assertEqual(self.round(task).edits, 0)

	def test_only_the_designer_of_the_task_edits(self):
		task = self.handed_in(self.upload(b"image a"))
		for user in (DRAWER_2, SELLER_A):
			with self.subTest(user=user), self.assertRaises(frappe.PermissionError):
				self.edit(task, [], user=user, links=OTHER_LINK)
		self.assertEqual(self.round(task).edits, 0)

	def test_a_decided_round_is_not_edited(self):
		task = self.handed_in(self.upload(b"image a"))
		self.as_user(SELLER_A, design_task.approve, task, 1, 0)
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.edit(task, [], links=OTHER_LINK)
		returned = self.handed_in(self.upload(b"image b"))
		self.as_user(SELLER_A, design_task.return_, returned, 1, "Chữ mờ", 0)
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.edit(returned, [], links=OTHER_LINK)
		self.assertEqual((self.round(task).edits, self.round(returned).edits), (0, 0))

	def test_an_edit_of_an_older_edit_is_refused(self):
		task = self.handed_in(self.upload(b"image a"))
		self.edit(task, [], links=OTHER_LINK)
		with self.assertRaisesRegex(frappe.ValidationError, "đổi trạng thái"):
			self.edit(task, [], links="https://example.test/other")
		self.assertEqual((self.round(task).result_links, self.round(task).edits), (OTHER_LINK, 1))

	def test_only_the_rounds_images_and_own_fresh_uploads_are_taken(self):
		a = self.upload(b"image a")
		task = self.handed_in(a)
		other = self.handed_in(self.upload(b"image of another task"))
		brief = self.upload(b"brief image", user=SELLER_A)
		self.new(reference_files=[brief.name])
		foreign = [
			self.round(other).result_files,  # a result of another task
			self.url(brief),  # a brief image of a task
			self.upload(b"seller upload", user=SELLER_A).name,  # somebody else's upload
			"/private/files/made-up.png",
		]
		for value in foreign:
			with self.subTest(value=value), self.assertRaises(frappe.ValidationError):
				self.edit(task, [self.url(a), value])
		self.assertEqual(self.round(task).edits, 0)


class TestDecisionOnAnEdit(EditCase):
	def test_a_decision_names_the_edit_the_person_saw(self):
		task = self.handed_in(self.upload(b"image a"))
		self.edit(task, [], links=OTHER_LINK)
		for decide in (
			lambda: design_task.approve(task, 1),
			lambda: design_task.return_(task, 1, "Chữ mờ", 0),
		):
			with self.assertRaisesRegex(frappe.ValidationError, "Designer vừa sửa kết quả"):
				self.as_user(SELLER_A, decide)
		self.assertEqual(
			(frappe.db.get_value(TASK, task, "status"), self.round(task).decision), ("submitted", None)
		)
		self.assertEqual(self.as_user(SELLER_A, design_task.approve, task, 1, 1), "done")
		self.assertEqual(self.round(task).decision, "approved")

	def test_a_decision_that_lost_the_race_to_an_edit_says_the_round_was_edited(self):
		task = self.handed_in(self.upload(b"image a"))
		# The edit lands between the decision's check and its write.
		frappe.db.set_value(ROUND, {"parent": task, "round_no": 1}, "edits", 1)
		with self.assertRaisesRegex(frappe.ValidationError, "Designer vừa sửa kết quả"):
			self.as_user(SELLER_A, design_task._decide, task, 1, "approved", edits=0)
		self.assertIsNone(self.round(task).decision)

	def test_the_board_card_carries_the_edit_count_of_the_round_it_waits_on(self):
		task = self.handed_in(self.upload(b"image a"))
		self.edit(task, [], links=OTHER_LINK)
		cards = self.as_user(SELLER_A, design_board.changed, [task])["cards"]
		self.assertEqual(cards[task]["last_edits"], 1)

	def test_the_sheet_offers_the_edit_to_the_designer_of_a_round_waiting_for_a_decision(self):
		task = self.handed_in(self.upload(b"image a"))

		def edit_reason(user):
			return self.as_user(user, design_board.task, task)["actions"]["edit_submission"]["reason"]

		self.assertIsNone(edit_reason(DRAWER))
		self.assertEqual(edit_reason(DRAWER_2), "Chỉ designer của task mới sửa kết quả được.")
		self.assertEqual(edit_reason(SELLER_A), design_board.NO_RIGHT)
		self.as_user(SELLER_A, design_task.approve, task, 1)
		self.assertEqual(edit_reason(DRAWER), design_board.NOT_NOW)

	def test_the_mockups_of_the_round_stay_and_count_among_its_files(self):
		mockups = [self.as_user(DRAWER, private_upload, picture()) for _ in range(design_task.MAX_FILES - 1)]
		first, second, third = (self.upload(data) for data in (b"image a", b"image b", b"image c"))
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(
			DRAWER,
			design_task.submit,
			task,
			"in_progress",
			result_files=[first.name],
			mockups=[file.name for file in mockups],
		)
		kept = "\n".join(file.file_url for file in mockups)

		def assert_round(result) -> None:
			row = frappe.db.get_value(
				ROUND, {"parent": task, "round_no": 1}, ["result_files", "mockup_files"], as_dict=True
			)
			self.assertEqual((row.result_files, row.mockup_files), (self.url(result), kept))

		with self.assertRaisesRegex(frappe.ValidationError, "tính cả mockup"):
			self.edit(task, [self.url(first), second.name], links=None)
		assert_round(first)
		self.assertEqual(self.edit(task, [third.name], links=None)["edits"], 1)
		assert_round(third)
		# The undo puts the first list back; it cannot bring both lists.
		with self.assertRaisesRegex(frappe.ValidationError, "tính cả mockup"):
			self.edit(task, [self.url(first), self.url(third)], seen_edits=1, links=None)
		self.assertEqual(self.edit(task, [self.url(first)], seen_edits=1, links=None)["edits"], 2)
		assert_round(first)
		self.assertEqual(self.field(task, "has_mockup"), 1)

	def test_a_picture_of_the_mockups_never_becomes_a_result_by_an_edit(self):
		data = picture()
		mockup, again = (self.as_user(DRAWER, private_upload, data) for _ in range(2))
		result, other = self.upload(b"image a"), self.upload(b"image b")
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(
			DRAWER,
			design_task.submit,
			task,
			"in_progress",
			result_files=[result.name],
			mockups=[mockup.name],
		)
		with self.assertRaisesRegex(frappe.ValidationError, "không vừa là"):
			self.edit(task, [self.url(result), again.name], links=None)
		self.assertFalse(frappe.db.get_value("File", again.name, "attached_to_name"))
		self.assertEqual(
			frappe.db.get_value(ROUND, {"parent": task, "round_no": 1}, ["result_files", "edits"]),
			(self.url(result), 0),
		)
		# Taken out of an earlier round as a result, sent as the mockup of the next: it cannot be put back there.
		third = self.new(designer=DRAWER)["task"]
		data = picture()
		first, second = (self.as_user(DRAWER, private_upload, data) for _ in range(2))
		self.as_user(DRAWER, design_task.claim, third, "todo")
		self.as_user(DRAWER, design_task.submit, third, "in_progress", result_files=[first.name, other.name])
		self.edit(third, [self.url(other)], links=None)
		self.as_user(DRAWER, design_task.recall_submission, third, 1, 1)
		self.as_user(
			DRAWER, design_task.submit, third, "in_progress", result_links=LINK, mockups=[second.name]
		)
		with self.assertRaisesRegex(frappe.ValidationError, "không vừa là"):
			self.as_user(
				DRAWER,
				design_task.edit_submission,
				third,
				2,
				0,
				result_links=LINK,
				result_files=[self.url(first)],
			)
		self.assertEqual(
			frappe.db.get_value("File", first.name, "attached_to_field"), design_task.REMOVED_RESULT
		)
