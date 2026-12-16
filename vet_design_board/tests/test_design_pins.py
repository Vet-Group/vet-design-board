"""Pins on the images of a round: who may add and delete them and when, what a pin must be, and how the sheet of the
task shows them."""

import frappe
from frappe.exceptions import FrappeTypeError

from vet_design_board import design_pins, design_task
from vet_design_board.design_board_setup import PIN, TASK
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import DRAWER, LEAD_SELLER, SELLER_A
from vet_design_board.tests.test_design_task_flow import LINK, SELLER_DRAWER, TaskCase, file_bytes


class TestDesignPins(TaskCase):
	def setUp(self):
		super().setUp()
		self.task, self.image, self.text = self.handed_in()

	def handed_in(self, drawer=DRAWER) -> tuple[str, str, str]:
		"""A task whose first round hands in a link, an image and a PDF; the URLs of both files. Each file has
		content of its own, as a File with the content of another shares its URL."""
		task = self.new(designer=drawer)["task"]
		image = self.as_user(drawer, self.private_file, frappe.generate_hash().encode())
		text = self.as_user(drawer, self.text_file)
		self.as_user(drawer, design_task.claim, task, "todo")
		self.as_user(
			drawer, design_task.submit, task, "in_progress", LINK, result_files=[image.name, text.name]
		)
		return task, image.file_url, text.file_url

	def text_file(self):
		return frappe.get_doc(
			{
				"doctype": "File",
				"file_name": "notes.pdf",
				"content": file_bytes("notes.pdf"),
				"is_private": 1,
			}
		).insert(ignore_permissions=True)

	def pin(self, user=SELLER_A, task=None, round_no=1, file_url=None, x=0.25, y=0.5, note="Chữ lệch"):
		return self.as_user(
			user, design_pins.add_pin, task or self.task, round_no, file_url or self.image, x, y, note
		)

	def test_a_reviewer_pins_the_latest_round_and_everyone_reading_the_task_sees_it(self):
		self.pin(x=0.123456, y="0.9")
		self.pin(user=LEAD_SELLER, note="Màu nhạt")
		sheet = self.as_user(SELLER_A, design_board.task, self.task)
		pins = sheet["rounds"][0]["pins"]
		self.assertEqual([p["note"] for p in pins], ["Chữ lệch", "Màu nhạt"])
		first = pins[0]
		self.assertEqual((first["x"], first["y"], first["file_url"]), (0.1235, 0.9, self.image))
		self.assertEqual((first["author"], first["mine"]), (SELLER_A, 1))
		self.assertEqual(first["author_name"], frappe.db.get_value("User", SELLER_A, "full_name"))
		self.assertEqual(pins[1]["mine"], 0)
		seen = self.as_user(DRAWER, design_board.task, self.task)["rounds"][0]["pins"]
		self.assertEqual([p["mine"] for p in seen], [0, 0])

	def test_a_pin_is_a_short_note_on_a_point_of_an_image_of_the_round(self):
		for bad in (-0.1, 1.1, "nan", "inf"):
			with self.subTest(x=bad), self.assertRaises(frappe.ValidationError):
				self.pin(x=bad)
		for note in ("", "   ", "x" * 501):
			with self.subTest(note=note), self.assertRaises(frappe.ValidationError):
				self.pin(note=note)
		_other, elsewhere, _text = self.handed_in()
		for url in (elsewhere, LINK, self.text):
			with self.subTest(url=url), self.assertRaises(frappe.ValidationError):
				self.pin(file_url=url)
		# Frappe refuses a value of the wrong type from the type hints, before the method runs.
		for given in ({"x": "abc"}, {"x": None}, {"note": None}, {"file_url": ["x"]}):
			with self.subTest(given=given), self.assertRaises(FrappeTypeError):
				self.pin(**given)
		self.pin(note="x" * 500)
		# HTML is sanitized, and the limit is on the note as typed, not on the longer sanitized text.
		typed = "<b onclick='go()'>Đậm</b><script>alert(1)</script>" + "&" * 450
		stored = frappe.db.get_value(PIN, self.pin(note=typed), "note")
		self.assertEqual(stored, design_task._clean(typed))
		self.assertIn("Đậm", stored)
		for unsafe in ("onclick", "<script"):
			self.assertNotIn(unsafe, stored)
		self.assertGreater(len(stored), design_pins.MAX_NOTE)
		for _n in range(design_pins.MAX_PINS - 2):
			self.pin()
		with self.assertRaises(frappe.ValidationError):
			self.pin()
		self.assertEqual(frappe.db.count(PIN, {"task": self.task}), design_pins.MAX_PINS)

	def test_only_who_may_decide_the_round_pins_it_and_only_while_it_waits(self):
		with self.assertRaises(frappe.PermissionError):
			self.pin(user=DRAWER)
		own, image, _text = self.handed_in(drawer=SELLER_DRAWER)
		with self.assertRaisesRegex(frappe.ValidationError, "Không tự ghim"):
			self.pin(user=SELLER_DRAWER, task=own, file_url=image)
		mine = self.pin()
		self.as_user(SELLER_A, design_task.return_, self.task, 1, "Sửa chữ")
		with self.assertRaises(frappe.ValidationError):
			self.pin()
		with self.assertRaises(frappe.ValidationError):
			self.as_user(SELLER_A, design_pins.remove_pin, self.task, mine)
		approved, image, _text = self.handed_in()
		kept = self.pin(task=approved, file_url=image)
		self.as_user(SELLER_A, design_task.approve, approved, 1)
		with self.assertRaises(frappe.ValidationError):
			self.as_user(SELLER_A, design_pins.remove_pin, approved, kept)
		self.assertTrue(frappe.db.exists(PIN, kept))
		again = self.as_user(DRAWER, self.private_file, b"round 2")
		self.as_user(DRAWER, design_task.submit, self.task, "returned", result_files=[again.name])
		with self.assertRaises(frappe.ValidationError):
			self.pin(round_no=1)
		self.pin(round_no=2, file_url=again.file_url)
		rounds = self.as_user(SELLER_A, design_board.task, self.task)["rounds"]
		self.assertEqual([len(r["pins"]) for r in rounds], [1, 1])
		legacy = self.legacy_task("submitted")
		with self.assertRaisesRegex(frappe.ValidationError, design_task.READ_ONLY):
			self.pin(task=legacy)

	def test_a_person_deletes_only_their_own_pins(self):
		mine, theirs = self.pin(), self.pin(user=LEAD_SELLER)
		with self.assertRaises(frappe.PermissionError):
			self.as_user(SELLER_A, design_pins.remove_pin, self.task, theirs)
		with self.assertRaises(frappe.PermissionError):
			self.as_user(SELLER_A, design_pins.remove_pin, self.task, "no-such-pin")
		# A pin is deleted through its own task only, even by its author.
		other, image, _text = self.handed_in()
		elsewhere = self.pin(task=other, file_url=image)
		with self.assertRaises(frappe.PermissionError):
			self.as_user(SELLER_A, design_pins.remove_pin, self.task, elsewhere)
		self.assertTrue(frappe.db.exists(PIN, elsewhere))
		self.as_user(SELLER_A, design_pins.remove_pin, self.task, mine)
		self.assertEqual(frappe.get_all(PIN, filters={"task": self.task}, pluck="name"), [theirs])

	def test_the_designer_ticks_the_pins_they_fixed_when_handing_the_next_round_in(self):
		fixed, missed = self.pin(), self.pin(note="Màu nhạt")
		self.as_user(SELLER_A, design_task.return_, self.task, 1, "Sửa chữ")
		again = self.as_user(DRAWER, self.private_file, b"round 2")
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi"):
			self.as_user(
				DRAWER, design_task.submit, self.task, "returned", LINK, fixed_pins=[fixed, "no-such-pin"]
			)
		with self.assertRaisesRegex(frappe.ValidationError, "không hợp lệ"):
			self.as_user(DRAWER, design_task.submit, self.task, "returned", LINK, fixed_pins="not json")
		self.as_user(
			DRAWER,
			design_task.submit,
			self.task,
			"returned",
			result_files=[again.name],
			fixed_pins=f'["{fixed}"]',
		)
		pins = self.as_user(SELLER_A, design_board.task, self.task)["rounds"][0]["pins"]
		self.assertTrue(pins[0]["resolved_at"])
		self.assertIsNone(pins[1]["resolved_at"])
		# Taken back and handed in again: the latest round with pins is still the first, and the new choice holds.
		self.as_user(DRAWER, design_task.recall_submission, self.task, 2, 0)
		self.as_user(DRAWER, design_task.submit, self.task, "in_progress", LINK, fixed_pins=[missed])
		marked = dict(
			frappe.get_all(PIN, filters={"task": self.task}, fields=["name", "resolved_at"], as_list=True)
		)
		self.assertIsNone(marked[fixed])
		self.assertTrue(marked[missed])
		# A page that sends no list leaves the marks as they are.
		self.as_user(DRAWER, design_task.recall_submission, self.task, 3, 0)
		self.as_user(DRAWER, design_task.submit, self.task, "in_progress", LINK)
		self.assertTrue(frappe.db.get_value(PIN, missed, "resolved_at"))

	def test_a_recalled_round_with_pins_is_the_round_the_next_hand_in_answers(self):
		first = self.pin()
		self.as_user(SELLER_A, design_task.return_, self.task, 1, "Sửa chữ")
		again = self.as_user(DRAWER, self.private_file, b"round 2")
		self.as_user(DRAWER, design_task.submit, self.task, "returned", result_files=[again.name])
		later = self.pin(round_no=2, file_url=again.file_url, note="Lệch lề")
		self.as_user(DRAWER, design_task.recall_submission, self.task, 2, 0)
		# The newest round with pins is the recalled one: a pin of the round before it is no longer on the list.
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi"):
			self.as_user(DRAWER, design_task.submit, self.task, "in_progress", LINK, fixed_pins=[first])
		self.as_user(DRAWER, design_task.submit, self.task, "in_progress", LINK, fixed_pins=[later])
		self.assertTrue(frappe.db.get_value(PIN, later, "resolved_at"))
		self.assertIsNone(frappe.db.get_value(PIN, first, "resolved_at"))

	def test_a_pin_of_another_task_is_refused(self):
		other, image, _text = self.handed_in()
		elsewhere = self.pin(task=other, file_url=image)
		self.pin()
		self.as_user(SELLER_A, design_task.return_, self.task, 1, "Sửa chữ")
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi"):
			self.as_user(DRAWER, design_task.submit, self.task, "returned", LINK, fixed_pins=[elsewhere])
		self.assertIsNone(frappe.db.get_value(PIN, elsewhere, "resolved_at"))
		self.assertEqual(frappe.db.get_value(TASK, self.task, "status"), "returned")

	def test_the_card_counts_the_times_its_task_was_sent_back(self):
		cards = self.as_user(SELLER_A, design_board.changed, [self.task])["cards"]
		self.assertEqual(cards[self.task]["returns"], 0)
		self.as_user(SELLER_A, design_task.return_, self.task, 1, "Sửa chữ")
		self.as_user(DRAWER, design_task.submit, self.task, "returned", LINK)
		self.as_user(DRAWER, design_task.recall_submission, self.task, 2, 0)
		self.as_user(DRAWER, design_task.submit, self.task, "in_progress", LINK)
		self.as_user(SELLER_A, design_task.return_, self.task, 3, "Sửa màu")
		cards = self.as_user(SELLER_A, design_board.changed, [self.task])["cards"]
		# Two returns; the recalled round was not sent back.
		self.assertEqual(cards[self.task]["returns"], 2)

	def test_a_pin_is_written_only_through_the_board(self):
		name = self.pin()
		with self.assertRaises(frappe.PermissionError):
			frappe.get_doc(PIN, name).save(ignore_permissions=True)
		with self.assertRaises(frappe.PermissionError):
			frappe.delete_doc(PIN, name, ignore_permissions=True)
