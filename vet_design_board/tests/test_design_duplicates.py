"""The warning of likely duplicate briefs: the recent tasks of the same store and category (and theme, when one is
typed) a seller sees while filling in a new brief, for the stores they may see only."""

from datetime import timedelta

import frappe
from frappe.utils import now_datetime

from vet_design_board import design_task
from vet_design_board.design_board_setup import TASK
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import CHANNEL_B, DRAWER, LEAD_SELLER, SELLER_A, SELLER_B
from vet_design_board.tests.test_design_task_flow import TaskCase


class TestDuplicates(TaskCase):
	def look(self, theme=None, *, user=SELLER_A, store="ABC", category=None):
		return self.as_user(
			user, design_board.duplicates, store, self.mug if category is None else category, theme
		)

	def names(self, theme=None, **kwargs) -> list[str]:
		return [row["name"] for row in self.look(theme, **kwargs)]

	def age(self, task: str, days: int) -> None:
		frappe.db.set_value(
			TASK, task, "creation", now_datetime() - timedelta(days=days), update_modified=False
		)

	def test_a_task_of_the_same_store_category_and_theme_is_found_with_what_the_card_shows(self):
		task = self.new(theme="Mèo đen", designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		(row,) = self.look("Mèo đen")
		self.assertEqual(row["name"], task)
		self.assertEqual(row["theme"], "Mèo đen")
		self.assertEqual(row["status"], "in_progress")
		self.assertEqual(row["sku"], self.field(task, "sku"))
		self.assertEqual(row["designer_name"], frappe.db.get_value("User", DRAWER, "full_name") or DRAWER)
		self.assertEqual(row["creation"], self.field(task, "creation"))
		self.assertEqual(set(row), {"name", "sku", "theme", "status", "designer_name", "creation"})

	def test_a_task_without_a_designer_has_no_designer_name(self):
		self.new(theme="Cats")
		self.assertIsNone(self.look("Cats")[0]["designer_name"])

	def test_the_theme_matches_without_case_or_marks_in_either_direction(self):
		short = self.new(theme="Mèo")["task"]
		long = self.new(theme="Đại chiến MÈO đen")["task"]
		self.age(short, 2)
		self.age(long, 1)
		self.new(theme="Chó vàng")
		self.assertEqual(self.names("MEO"), [long, short])
		self.assertEqual(self.names("đại chiến meo ĐEN"), [long, short])
		self.assertEqual(self.names("dai chien"), [long])
		# The typed theme holds the theme of a task.
		self.assertEqual(self.names("Bé mèo dễ thương"), [short])

	def test_themes_that_share_most_of_their_words_match_in_any_order(self):
		noel = self.new(theme="Mèo cam Giáng sinh")["task"]
		self.new(theme="Chó vàng Giáng sinh vui")
		self.assertEqual(self.names("giáng sinh, MÈO đen"), [noel])
		self.assertEqual(self.names("Mèo"), [noel])

	def test_without_a_theme_the_newest_tasks_of_the_store_and_category_are_listed_up_to_five(self):
		tasks = [self.new(theme=f"Theme {n}")["task"] for n in range(6)]
		for days, task in enumerate(tasks):
			self.age(task, 6 - days)
		self.new(category=self.tee)
		self.assertEqual(self.names(), list(reversed(tasks))[: design_board.DUPLICATE_LIMIT])
		self.assertEqual(self.names("   "), self.names())

	def test_a_theme_keeps_only_tasks_that_have_one(self):
		self.new()
		self.assertEqual(self.names("Cats"), [])

	def test_a_task_of_another_store_or_category_is_not_found(self):
		self.store("XYZ", CHANNEL_B)
		other = self.new(theme="Cats", user=LEAD_SELLER, design_store="XYZ")["task"]
		self.new(theme="Cats", category=self.tee)
		self.assertEqual(self.names("Cats"), [])
		self.assertEqual(self.names("Cats", store="XYZ", user=SELLER_B), [other])

	def test_a_voided_task_is_left_out(self):
		task = self.new(theme="Cats")["task"]
		self.as_user(SELLER_A, design_task.void, task, "todo", "Khách huỷ")
		self.assertEqual(self.names("Cats"), [])

	def test_a_task_taken_over_from_lark_is_left_out(self):
		frappe.db.set_value(TASK, self.legacy_task(), {"category": self.mug, "theme": "Cats"})
		self.assertEqual(self.names("Cats"), [])

	def test_a_task_older_than_the_window_is_left_out(self):
		old, recent = self.new(theme="Cats")["task"], self.new(theme="Cats")["task"]
		self.age(old, design_board.DUPLICATE_DAYS + 1)
		self.age(recent, design_board.DUPLICATE_DAYS - 1)
		self.assertEqual(self.names("Cats"), [recent])
		self.assertEqual(self.names(), [recent])

	def test_a_store_the_person_may_not_see_answers_as_one_that_does_not_exist(self):
		self.new(theme="Cats")
		self.assertRaises(frappe.PermissionError, self.look, "Cats", user=SELLER_B)
		self.assertRaises(frappe.PermissionError, self.look, "Cats", user=SELLER_B, store="NOPE")
		self.assertRaises(frappe.PermissionError, self.look, "Cats", store="NOPE")

	def test_only_a_person_who_may_create_a_task_asks(self):
		self.new(theme="Cats")
		self.assertRaises(frappe.PermissionError, self.look, "Cats", user=DRAWER)

	def test_what_is_sent_must_be_text(self):
		for store, category, theme in (
			(["ABC"], self.mug, None),
			("ABC", None, None),
			("ABC", self.mug, 7),
			("ABC", self.mug, ["Cats"]),
		):
			with self.subTest(store=store, category=category, theme=theme):
				self.assertRaises(  # the endpoint's type hints refuse it before the call
					frappe.FrappeTypeError,
					self.as_user,
					SELLER_A,
					design_board.duplicates,
					store,
					category,
					theme,
				)

	def test_a_category_that_does_not_exist_finds_nothing(self):
		self.new(theme="Cats")
		self.assertEqual(self.names("Cats", category="NOPE"), [])
