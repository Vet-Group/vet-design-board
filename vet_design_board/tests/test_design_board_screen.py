"""What the design board reads: each column's count is the cards it lists, page after page; a task of another store
is in no column, row or sheet; the Lark rows show apart and take no move; each move says whether the person may take
it and why not."""

import json
from datetime import date, timedelta
from unittest.mock import patch

import frappe
from frappe.utils import getdate, now_datetime
from vet_erp.contract import testing, thumbs

from vet_design_board import design_points, design_requester, design_task, task_cover
from vet_design_board.core import board_grid
from vet_design_board.design_board_setup import EVENT, SETTINGS, SKU, STORE, TASK
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import (
	CATEGORY_NAME,
	CHANNEL_B,
	DRAWER,
	LEAD,
	LEAD_SELLER,
	OUTSIDER,
	SELLER_A,
	SELLER_B,
	order_item,
	picture,
	private_upload,
)
from vet_design_board.tests.test_design_task_flow import DRAWER_2, LINK, SELLER_DRAWER, TaskCase


class BoardCase(TaskCase):
	def setUp(self):
		super().setUp()
		self.store("XYZ", CHANNEL_B)
		self.todo = self.new(designer=DRAWER)["task"]
		self.working = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, self.working, "todo")
		self.handed_in = self.submitted()
		self.done = self.done_task()
		self.returned = self.submitted()
		self.as_user(SELLER_A, design_task.return_, self.returned, 1, "Chữ chưa rõ")
		self.paused = self.new()["task"]
		self.as_user(SELLER_A, design_task.pause, self.paused, "todo", "Chờ khách")
		self.voided = self.new()["task"]
		self.as_user(SELLER_A, design_task.void, self.voided, "todo", "Khách huỷ")
		self.other = self.new(user=LEAD_SELLER, design_store="XYZ")["task"]

	def cards(self, user, filters=None) -> dict[str, list[str]]:
		"""Every card of each column, read page after page; asserts that each column's count is what it lists."""
		found = {}
		with patch.object(design_board, "PAGE", 2):
			board = self.as_user(user, design_board.board, filters)["columns"]
			for status, first in board.items():
				names = [card.name for card in first["cards"]]
				while page := self.as_user(user, design_board.column, status, filters, len(names))["cards"]:
					names += [card.name for card in page]
				self.assertEqual(first["count"], len(names), f"{user} {status}")
				self.assertEqual(len(set(names)), len(names), f"{user} {status}")
				found[status] = names
		return found


class TestColumns(BoardCase):
	def test_each_person_sees_the_tasks_of_their_stores_in_their_columns(self):
		own = {
			"todo": [self.todo],
			"in_progress": [self.working],
			"submitted": [self.handed_in],
			"returned": [self.returned],
			"done": [self.done],
			"paused": [self.paused],
		}
		self.assertEqual(self.cards(SELLER_A), own)
		self.assertEqual(self.cards(SELLER_B), {status: [] for status in own} | {"todo": [self.other]})
		for user in (LEAD, DRAWER):
			with self.subTest(user=user):
				seen = self.cards(user)
				self.assertEqual(sorted(seen["todo"]), sorted([self.todo, self.other]))
				self.assertNotIn(self.voided, [name for names in seen.values() for name in names])

	def test_a_board_read_again_keeps_the_cards_already_loaded_with_load_more(self):
		for _ in range(4):
			self.new()
		paged = self.cards(SELLER_A)["todo"]
		self.assertEqual(len(paged), 5)
		with patch.object(design_board, "PAGE", 2), patch.object(design_board, "SHOWN_MAX", 4):

			def todo(shown):
				return self.as_user(SELLER_A, design_board.board, None, shown)["columns"]["todo"]

			# The cards shown so far come back, in the order the pages gave them, with the column's full count.
			column = todo({"todo": 3})
			self.assertEqual([card.name for card in column["cards"]], paged[:3])
			self.assertEqual(column["count"], 5)
			# Never fewer than the first page, never more than the most a column keeps; as JSON too, as the page sends it.
			self.assertEqual(len(todo({"todo": 1})["cards"]), 2)
			self.assertEqual(len(todo(json.dumps({"todo": 99}))["cards"]), 4)
			# Another column keeps its first page.
			self.assertEqual(
				len(
					self.as_user(SELLER_A, design_board.board, None, {"todo": 3})["columns"]["done"]["cards"]
				),
				1,
			)
			for wrong in ({"nope": 3}, "[3]", "{"):
				with self.subTest(shown=wrong):
					self.assertRaises(
						frappe.ValidationError, self.as_user, SELLER_A, design_board.board, None, wrong
					)

	def test_the_grouped_counts_are_the_counts_of_one_read_per_column(self):
		# A done task past the days "Xong" keeps is held by no column, as a count of its own would say.
		frappe.db.set_value(
			TASK, self.done, "done_day", getdate() - timedelta(days=design_board.DONE_DAYS + 1)
		)
		newer = self.done_task()
		self.legacy_task()
		for user, filters in (
			(LEAD, None),
			(SELLER_A, None),
			(SELLER_B, None),
			(DRAWER, {"assigned": "me"}),
			(LEAD, {"status": "done"}),
			(LEAD, {"status": "todo"}),
			(LEAD, {"done_from": "2000-01-01"}),
			(LEAD, {"all_done": 1}),
			(LEAD, {"mine": 1}),
			(LEAD, {"legacy": 0}),
			(LEAD, {"legacy": 1}),
			(LEAD, {"cond": {"match": "all", "rows": [{"field": "status", "op": "is", "value": "todo"}]}}),
			(
				LEAD,
				{
					"cond": {
						"match": "any",
						"rows": [
							{"field": "status", "op": "is", "value": "todo"},
							{"field": "status", "op": "is", "value": "paused"},
						],
					}
				},
			),
			(DRAWER, {"assigned": "me_or_none"}),
		):
			with self.subTest(user=user, filters=filters):
				given = design_board._parse(filters)
				where, either = self.as_user(user, design_board._where, given)
				columns = self.as_user(user, design_board.board, filters)["columns"]
				changed = self.as_user(user, design_board.changed, [], filters)["columns"]
				for status in design_board.COLUMNS:
					expected = self.as_user(
						user, design_board._count, where + design_board._in_column(status, given), either
					)
					self.assertEqual(columns[status]["count"], expected, status)
					self.assertEqual(changed[status]["count"], expected, status)
		self.assertNotIn(self.done, self.cards(LEAD)["done"])
		self.assertIn(newer, self.cards(LEAD)["done"])

	def test_each_column_counts_its_late_tasks_as_the_overdue_filter_finds_them(self):
		yesterday = now_datetime() - timedelta(days=1)
		# A task past its deadline is late only while someone still has to work on it.
		for name in (self.todo, self.handed_in, self.done, self.paused):
			frappe.db.set_value(TASK, name, "deadline", yesterday)

		def late(user, filters=None) -> dict[str, int]:
			columns = self.as_user(user, design_board.board, filters)["columns"]
			return {status: column["late"] for status, column in columns.items()}

		none = {status: 0 for status in design_board.COLUMNS}
		self.assertEqual(late(SELLER_A), none | {"todo": 1, "submitted": 1})
		overdue = {"due": "overdue"}
		self.assertEqual(
			late(SELLER_A), {status: len(names) for status, names in self.cards(SELLER_A, overdue).items()}
		)
		# The filters of the board narrow the count, and a person counts only the tasks of their stores.
		self.assertEqual(late(SELLER_A, {"design_store": "XYZ"}), none)
		self.assertEqual(late(SELLER_A, {"q": "NO-SUCH-SKU"}), none)
		self.assertEqual(late(SELLER_B), none)
		self.assertEqual(late(SELLER_A, {"designer": DRAWER}), none | {"todo": 1, "submitted": 1})

	def test_a_done_card_leaves_the_board_after_its_window_unless_every_done_is_asked(self):
		frappe.db.set_value(
			TASK, self.done, "done_day", getdate() - timedelta(days=design_board.DONE_DAYS + 1)
		)
		self.assertEqual(self.cards(SELLER_A)["done"], [])
		self.assertEqual(self.cards(SELLER_A, {"all_done": 1})["done"], [self.done])

	def test_filters_narrow_the_columns(self):
		self.assertEqual(self.cards(SELLER_A, {"design_store": "XYZ"}), {s: [] for s in design_board.COLUMNS})
		self.assertEqual(self.cards(SELLER_A, {"designer": DRAWER_2}), {s: [] for s in design_board.COLUMNS})
		self.assertEqual(self.cards(SELLER_A, {"q": "MUG-ABC1"})["todo"], [self.todo])
		self.assertEqual(self.cards(DRAWER, {"mine": 1})["todo"], [self.todo])
		self.assertRaises(frappe.ValidationError, self.as_user, SELLER_A, design_board.board, {"nope": 1})

	def test_the_unassigned_filter_keeps_only_the_tasks_without_a_designer(self):
		frappe.db.set_value(TASK, self.paused, "designer", None)
		self.assertEqual(
			self.cards(SELLER_A, {"unassigned": 1}),
			{status: [] for status in design_board.COLUMNS} | {"paused": [self.paused]},
		)

	def test_a_card_says_when_its_task_was_last_handed_in(self):
		columns = self.as_user(SELLER_A, design_board.board)["columns"]
		handed_in = next(card for card in columns["submitted"]["cards"] if card.name == self.handed_in)
		todo = next(card for card in columns["todo"]["cards"] if card.name == self.todo)
		self.assertEqual(
			handed_in.last_submitted_at, frappe.db.get_value(TASK, self.handed_in, "last_submitted_at")
		)
		self.assertTrue(handed_in.last_submitted_at)
		self.assertIsNone(todo.last_submitted_at)

	def test_a_card_says_the_theme_it_was_asked_with(self):
		frappe.db.set_value(TASK, self.todo, "theme", "Giáng sinh mèo")
		columns = self.as_user(SELLER_A, design_board.board)["columns"]
		todo = next(card for card in columns["todo"]["cards"] if card.name == self.todo)
		self.assertEqual(todo.theme, "Giáng sinh mèo")

	def test_a_card_says_when_its_task_was_asked_for_and_taken(self):
		frappe.db.set_value(TASK, self.todo, "requested_at", "2026-12-01 09:00:00")
		columns = self.as_user(SELLER_A, design_board.board)["columns"]
		todo = next(card for card in columns["todo"]["cards"] if card.name == self.todo)
		self.assertEqual(str(todo.requested_at), "2026-12-01 09:00:00")
		self.assertIsNone(todo.started_at)
		handed_in = next(card for card in columns["submitted"]["cards"] if card.name == self.handed_in)
		self.assertTrue(handed_in.started_at)
		self.assertEqual(handed_in.started_at, frappe.db.get_value(TASK, self.handed_in, "started_at"))

	def test_changed_gives_what_the_board_would_show_with_only_the_moved_cards(self):
		board = self.as_user(SELLER_A, design_board.board)["columns"]
		answer = self.as_user(SELLER_A, design_board.changed, [self.todo, "no-such-task"])
		for status, column in board.items():
			got = answer["columns"][status]
			self.assertEqual(got["names"], [card.name for card in column["cards"]])
			self.assertEqual(
				{key: got[key] for key in ("count", "late", "late_lark")},
				{key: column[key] for key in ("count", "late", "late_lark")},
			)
		todo = next(card for card in board["todo"]["cards"] if card.name == self.todo)
		self.assertEqual(answer["cards"][self.todo].category_name, todo.category_name)
		self.assertNotIn("no-such-task", answer["cards"])
		# Only the moved tasks and the last cards of each column (two asked: two may have come in from below) are sent.
		last = {card.name for column in board.values() for card in column["cards"][-2:]}
		self.assertEqual(set(answer["cards"]), {self.todo} | last)
		# A filter that leaves the task out shows it in no column and sends no card for it.
		narrowed = self.as_user(SELLER_A, design_board.changed, [self.todo], {"status": "in_progress"})
		self.assertNotIn(self.todo, [n for column in narrowed["columns"].values() for n in column["names"]])
		self.assertNotIn(self.todo, narrowed["cards"])

	def test_changed_refuses_a_list_that_is_no_list_of_names_or_too_long(self):
		for names in ("not json", ["ok", 3], ["ok", ""], ["x" * 141], ["x"] * (design_board.CHANGED_MAX + 1)):
			with self.subTest(names=names), self.assertRaises(frappe.ValidationError):
				self.as_user(SELLER_A, design_board.changed, names)

	def test_the_board_makes_the_cards_of_all_columns_in_one_go(self):
		with patch.object(design_board, "_cards", wraps=design_board._cards) as made:
			columns = self.as_user(SELLER_A, design_board.board)["columns"]
		self.assertEqual(made.call_count, 1)
		cards = [card for column in columns.values() for card in column["cards"]]
		self.assertEqual({card.status for card in cards}, set(design_board.COLUMNS))
		for card in cards:
			for made in ("category_name", "overdue", "status_since", "sales", "cover"):
				self.assertIn(made, card)
			self.assertNotIn("cover_thumb", card)

	def test_a_card_says_since_when_its_task_stands_in_its_status(self):
		def entered(task: str, event: str):
			return frappe.get_all(
				EVENT, filters={"parent": task, "event": event}, pluck="at", order_by="at desc"
			)[0]

		def card(task: str):
			columns = self.as_user(SELLER_A, design_board.board)["columns"]
			return next(c for column in columns.values() for c in column["cards"] if c.name == task)

		self.assertEqual(card(self.todo).status_since, entered(self.todo, "created"))
		self.assertEqual(card(self.working).status_since, entered(self.working, "claimed"))
		self.assertEqual(card(self.returned).status_since, entered(self.returned, "returned"))
		self.assertEqual(card(self.paused).status_since, entered(self.paused, "paused"))
		# A change that keeps the status (priority) keeps the time the task entered it.
		self.as_user(SELLER_A, design_task.set_priority, self.todo, 2)
		self.assertEqual(card(self.todo).status_since, entered(self.todo, "created"))
		# A Lark row is history, not work waiting: no time.
		self.assertIsNone(card(self.legacy_task()).status_since)

	def test_the_lark_rows_show_after_the_boards_own_tasks_and_take_no_move(self):
		legacy = self.legacy_task()
		# Earlier than every task of the board, so only the source puts it last in its column.
		frappe.db.set_value(TASK, legacy, "deadline", "2000-01-01 09:00:00")
		self.assertEqual(self.cards(SELLER_A)["todo"], [self.todo, legacy])
		self.assertNotIn(
			legacy, [name for names in self.cards(SELLER_A, {"legacy": 0}).values() for name in names]
		)
		self.assertEqual(
			self.cards(SELLER_A, {"legacy": 1}), {s: [] for s in design_board.COLUMNS} | {"todo": [legacy]}
		)
		self.assertRaises(frappe.ValidationError, self.as_user, SELLER_A, design_board.board, {"legacy": 2})
		self.assertEqual(self.cards(SELLER_A, {"legacy": ""})["todo"], [self.todo, legacy])
		# "Xong" stays newest first whatever the source.
		done = self.legacy_task("done")
		frappe.db.set_value(TASK, self.done, "done_day", getdate() - timedelta(days=2))
		frappe.db.set_value(TASK, done, "done_day", getdate())
		self.assertEqual(self.cards(SELLER_A)["done"], [done, self.done])
		actions = self.as_user(SELLER_A, design_board.task, legacy)["actions"]
		self.assertEqual([a for a, v in actions.items() if v["allowed"]], [])
		self.assertEqual(actions["void"]["reason"], design_board.READ_ONLY)

	def test_a_late_lark_row_is_counted_apart_from_the_boards_own_late_tasks(self):
		legacy = self.legacy_task()
		yesterday = now_datetime() - timedelta(days=1)
		for name in (self.todo, legacy):
			frappe.db.set_value(TASK, name, "deadline", yesterday)

		def late(filters=None) -> tuple[int, int]:
			todo = self.as_user(SELLER_A, design_board.board, filters)["columns"]["todo"]
			return todo["late"], todo["late_lark"]

		self.assertEqual(late(), (1, 1))
		self.assertEqual(late({"legacy": 0}), (1, 0))
		self.assertEqual(late({"legacy": 1}), (0, 1))


class TestMoreFilters(BoardCase):
	def test_the_day_the_task_was_asked_for_bounds_the_columns_both_days_included(self):
		long_ago = getdate() - timedelta(days=10)
		frappe.db.set_value(TASK, self.todo, "requested_at", f"{long_ago} 09:00:00")
		before = {"to": str(long_ago)}
		self.assertEqual(self.cards(SELLER_A, before)["todo"], [self.todo])
		self.assertEqual(self.cards(SELLER_A, before)["paused"], [])
		after = {"from": str(long_ago + timedelta(days=1))}
		self.assertEqual(self.cards(SELLER_A, after)["todo"], [])
		self.assertEqual(self.cards(SELLER_A, after)["paused"], [self.paused])
		self.assertEqual(
			self.cards(SELLER_A, {"from": str(long_ago), "to": str(long_ago)})["todo"], [self.todo]
		)
		for wrong in ("2026-13-01", "yesterday", 5, "20261209", "2026W501", "9999-12-31"):
			with self.subTest(wrong=wrong):
				self.assertRaises(
					frappe.ValidationError, self.as_user, SELLER_A, design_board.board, {"from": wrong}
				)
		# The last day there is has no next day to end on: refused, not a server error.
		self.assertRaises(
			frappe.ValidationError, self.as_user, SELLER_A, design_board.board, {"to": "9999-12-31"}
		)

	def test_category_product_and_requester_narrow_the_columns(self):
		every = self.cards(LEAD)
		self.assertEqual(self.cards(LEAD, {"category": self.mug}), every)
		self.assertEqual(self.cards(LEAD, {"product": "MUG"}), every)
		self.assertEqual(self.cards(LEAD, {"product": "TEE"}), {s: [] for s in design_board.COLUMNS})
		self.assertEqual(
			self.cards(LEAD, {"requested_by": LEAD_SELLER}),
			{s: [] for s in design_board.COLUMNS} | {"todo": [self.other]},
		)
		self.assertNotIn(self.other, self.cards(LEAD, {"requested_by": SELLER_A})["todo"])

	def test_the_theme_is_found_by_any_part_of_it_and_its_wildcards_are_plain_text(self):
		frappe.db.set_value(TASK, self.todo, "theme", "Giáng sinh 50% off")
		self.assertEqual(self.cards(SELLER_A, {"theme": "sinh 50%"})["todo"], [self.todo])
		self.assertEqual(self.cards(SELLER_A, {"theme": "%"})["todo"], [self.todo])
		self.assertEqual(self.cards(SELLER_A, {"theme": "_"})["todo"], [])
		self.assertEqual(self.cards(SELLER_A, {"theme": "tết"})["todo"], [])

	def test_the_search_boxes_suggest_what_the_text_finds_under_the_other_filters(self):
		frappe.db.set_value(TASK, self.todo, "theme", "Giáng sinh mèo")
		frappe.db.set_value(TASK, self.paused, "theme", "Giáng sinh mèo")
		frappe.db.set_value(TASK, self.working, "theme", "Giáng sinh chó")
		frappe.db.set_value(TASK, self.other, "theme", "Giáng sinh XYZ")

		def suggest(field, filters):
			return self.as_user(SELLER_A, design_board.suggest, field, filters)

		self.assertEqual(
			suggest("theme", {"theme": "sinh"}),
			[{"theme": "Giáng sinh mèo", "count": 2}, {"theme": "Giáng sinh chó", "count": 1}],
		)
		# The other filters narrow it, and a task of a store the person does not see is never offered.
		self.assertEqual(
			suggest("theme", {"theme": "sinh", "status": "paused"}), [{"theme": "Giáng sinh mèo", "count": 1}]
		)
		self.assertEqual(suggest("theme", {"theme": "  "}), [])
		# Under a free filter too, an "any" group included.
		either = {
			"match": "any",
			"rows": [{"field": "status", "op": "is", "value": s} for s in ("paused", "todo")],
		}
		self.assertEqual(
			suggest("theme", {"theme": "sinh", "cond": either}), [{"theme": "Giáng sinh mèo", "count": 2}]
		)
		# A count is the cards a pick shows: a task done before the done column's days only with `all_done`.
		frappe.db.set_value(TASK, self.done, "theme", "Giáng sinh mèo")
		frappe.db.set_value(
			TASK, self.done, "done_day", getdate() - timedelta(days=design_board.DONE_DAYS + 1)
		)
		self.assertEqual(suggest("theme", {"theme": "mèo"}), [{"theme": "Giáng sinh mèo", "count": 2}])
		self.assertEqual(
			suggest("theme", {"theme": "mèo", "all_done": 1}), [{"theme": "Giáng sinh mèo", "count": 3}]
		)
		sku = frappe.db.get_value(TASK, self.todo, "sku")
		found = suggest("q", {"q": sku})
		self.assertEqual([row["name"] for row in found], [self.todo])
		self.assertEqual(found[0]["theme"], "Giáng sinh mèo")
		self.assertRaises(frappe.ValidationError, suggest, "designer", {"designer": DRAWER})
		self.assertRaises(frappe.ValidationError, suggest, "theme", {"nope": 1})

	def test_the_options_offer_the_products_and_the_requesters_of_the_tasks_seen(self):
		options = self.as_user(LEAD, design_board.options)
		self.assertIn("MUG", [p.name for p in options["products"]])
		self.assertEqual(sorted(r.name for r in options["requesters"]), sorted({SELLER_A, LEAD_SELLER}))
		seller = self.as_user(SELLER_A, design_board.options)
		self.assertNotIn(LEAD_SELLER, [r.name for r in seller["requesters"]])

	def test_the_saved_views_of_the_board_are_behind_the_board_gate(self):
		self.as_user(SELLER_A, design_board.require_read)
		self.assertRaises(frappe.PermissionError, self.as_user, OUTSIDER, design_board.require_read)

	def test_the_creative_lead_may_set_the_company_default_of_the_board_and_a_seller_may_not(self):
		from vet_erp.contract.testing import saved_views

		self.assertTrue(self.as_user(LEAD, saved_views, "design_board")["can_share"])
		self.assertFalse(self.as_user(SELLER_A, saved_views, "design_board")["can_share"])


class TestFreeFilter(BoardCase):
	"""The free filter (`cond`): conditions joined by all or any of them, on top of the fixed filters."""

	def found(self, user, *rows, match="all", **filters) -> set[str]:
		cond = {
			"match": match,
			"rows": [dict(zip(("field", "op", "value"), row, strict=False)) for row in rows],
		}
		return {name for names in self.cards(user, {**filters, "cond": cond}).values() for name in names}

	def test_all_conditions_narrow_and_any_condition_widens(self):
		frappe.db.set_value(TASK, self.todo, "theme", "Giáng sinh")
		frappe.db.set_value(TASK, self.working, "theme", "Tết")
		xmas, tet = ("theme", "contains", "Giáng"), ("theme", "contains", "Tết")
		self.assertEqual(self.found(SELLER_A, xmas), {self.todo})
		self.assertEqual(self.found(SELLER_A, ("theme", "not_contains", "Giáng"), tet), {self.working})
		self.assertEqual(self.found(SELLER_A, xmas, tet), set())
		self.assertEqual(self.found(SELLER_A, xmas, tet, match="any"), {self.todo, self.working})
		self.assertEqual(self.found(SELLER_A, xmas, ("status", "is", "todo")), {self.todo})
		self.assertEqual(self.found(SELLER_A, xmas, ("status", "is", "paused")), set())
		self.assertEqual(
			self.found(SELLER_A, xmas, ("status", "is", "paused"), match="any"), {self.todo, self.paused}
		)
		# Next to a fixed filter, which still holds.
		self.assertEqual(self.found(SELLER_A, xmas, tet, match="any", status="todo"), {self.todo})
		self.assertEqual(self.found(SELLER_A, xmas, tet, match="any", q="NO-SUCH-SKU"), set())

	def test_the_any_group_and_the_mine_filter_both_hold(self):
		frappe.db.set_value(TASK, self.todo, "theme", "Giáng sinh")
		frappe.db.set_value(TASK, self.other, "theme", "Tết")
		xmas, tet = ("theme", "contains", "Giáng"), ("theme", "contains", "Tết")
		self.assertEqual(self.found(LEAD, xmas, tet, match="any"), {self.todo, self.other})
		# LEAD_SELLER asked for `other` and for none of the tasks of SELLER_A.
		self.assertEqual(self.found(LEAD_SELLER, xmas, tet, match="any", mine=1), {self.other})
		self.assertEqual(self.found(LEAD_SELLER, xmas, tet, match="any", mine=1, design_store="ABC"), set())

	def test_a_free_filter_reads_only_what_the_person_sees(self):
		frappe.db.set_value(TASK, self.other, "theme", "Tết")
		self.assertEqual(self.found(LEAD, ("theme", "contains", "Tết")), {self.other})
		self.assertEqual(self.found(SELLER_A, ("theme", "contains", "Tết")), set())
		self.assertEqual(
			self.found(SELLER_A, ("theme", "contains", "Tết"), ("status", "is", "todo"), match="any"),
			{self.todo},
		)

	def test_an_empty_or_filled_theme_and_a_date_are_found_by_their_day(self):
		frappe.db.set_value(TASK, self.todo, {"theme": "Tết", "deadline": "2030-05-10 09:00:00"})
		frappe.db.set_value(TASK, self.working, "deadline", "2030-05-10 23:59:00")
		frappe.db.set_value(TASK, self.handed_in, "deadline", "2030-05-11 00:00:00")
		frappe.db.set_value(TASK, self.paused, "deadline", None)
		ours = {self.todo, self.working, self.handed_in, self.paused}

		def of(*row, **kwargs):
			return self.found(SELLER_A, row, **kwargs) & ours

		self.assertEqual(of("deadline", "on", "2030-05-10"), {self.todo, self.working})
		self.assertEqual(of("deadline", "before", "2030-05-10"), set())
		self.assertEqual(of("deadline", "before", "2030-05-11"), {self.todo, self.working})
		self.assertEqual(of("deadline", "after", "2030-05-10"), {self.handed_in})
		self.assertEqual(of("deadline", "after", "2030-05-11"), set())
		self.assertEqual(of("deadline", "is_empty"), {self.paused})
		self.assertEqual(of("deadline", "is_not_empty"), {self.todo, self.working, self.handed_in})
		self.assertEqual(of("theme", "is_empty") | of("theme", "is_not_empty"), ours)
		self.assertEqual(of("theme", "is_not_empty"), {self.todo})
		# A day inside an any group keeps both its bounds.
		self.assertEqual(
			self.found(SELLER_A, ("deadline", "on", "2030-05-11"), ("theme", "is_not_empty"), match="any")
			& ours,
			{self.todo, self.handed_in},
		)
		day = str(getdate() - timedelta(days=10))
		frappe.db.set_value(TASK, self.done, "requested_at", f"{day} 09:00:00")
		self.assertEqual(
			self.found(SELLER_A, ("requested_at", "on", day)) & {self.done, self.todo}, {self.done}
		)

	def test_numbers_flags_priority_and_the_source(self):
		frappe.db.set_value(TASK, self.todo, {"quantity": 5, "priority": 2})
		frappe.db.set_value(TASK, self.working, "quantity", 9)
		frappe.db.set_value(TASK, self.done, "has_sales", 1)
		legacy = self.legacy_task()
		ours = {self.todo, self.working, self.handed_in, self.done, legacy}

		def of(*row):
			return self.found(SELLER_A, row) & ours

		self.assertEqual(of("quantity", "eq", "5"), {self.todo})
		self.assertEqual(of("quantity", "gt", "5"), {self.working})
		self.assertEqual(of("quantity", "lt", "9") & {self.todo, self.working}, {self.todo})
		self.assertIn(self.handed_in, of("rounds_count", "gt", "0"))
		self.assertNotIn(self.todo, of("rounds_count", "gt", "0"))
		self.assertEqual(of("priority", "is", "2"), {self.todo})
		self.assertNotIn(self.todo, of("priority", "is_not", "2"))
		self.assertEqual(of("has_sales", "yes"), {self.done})
		self.assertNotIn(self.done, of("has_sales", "no"))
		self.assertEqual(of("is_legacy", "yes"), {legacy})
		self.assertNotIn(legacy, of("is_legacy", "no"))
		self.assertEqual(of("work_type", "is", "design"), ours)
		self.assertEqual(of("design_store", "is_not", "XYZ"), ours)
		self.assertEqual(of("designer", "is", DRAWER) & {self.todo}, {self.todo})
		self.assertEqual(of("sku", "starts_with", frappe.db.get_value(TASK, self.todo, "sku")), {self.todo})

	def test_the_list_reads_the_same_free_filter_as_the_board(self):
		frappe.db.set_value(TASK, self.todo, "theme", "Tết")
		cond = json.dumps({"match": "any", "rows": [{"field": "theme", "op": "contains", "value": "Tết"}]})
		listed = self.as_user(SELLER_A, design_board.rows, {"cond": cond}, 0, 100)
		self.assertEqual(([row.name for row in listed["rows"]], listed["total"]), ([self.todo], 1))

	def test_a_condition_outside_the_allow_list_is_refused(self):
		def row(field="theme", op="contains", value="x"):
			return {"field": field, "op": op, "value": value}

		wrong = [
			{"match": "all", "rows": [row("name", "is", self.todo)]},
			{"match": "all", "rows": [row("legacy_data", "contains")]},
			{"match": "all", "rows": [row("theme", "like")]},
			{"match": "all", "rows": [row("status", "is", "finished")]},
			{"match": "all", "rows": [row("quantity", "eq", "1; drop")]},
			{"match": "none", "rows": [row()]},
			{"match": "all", "rows": [row()] * (design_board.free_filter.MAX_ROWS + 1)},
			{"rows": [row()]},
			"not json",
			[],
		]
		for cond in wrong:
			with self.subTest(cond=cond):
				self.assertRaises(
					frappe.ValidationError, self.as_user, SELLER_A, design_board.board, {"cond": cond}
				)
				self.assertRaises(
					frappe.ValidationError, self.as_user, SELLER_A, design_board.rows, {"cond": cond}
				)
		# Nothing set is no filter.
		for none in (None, "", {}):
			self.assertEqual(self.cards(SELLER_A, {"cond": none}), self.cards(SELLER_A))
		self.assertEqual(self.cards(SELLER_A, {"cond": {"match": "all", "rows": []}}), self.cards(SELLER_A))


class TestOptions(BoardCase):
	def test_a_store_carries_its_default_designer_and_a_store_without_one_carries_none(self):
		frappe.db.set_value(STORE, "ABC", "default_designer", DRAWER)
		for user in (LEAD, SELLER_A):
			stores = {s.name: s.default_designer for s in self.as_user(user, design_board.options)["stores"]}
			self.assertEqual(stores["ABC"], DRAWER, user)
		stores = {s.name: s.default_designer for s in self.as_user(LEAD, design_board.options)["stores"]}
		self.assertIsNone(stores["XYZ"])

	def test_the_options_say_whether_the_person_sees_any_task(self):
		self.assertTrue(self.as_user(SELLER_A, design_board.options)["has_tasks"])
		frappe.db.delete(TASK)
		self.assertFalse(self.as_user(LEAD, design_board.options)["has_tasks"])


class TestQueue(BoardCase):
	"""A designer's queue: the tasks given to the person that are not done or void (`assigned` and `open`), by deadline with
	the tasks waiting for review last (the sort `queue`)."""

	def listed(self, user, filters=None, order_by="deadline") -> list:
		return self.as_user(user, design_board.rows, filters, 0, 100, order_by)["rows"]

	def names_of(self, rows) -> list[str]:
		return [row.name for row in rows]

	def test_open_leaves_out_the_done_tasks_in_the_columns_and_the_list(self):
		every = self.cards(SELLER_A)
		self.assertEqual(self.cards(SELLER_A, {"open": 1}), every | {"done": []})
		self.assertNotIn(self.done, self.names_of(self.listed(SELLER_A, {"open": 1})))
		self.assertNotIn(self.voided, self.names_of(self.listed(SELLER_A, {"open": 1})))
		self.assertIn(self.done, self.names_of(self.listed(SELLER_A)))

	def test_assigned_me_is_the_tasks_given_to_the_person_who_reads_and_needs_no_email(self):
		own = self.cards(DRAWER, {"designer": DRAWER})
		self.assertTrue(own["todo"])
		self.assertEqual(self.cards(DRAWER, {"assigned": "me"}), own)
		# Another person is asked for their own tasks, not the first one's.
		self.assertEqual(
			self.cards(LEAD, {"assigned": "me"}), {status: [] for status in design_board.COLUMNS}
		)
		for wrong in (DRAWER, "xyz", 1):
			with self.subTest(assigned=wrong):
				self.assertRaises(
					frappe.ValidationError, self.as_user, DRAWER, design_board.board, {"assigned": wrong}
				)

	def test_assigned_me_or_none_is_the_tasks_given_to_the_person_and_those_nobody_holds(self):
		# A Lark row nobody holds cannot be claimed: it is not in the queue. One given to the person is.
		lark = self.legacy_task()
		lark_mine = self.legacy_task()
		frappe.db.set_value(TASK, lark_mine, "designer", DRAWER)
		# Compare with what each person reads anyway: the queue narrows the board, it never adds a store.
		everyone = self.listed(DRAWER)
		self.assertIn(lark, self.names_of(everyone))
		nobody = {row.name for row in everyone if not row.designer and not row.is_legacy}
		self.assertTrue(nobody)
		mine = {row.name for row in everyone if row.designer == DRAWER}
		unheld_for_lead = {row.name for row in self.listed(LEAD) if not row.designer and not row.is_legacy}
		self.assertTrue(mine)
		self.assertIn(lark_mine, mine)
		self.assertEqual({row.name for row in self.listed(DRAWER, {"assigned": "me_or_none"})}, mine | nobody)
		self.assertNotIn(lark, self.names_of(self.listed(DRAWER, {"assigned": "me_or_none"})))
		# Another person's tasks are not in it; the lead holds none, so only the unheld ones are.
		self.assertEqual({row.name for row in self.listed(LEAD, {"assigned": "me_or_none"})}, unheld_for_lead)
		queue = {"assigned": "me_or_none", "open": 1}
		self.assertEqual(
			{row.name for row in self.listed(DRAWER, queue)},
			{
				row.name
				for row in everyone
				if row.status not in ("done", "void") and row.name in mine | nobody
			},
		)
		# The board's columns say the same, and the other value stays refused for `asked`.
		# The columns hold no void task and cut the done ones to their last days, so compare with what the board shows.
		shown = {name for names in self.cards(DRAWER).values() for name in names}
		self.assertEqual(
			{name for names in self.cards(DRAWER, {"assigned": "me_or_none"}).values() for name in names},
			shown & (mine | nobody),
		)
		self.assertRaises(
			frappe.ValidationError, self.as_user, DRAWER, design_board.board, {"asked": "me_or_none"}
		)

	def test_the_queue_is_what_the_designer_has_to_work_on_and_the_free_filter_narrows_it(self):
		queue = {"assigned": "me", "open": 1}
		expected = {
			row.name
			for row in self.listed(DRAWER, {"designer": DRAWER})
			if row.status not in ("done", "void")
		}
		self.assertTrue(expected)
		self.assertEqual({row.name for row in self.listed(DRAWER, queue)}, expected)
		cond = {"match": "all", "rows": [{"field": "status", "op": "is", "value": "todo"}]}
		self.assertEqual(
			self.names_of(self.listed(DRAWER, {**queue, "cond": cond})),
			[row.name for row in self.listed(DRAWER, queue) if row.status == "todo"],
		)

	def test_the_queue_sort_puts_the_tasks_waiting_for_review_last_and_each_part_by_deadline(self):
		now = now_datetime()
		for name, days in ((self.todo, 3), (self.working, 1), (self.returned, 2), (self.handed_in, 0)):
			frappe.db.set_value(TASK, name, "deadline", now + timedelta(days=days))
		frappe.db.set_value(TASK, self.paused, "deadline", None)
		queue = {"assigned": "me", "open": 1}
		rows = self.listed(DRAWER, queue, "queue")
		names = self.names_of(rows)
		waiting = [row.name for row in rows if row.status == "submitted"]
		self.assertEqual(names[-len(waiting) :], waiting)
		self.assertEqual(waiting, [self.handed_in])
		rest = [row for row in rows if row.status != "submitted"]
		dated = [row.name for row in rest if row.deadline]
		self.assertEqual(dated, [self.working, self.returned, self.todo])
		# A task with no deadline comes after the dated ones of its part, not before them.
		self.assertEqual(self.names_of(rest)[: len(dated)], dated)
		self.assertEqual(set(names), set(self.names_of(self.listed(DRAWER, queue))))

	def test_the_queue_sort_pages_the_same_order_and_keeps_the_total_and_the_scope(self):
		queue = {"assigned": "me", "open": 1}
		whole = self.names_of(self.listed(DRAWER, queue, "queue"))
		self.assertNotIn(self.other, whole)
		self.assertEqual(sorted(whole), sorted(self.names_of(self.listed(DRAWER, queue))))
		# A direction changes nothing: the queue has one order.
		self.assertEqual(self.names_of(self.listed(DRAWER, queue, "queue desc")), whole)
		first = self.as_user(DRAWER, design_board.rows, queue, 1, 2, "queue")
		self.assertEqual(self.names_of(first["rows"]), whole[1:3])
		self.assertEqual(first["total"], len(whole))

	def test_the_queue_sort_reaches_every_row_past_what_the_grid_reads_into_memory(self):
		now = now_datetime().replace(microsecond=0)
		soon, later = now + timedelta(days=1), now + timedelta(days=2)
		held = [self.todo, self.working, self.returned, self.handed_in, self.paused]
		held += [self.new(designer=DRAWER)["task"] for _ in range(5)]
		# In both parts tasks of one deadline and tasks with none, and a Lark row, which stands after its equals.
		for name, status, deadline, lark in zip(
			held,
			(
				"todo",
				"in_progress",
				"returned",
				"submitted",
				"paused",
				"submitted",
				"submitted",
				"submitted",
				"todo",
				"todo",
			),
			(soon, soon, None, soon, None, later, None, None, later, soon),
			(0, 0, 0, 0, 0, 0, 0, 0, 0, 1),
			strict=True,
		):
			frappe.db.set_value(
				TASK, name, {"designer": DRAWER, "status": status, "deadline": deadline, "is_legacy": lark}
			)
		queue = {"assigned": "me", "open": 1}
		# The grid sorts the same tasks in memory: below its cap the two agree, whatever ties there are.
		grid = self.names_of(self.as_user(DRAWER, design_board.grid, queue, sort="queue")["rows"])
		self.assertTrue(set(held) <= set(grid))
		with (
			patch.object(design_board, "GRID_LEAN_MAX", 2),
			patch.object(design_board, "_grid_lean", side_effect=AssertionError("read into memory")),
		):
			for length in (1, 3, 4, 100):
				with self.subTest(length=length):
					walked, totals = [], set()
					while page := self.as_user(
						DRAWER, design_board.rows, queue, len(walked), length, "queue"
					):
						totals.add(page["total"])
						if not page["rows"]:
							break
						walked += self.names_of(page["rows"])
					self.assertEqual(walked, grid)
					self.assertEqual(totals, {len(grid)})

	def test_the_queue_sort_is_for_a_designers_own_queue_and_reads_as_the_default_order_elsewhere(self):
		frappe.db.set_value(TASK, self.todo, "deadline", now_datetime() + timedelta(days=2))
		plain = self.names_of(self.listed(SELLER_A, None, "deadline"))
		for order in ("queue", "queue desc"):
			with self.subTest(order=order):
				self.assertEqual(self.names_of(self.listed(SELLER_A, None, order)), plain)
				self.assertEqual(
					self.names_of(self.listed(SELLER_A, {"open": 1}, order)),
					self.names_of(self.listed(SELLER_A, {"open": 1}, "deadline")),
				)
		grid = self.as_user(SELLER_A, design_board.grid, None, sort="queue")
		self.assertEqual(self.names_of(grid["rows"]), plain)

	def test_the_grid_takes_the_queue_as_a_sort_too_and_agrees_with_the_list(self):
		frappe.db.set_value(TASK, self.todo, "deadline", now_datetime() + timedelta(days=2))
		queue = {"assigned": "me", "open": 1}
		listed = self.names_of(self.listed(DRAWER, queue, "queue"))
		grid = self.as_user(DRAWER, design_board.grid, queue, sort="queue")
		self.assertEqual(self.names_of(grid["rows"]), listed)

	def test_open_takes_only_zero_and_one(self):
		self.assertEqual(self.cards(SELLER_A, {"open": "0"}), self.cards(SELLER_A))
		self.assertEqual(self.cards(SELLER_A, {"open": "1"}), self.cards(SELLER_A, {"open": 1}))
		for wrong in (2, "yes", "-1", [1]):
			with self.subTest(open=wrong):
				self.assertRaises(
					frappe.ValidationError, self.as_user, SELLER_A, design_board.board, {"open": wrong}
				)

	def test_asked_me_is_the_tasks_the_reader_asked_for_and_nothing_given_to_them(self):
		self.assertEqual(self.cards(SELLER_A, {"asked": "me"}), self.cards(SELLER_A))
		# A designer given tasks asked for none of them, and a person who sees a task of another store did not ask for it.
		self.assertEqual(self.cards(DRAWER, {"asked": "me"}), {s: [] for s in design_board.COLUMNS})
		self.assertEqual(self.cards(SELLER_B, {"asked": "me"}), {s: [] for s in design_board.COLUMNS})
		self.assertEqual(self.cards(LEAD_SELLER, {"asked": "me"})["todo"], [self.other])
		for wrong in (SELLER_A, "you", 1):
			with self.subTest(asked=wrong):
				self.assertRaises(
					frappe.ValidationError, self.as_user, SELLER_A, design_board.board, {"asked": wrong}
				)

	def test_a_designer_who_is_not_the_person_sees_nothing_through_assigned_me(self):
		self.assertEqual(self.listed(SELLER_A, {"assigned": "me"}), [])
		self.assertEqual(self.as_user(SELLER_A, design_board.grid, {"assigned": "me"})["total"], 0)


class TestOtherStore(BoardCase):
	def test_a_task_of_another_store_is_in_no_list_and_answers_as_missing(self):
		listed = self.as_user(SELLER_A, design_board.rows, None, 0, 100)
		self.assertNotIn(self.other, [row.name for row in listed["rows"]])
		self.assertEqual(listed["total"], len(listed["rows"]))
		self.assertRaises(frappe.PermissionError, self.as_user, SELLER_A, design_board.task, self.other)
		self.assertRaises(frappe.PermissionError, self.as_user, SELLER_A, design_board.task, "no-such-task")
		self.assertIn(
			self.other, [row.name for row in self.as_user(LEAD, design_board.rows, None, 0, 100)["rows"]]
		)

	def test_the_grid_reads_the_rows_of_the_list_in_one_answer_under_the_same_scope(self):
		listed = self.as_user(SELLER_A, design_board.rows, None, 0, 100)
		grid = self.as_user(SELLER_A, design_board.grid, None)
		self.assertEqual([row.name for row in grid["rows"]], [row.name for row in listed["rows"]])
		self.assertEqual(grid["total"], listed["total"])
		self.assertNotIn(self.other, [row.name for row in grid["rows"]])
		with patch.object(design_board, "GRID_MAX", 1):
			capped = self.as_user(SELLER_A, design_board.grid, None)
		self.assertGreater(listed["total"], 1)
		self.assertEqual((len(capped["rows"]), capped["total"]), (1, listed["total"]))


class TestScopes(BoardCase):
	"""Each screen of the board is the same board locked to a part of its tasks: by work type, and for design tasks by
	whether their store is the company's own."""

	def setUp(self):
		super().setUp()
		frappe.db.set_value(STORE, "XYZ", "internal", 1)
		self.video = self.new(work_type="video", product="VMUG")["task"]
		# An order task sits in an internal store in production; here its work type is all that tells it apart.
		self.order = self.new()["task"]
		frappe.db.set_value(TASK, self.order, "work_type", "order")
		self.designs = {self.todo, self.working, self.handed_in, self.done, self.returned, self.paused}

	def board_names(self, filters, user=LEAD) -> set[str]:
		return {name for names in self.cards(user, filters).values() for name in names}

	def test_each_scope_shows_its_tasks_and_no_other_in_every_column(self):
		self.assertEqual(self.board_names({"scope": "templates"}), self.designs)
		self.assertEqual(self.board_names({"scope": "internal"}), {self.other})
		self.assertEqual(self.board_names({"scope": "video"}), {self.video})
		self.assertEqual(self.board_names({"scope": "order"}), {self.order})
		self.assertEqual(
			self.board_names({}), self.designs | {self.other, self.video, self.order}, "no scope: every task"
		)

	def test_the_list_the_grid_and_the_totals_read_the_same_scope(self):
		listed = self.designs | {self.voided}
		for scope, expected in (
			("templates", listed),
			("internal", {self.other}),
			("video", {self.video}),
			("order", {self.order}),
		):
			with self.subTest(scope=scope):
				filters = {"scope": scope}
				rows = self.as_user(LEAD, design_board.rows, filters, 0, 100)
				self.assertEqual({row.name for row in rows["rows"]}, expected)
				self.assertEqual(rows["total"], len(expected))
				grid = self.as_user(LEAD, design_board.grid, filters)
				self.assertEqual({row.name for row in grid["rows"]}, expected)
				self.assertEqual(
					self.as_user(LEAD, design_board.grid, filters, page_length=0)["total"], len(expected)
				)
				self.assertEqual(
					self.as_user(LEAD, design_board.filter_totals, filters)["erp"]["tasks"], len(expected)
				)

	def test_the_other_reads_keep_the_scope(self):
		# A move heard of a task of another screen brings no card, and counts stay the screen's own.
		heard = self.as_user(LEAD, design_board.changed, [self.video], {"scope": "templates"})
		self.assertNotIn(self.video, heard["cards"])
		self.assertTrue(all(self.video not in column["names"] for column in heard["columns"].values()))
		page = self.as_user(LEAD, design_board.column, "todo", {"scope": "video"})
		self.assertEqual([card.name for card in page["cards"]], [self.video])
		# What the search boxes offer, too.
		frappe.db.set_value(TASK, self.video, "theme", "Reel of cats")
		frappe.db.set_value(TASK, self.todo, "theme", "Cats on mugs")
		offered = self.as_user(LEAD, design_board.suggest, "theme", {"scope": "video", "theme": "cats"})
		self.assertEqual(offered, [{"theme": "Reel of cats", "count": 1}])

	def test_late_counts_are_those_of_the_screen(self):
		frappe.db.set_value(TASK, self.video, "deadline", now_datetime() - timedelta(days=1))

		def late(scope):
			columns = self.as_user(LEAD, design_board.board, {"scope": scope})["columns"]
			return {status: column["late"] for status, column in columns.items()}

		self.assertEqual(late("video")["todo"], 1)
		self.assertEqual(late("templates")["todo"], 0)

	def test_a_scope_never_widens_what_the_person_may_read(self):
		self.assertEqual(self.board_names({"scope": "templates"}, SELLER_A), self.designs)
		self.assertEqual(self.board_names({"scope": "internal"}, SELLER_A), set())
		# The seller of the internal store's channel reads it there, and still not the other store.
		self.assertEqual(self.board_names({"scope": "internal"}, SELLER_B), {self.other})
		self.assertEqual(self.board_names({"scope": "templates"}, SELLER_B), set())

	def test_a_work_type_beside_a_scope_narrows_it_and_cannot_leave_it(self):
		self.assertEqual(self.board_names({"scope": "video", "work_type": "design"}), set())
		self.assertEqual(self.board_names({"scope": "video", "work_type": "video"}), {self.video})

	def test_a_scope_that_is_none_of_the_screens_is_refused(self):
		for wrong in ("nope", "design", 5, ["video"], {"a": 1}):
			with self.subTest(scope=wrong):
				self.assertRaises(
					frappe.ValidationError, self.as_user, LEAD, design_board.board, {"scope": wrong}
				)
		# An empty scope is none.
		self.assertEqual(self.board_names({"scope": ""}), self.designs | {self.other, self.video, self.order})

	def test_an_internal_screen_with_no_internal_store_read_shows_no_task(self):
		frappe.db.set_value(STORE, "XYZ", "internal", 0)
		# A task with no store is not in a store that is internal.
		frappe.db.set_value(TASK, self.todo, "design_store", None)
		self.assertEqual(self.board_names({"scope": "internal"}), set())
		self.assertIn(self.other, self.board_names({"scope": "templates"}))

	def test_the_options_say_which_stores_are_the_companys_own(self):
		stores = {store.name: store.internal for store in self.as_user(LEAD, design_board.options)["stores"]}
		self.assertEqual((stores["XYZ"], stores["ABC"]), (1, 0))


class TestApprovalDays(BoardCase):
	"""The day a task was approved bounds the board, the list and the totals, and lifts the cut of the done column."""

	def setUp(self):
		super().setUp()
		self.long_ago = getdate() - timedelta(days=design_board.DONE_DAYS + 10)
		frappe.db.set_value(TASK, self.done, {"done_day": self.long_ago, "points": 3})

	def done_names(self, filters, user=SELLER_A) -> list[str]:
		return self.cards(user, filters)["done"]

	def test_a_range_lifts_the_cut_of_the_done_column_and_leaves_the_tasks_not_done_out(self):
		self.assertEqual(self.done_names({}), [])
		ranged = {"done_from": str(self.long_ago), "done_to": str(self.long_ago)}
		self.assertEqual(self.done_names(ranged), [self.done])
		self.assertEqual(self.cards(SELLER_A, ranged)["todo"], [])
		# Both days are included; a day past either end leaves the task out.
		self.assertEqual(self.done_names({"done_from": str(self.long_ago)}), [self.done])
		self.assertEqual(self.done_names({"done_to": str(self.long_ago)}), [self.done])
		self.assertEqual(self.done_names({"done_from": str(self.long_ago + timedelta(days=1))}), [])
		self.assertEqual(self.done_names({"done_to": str(self.long_ago - timedelta(days=1))}), [])
		# A task with no approval day is not "before" any day.
		self.assertEqual(self.cards(SELLER_A, {"done_to": str(getdate())})["todo"], [])

	def test_the_list_the_grid_and_the_search_boxes_read_the_range_too(self):
		inside = {"done_from": str(self.long_ago), "done_to": str(self.long_ago)}
		outside = {"done_from": str(getdate())}
		for read in (design_board.rows, design_board.grid):
			with self.subTest(read=read.__name__):
				self.assertEqual(
					[row.name for row in self.as_user(SELLER_A, read, inside)["rows"]], [self.done]
				)
				self.assertEqual(self.as_user(SELLER_A, read, outside)["rows"], [])

	def test_a_day_that_is_none_is_refused(self):
		for key in ("done_from", "done_to"):
			for wrong in ("2026-13-01", "yesterday", 5, "20261209", "9999-12-31"):
				with self.subTest(key=key, wrong=wrong):
					self.assertRaises(
						frappe.ValidationError, self.as_user, SELLER_A, design_board.board, {key: wrong}
					)


class TestFilterTotals(BoardCase):
	"""The toolbar's total: the tasks and the points of the done ones under the filters, the board's own and Lark's apart."""

	def totals(self, filters=None, user=SELLER_A):
		return self.as_user(user, design_board.filter_totals, filters)

	def test_it_counts_the_tasks_and_adds_the_points_of_the_done_ones_only(self):
		frappe.db.set_value(TASK, self.done, "points", 3)
		frappe.db.set_value(TASK, self.todo, "points", 5)
		listed = self.as_user(SELLER_A, design_board.rows, None, 0, 100)
		self.assertEqual(
			self.totals(), {"erp": {"tasks": listed["total"], "points": 3}, "lark": {"tasks": 0, "points": 0}}
		)

	def test_it_agrees_with_the_grids_bar_under_the_same_filters(self):
		for filters in (None, {"status": "done"}, {"design_store": "ABC", "q": "MUG"}):
			with self.subTest(filters=filters):
				bar = self.as_user(SELLER_A, design_board.grid, filters, page_length=0)
				found = self.totals(filters)
				self.assertEqual(found["erp"]["tasks"] + found["lark"]["tasks"], bar["total"])
				self.assertEqual(found["erp"]["points"] + found["lark"]["points"], bar["sums"]["points"])

	def test_by_column_counts_what_the_boards_columns_hold_and_no_other_task(self):
		old = self.done_task()
		frappe.db.set_value(
			TASK, old, {"done_day": getdate() - timedelta(days=design_board.DONE_DAYS + 5), "points": 4}
		)
		columns = self.as_user(SELLER_A, design_board.board)["columns"]
		held = sum(column["count"] for column in columns.values())
		on_board = self.as_user(SELLER_A, design_board.filter_totals, None, 1)["erp"]
		every = self.totals()["erp"]
		self.assertEqual(on_board["tasks"], held)
		# The void task and the done task past the cut are in the list and the grid, not on the board.
		self.assertEqual(every["tasks"], held + 2)
		self.assertEqual(every["points"] - on_board["points"], 4)
		# Every done task is on the board when it is asked for.
		all_done = self.as_user(SELLER_A, design_board.filter_totals, {"all_done": 1}, 1)["erp"]
		self.assertEqual(all_done["points"], every["points"])

	def test_the_lark_rows_are_counted_apart_and_never_added_to_the_boards_own(self):
		frappe.db.set_value(TASK, self.legacy_task("done"), "points", 7)
		both = self.totals(None, LEAD)
		self.assertEqual(both["lark"], {"tasks": 1, "points": 7})
		self.assertNotEqual(both["erp"]["tasks"], both["lark"]["tasks"])
		# A source the filters leave out is not read, and says none rather than zero.
		only_erp = self.totals({"legacy": 0}, LEAD)
		self.assertEqual((only_erp["lark"], only_erp["erp"]), (None, both["erp"]))
		only_lark = self.totals({"legacy": 1}, LEAD)
		self.assertEqual((only_lark["erp"], only_lark["lark"]), (None, both["lark"]))

	def test_the_lark_rows_with_no_erp_designer_are_told_apart_only_when_there_are_any(self):
		self.assertNotIn("lark_unmapped", self.totals(None, LEAD))
		frappe.db.set_value(TASK, self.legacy_task("done"), "points", 5)
		# Every Lark row has none: the part would say what the whole says.
		self.assertNotIn("lark_unmapped", self.totals(None, LEAD))
		frappe.db.set_value(TASK, self.legacy_task("done"), {"points": 7, "designer": DRAWER})
		self.legacy_task("todo")
		found = self.totals(None, LEAD)
		# A part of the Lark total, which keeps every Lark row: the two are read, never subtracted.
		self.assertEqual(found["lark"], {"tasks": 3, "points": 12})
		self.assertEqual(found["lark_unmapped"], {"tasks": 2, "points": 5})
		# The board's own tasks are never in it, and a view without Lark rows says nothing of them.
		only_erp = self.totals({"legacy": 0}, LEAD)
		self.assertEqual(found["erp"], only_erp["erp"])
		self.assertNotIn("lark_unmapped", only_erp)
		self.assertEqual(self.totals({"legacy": 1}, LEAD)["lark_unmapped"], {"tasks": 2, "points": 5})

	def test_a_design_partner_is_told_no_total(self):
		with patch.object(design_board.access, "is_partner", return_value=True):
			self.assertEqual(self.totals(None, LEAD), {"erp": None, "lark": None})

	def test_it_follows_the_scope_and_the_range_of_approval_days(self):
		frappe.db.set_value(TASK, self.done, "points", 3)
		self.assertEqual(self.totals({"scope": "video"}, LEAD)["erp"], {"tasks": 0, "points": 0})
		today = {"done_from": str(getdate()), "done_to": str(getdate())}
		self.assertEqual(self.totals({"scope": "templates", **today}, LEAD)["erp"], {"tasks": 1, "points": 3})
		self.assertEqual(
			self.totals({"done_from": str(getdate() + timedelta(days=1))}, LEAD)["erp"]["tasks"], 0
		)

	def test_it_is_for_the_board_readers_and_counts_nothing_of_another_store(self):
		self.assertRaises(frappe.PermissionError, self.as_user, OUTSIDER, design_board.filter_totals, None)
		# The seller of the other store does not count the first store's tasks.
		self.assertEqual(self.totals(None, SELLER_B)["erp"]["tasks"], 1)
		self.assertEqual(self.totals({"design_store": "ABC"}, SELLER_B)["erp"]["tasks"], 0)

	def test_a_filter_that_is_none_is_refused(self):
		self.assertRaises(
			frappe.ValidationError, self.as_user, SELLER_A, design_board.filter_totals, {"nope": 1}
		)


class TestGridPages(BoardCase):
	"""The grid sorts, groups and adds up in the server, so no row of it is out of reach."""

	def grid(self, user=SELLER_A, **kwargs):
		return self.as_user(user, design_board.grid, None, **kwargs)

	def listed(self, user=SELLER_A) -> list:
		return self.as_user(user, design_board.rows, None, 0, 100)["rows"]

	def test_a_sort_orders_every_row_the_filters_match_and_a_page_is_a_slice_of_it(self):
		listed = self.listed()
		rank = lambda row: board_grid.STATUS_RANK.index(row.status)  # noqa: E731
		up = self.grid(sort="status asc")
		self.assertEqual({row.name for row in up["rows"]}, {row.name for row in listed})
		self.assertEqual(up["total"], len(listed))
		ranks = [rank(row) for row in up["rows"]]
		self.assertEqual(ranks, sorted(ranks))
		down = [rank(row) for row in self.grid(sort="status desc")["rows"]]
		self.assertEqual(down, sorted(down, reverse=True))
		page = self.grid(sort="status asc", start=1, page_length=2)
		self.assertEqual([row.name for row in page["rows"]], [row.name for row in up["rows"]][1:3])
		self.assertEqual(page["total"], len(listed))
		for row in page["rows"]:
			self.assertIn("editable", row)

	def test_every_column_of_the_grid_sorts_under_the_scope_of_the_person(self):
		listed = {row.name for row in self.listed()}
		for column in board_grid.SORTS:
			for direction in ("asc", "desc"):
				with self.subTest(column=column, direction=direction):
					found = self.grid(sort=f"{column} {direction}")
					self.assertEqual({row.name for row in found["rows"]}, listed)
					self.assertNotIn(self.other, [row.name for row in found["rows"]])

	def test_a_group_reads_the_rows_that_fall_in_it_and_a_group_of_nobody_has_the_key_of_none(self):
		done = self.grid(group="status", key="done")
		self.assertEqual({row.name for row in done["rows"]}, {self.done})
		self.assertEqual(done["total"], 1)
		nobody = [row.name for row in self.listed() if not row.designer]
		self.assertEqual([row.name for row in self.grid(group="designer", key="")["rows"]], nobody)
		self.assertEqual(
			{row.name for row in self.grid(group="designer", key=DRAWER)["rows"]},
			{row.name for row in self.listed() if row.designer == DRAWER},
		)
		self.assertEqual(self.grid(group="status", key="nowhere"), {"rows": [], "total": 0})

	def test_the_totals_cover_every_row_the_filters_match_and_none_of_another_store(self):
		listed = self.listed()
		whole = self.grid(page_length=0)
		self.assertEqual(whole["total"], len(listed))
		self.assertIsNone(whole["groups"])
		self.assertEqual(whole["sums"]["rounds_count"], sum(row.rounds_count for row in listed))
		self.assertEqual(
			whole["sums"]["points"], sum(row.points or 0 for row in listed if row.status == "done")
		)
		self.assertIn("sales", whole["sums"])
		by_status = self.grid(group="status", page_length=0)["groups"]
		self.assertEqual(sum(group["count"] for group in by_status), len(listed))
		self.assertEqual({group["key"] for group in by_status}, {row.status for row in listed})
		self.assertNotIn(self.other, [row.name for row in self.grid(sort="sku asc")["rows"]])
		# The Creative Lead sees the task of the other store too.
		self.assertEqual(self.grid(LEAD, page_length=0)["total"], len(listed) + 1)

	def test_a_group_of_people_or_categories_is_named_beside_its_key(self):
		for group in ("designer", "category"):
			with self.subTest(group=group):
				for found in self.grid(group=group, page_length=0)["groups"]:
					self.assertEqual(bool(found["key"]), bool(found["label"]), found)

	def test_one_answer_holds_no_more_than_the_cap_whatever_it_is_asked_for(self):
		with patch.object(design_board, "GRID_MAX", 1):
			self.assertEqual(len(self.grid(sort="status asc", page_length=50)["rows"]), 1)
			self.assertEqual(len(self.grid(page_length=50)["rows"]), 1)
		self.assertGreater(len(self.grid(page_length=50)["rows"]), 1)

	def test_a_read_that_would_take_too_many_rows_into_memory_says_it_is_cut_and_keeps_the_true_total(self):
		listed = self.listed()
		whole = len(listed)
		for row in listed:
			frappe.db.set_value(TASK, row.name, "rounds_count", 3)
		frappe.db.set_value(TASK, self.done, "points", 2.5)
		full = self.grid(page_length=0)
		self.assertFalse(full["truncated"])
		with patch.object(design_board, "GRID_LEAN_MAX", 2):
			cut = self.grid(page_length=0)
			self.assertTrue(cut["truncated"])
			self.assertEqual(cut["total"], whole)
			# The rounds and the points are still those of every task, not of the rows read.
			self.assertEqual(cut["sums"]["rounds_count"], 3 * whole)
			self.assertEqual(cut["sums"]["points"], full["sums"]["points"])
			self.assertEqual(cut["sums"]["points"], 2.5)
			page = self.grid(sort="status asc", page_length=50)
			self.assertEqual((len(page["rows"]), page["total"]), (2, whole))
			groups = self.grid(group="status", page_length=0)["groups"]
			self.assertEqual(sum(group["count"] for group in groups), 2)

	def test_the_boards_own_tasks_come_before_the_lark_rows_that_have_no_deadline(self):
		legacy = self.legacy_task()
		frappe.db.set_value(TASK, legacy, "deadline", None)
		frappe.db.set_value(TASK, self.todo, "deadline", "2099-01-01 09:00:00")
		self.assertEqual([row.name for row in self.grid()["rows"]][-1], legacy)
		self.assertEqual(self.listed()[-1].name, legacy)
		# A deadline sort the person chose is a deadline sort only: MariaDB puts a task with none first.
		chosen = [
			row.name
			for row in self.as_user(SELLER_A, design_board.rows, None, 0, 100, "deadline asc")["rows"]
		]
		self.assertLess(chosen.index(legacy), chosen.index(self.todo))
		# The rows read to sort, group and add up start with the board's tasks too.
		with patch.object(design_board, "GRID_LEAN_MAX", 1):
			self.assertNotEqual([row.name for row in self.grid(sort="status asc")["rows"]], [legacy])

	def test_a_group_that_is_none_of_the_grid_is_refused_and_a_sort_that_is_none_reads_as_none(self):
		self.assertRaises(frappe.ValidationError, self.grid, group="owner")
		self.assertEqual(
			[row.name for row in self.grid(sort="nowhere desc")["rows"]],
			[row.name for row in self.grid()["rows"]],
		)


class TestGridEditable(BoardCase):
	"""Each grid row says which in-place edits the person may make, by the rules of the moves themselves."""

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		cls.ops_lead = testing.email("desboard-grid-ops-lead")
		testing.make_user(cls.ops_lead, ("VET Operations Lead",))

	def editable(self, user) -> dict[str, dict]:
		rows = self.as_user(user, design_board.grid, None)["rows"]
		return {row.name: row.editable for row in rows}

	def assertEdits(self, found: dict, task: str, priority: bool, assign: bool, update: bool):
		moves = {key: found[task][key] for key in ("priority", "assign", "update")}
		self.assertEqual(moves, {"priority": priority, "assign": assign, "update": update}, task)
		# Each field of the brief the grid shows changes through `update`.
		self.assertEqual({found[task][field] for field in design_board.GRID_BRIEF}, {update}, task)

	def locked(self, user) -> dict[str, dict]:
		rows = self.as_user(user, design_board.grid, None)["rows"]
		return {row.name: row.locked for row in rows}

	def test_the_requester_ranks_a_task_until_it_is_done_and_gives_it_to_a_designer_while_it_can_change_hands(
		self,
	):
		found = self.editable(SELLER_A)
		self.assertEdits(found, self.todo, True, True, True)
		self.assertEdits(found, self.working, True, True, False)
		self.assertEdits(found, self.handed_in, True, False, False)
		self.assertEdits(found, self.returned, True, True, False)
		self.assertEdits(found, self.paused, True, True, True)
		self.assertEdits(found, self.done, False, False, False)

	def test_a_seller_who_did_not_ask_gives_and_changes_the_brief_but_never_ranks_the_task(self):
		found = self.editable(SELLER_DRAWER)
		self.assertEdits(found, self.todo, False, True, True)
		self.assertEdits(found, self.handed_in, False, False, False)

	def test_a_creative_lead_does_all_where_the_status_allows_and_an_operations_lead_only_ranks(self):
		lead = self.editable(LEAD)
		self.assertEdits(lead, self.todo, True, True, True)
		self.assertEdits(lead, self.handed_in, True, False, False)
		self.assertEdits(lead, self.done, False, False, False)
		self.assertEdits(lead, self.other, True, True, True)
		ops = self.editable(self.ops_lead)
		self.assertEdits(ops, self.todo, True, False, False)
		self.assertEdits(ops, self.done, False, False, False)

	def test_a_designer_changes_nothing_from_the_grid(self):
		self.assertEqual({tuple(edits.values()) for edits in self.editable(DRAWER).values()}, {(False,) * 8})

	def test_a_row_taken_over_from_lark_is_read_only(self):
		legacy = self.legacy_task()
		self.assertEdits(self.editable(LEAD), legacy, False, False, False)

	def test_in_an_internal_store_only_the_requester_or_an_open_role_gives_or_changes_the_brief(self):
		mine = self.new(user=SELLER_B, design_store="XYZ")["task"]
		frappe.db.set_value(STORE, "XYZ", "internal", 1)
		seller = self.editable(SELLER_B)
		self.assertEdits(seller, mine, True, True, True)
		self.assertEdits(seller, self.other, False, False, False)
		self.assertEdits(self.editable(LEAD), self.other, True, True, True)

	def test_each_edit_the_grid_does_not_offer_says_why_and_an_offered_one_says_nothing(self):
		brief = dict.fromkeys(design_board.GRID_BRIEF)
		seller = self.locked(SELLER_A)
		# The category is re-scored by the one who manages points: a seller has no right to it, whatever the status.
		self.assertEqual(seller[self.todo], {"rescore": "role"})
		self.assertEqual(seller[self.paused], {"rescore": "role"})
		self.assertEqual(
			seller[self.working], {"update": "status", **dict.fromkeys(brief, "status"), "rescore": "role"}
		)
		self.assertEqual(
			seller[self.handed_in],
			{"assign": "status", "update": "status", **dict.fromkeys(brief, "status"), "rescore": "role"},
		)
		self.assertEqual(
			seller[self.done],
			{
				"priority": "closed",
				"assign": "closed",
				"update": "closed",
				**dict.fromkeys(brief, "closed"),
				"rescore": "closed",
			},
		)
		# A designer reads the brief of a task waiting for them; a status that rules the move out is said first.
		drawer = self.locked(DRAWER)
		self.assertEqual(
			drawer[self.todo],
			{
				"priority": "role",
				"assign": "role",
				"update": "role",
				**dict.fromkeys(brief, "role"),
				"rescore": "role",
			},
		)
		self.assertEqual(drawer[self.done]["assign"], "closed")
		self.assertEqual(self.locked(self.ops_lead)[self.todo]["assign"], "role")
		self.assertNotIn("priority", self.locked(self.ops_lead)[self.todo])
		# One who manages tasks, but not of this task's store, is told so apart from one who manages none.
		with patch.object(design_requester, "refuser", return_value=lambda store, requested_by: True):
			mine = self.locked(SELLER_A)[self.todo]
		self.assertEqual(
			mine, {"assign": "store", "update": "store", **dict.fromkeys(brief, "store"), "rescore": "role"}
		)
		legacy = self.legacy_task()
		self.assertEqual(set(self.locked(LEAD)[legacy].values()), {"legacy"})

	def test_a_brief_edit_the_grid_offers_is_taken_and_one_it_locks_is_refused(self):
		seller = self.editable(SELLER_A)
		self.assertTrue(seller[self.todo]["theme"] and seller[self.todo]["quantity"])
		self.as_user(SELLER_A, design_task.update, self.todo, "todo", {"theme": "Grid theme", "quantity": 3})
		self.assertEqual(frappe.db.get_value(TASK, self.todo, ["theme", "quantity"]), ("Grid theme", 3))
		self.assertFalse(seller[self.working]["theme"])
		self.assertRaises(
			frappe.ValidationError,
			self.as_user,
			SELLER_A,
			design_task.update,
			self.working,
			"in_progress",
			{"theme": "x"},
		)
		self.assertFalse(self.editable(DRAWER)[self.todo]["theme"])
		self.assertRaises(
			frappe.PermissionError,
			self.as_user,
			DRAWER,
			design_task.update,
			self.todo,
			"todo",
			{"theme": "x"},
		)

	def test_the_grid_reads_the_roles_and_the_internal_stores_once_for_all_its_rows(self):
		with patch.object(
			design_board.design_requester, "refuser", wraps=design_board.design_requester.refuser
		) as refuser:
			self.editable(SELLER_A)
		self.assertEqual(refuser.call_count, 1)


class TestPalette(BoardCase):
	def sku(self, task) -> str:
		return frappe.db.get_value(TASK, task, "sku")

	def palette(self, user, text):
		return self.as_user(user, design_board.palette, text)

	def test_a_row_names_the_task_its_status_and_where_it_is_and_opens_it_on_the_board(self):
		(row,) = [r for r in self.palette(SELLER_A, self.sku(self.todo)) if r["id"] == self.todo]
		self.assertEqual(
			row,
			{
				"id": self.todo,
				"label": self.sku(self.todo),
				"group": "Task thiết kế",
				"target": {"to": f"/design/board?task={self.todo}"},
				"badge": {"text": "Mới, chờ nhận", "tone": "info"},
				"detail": f"Store ABC · Thiết kế · {CATEGORY_NAME}",
			},
		)

	def test_the_start_of_a_sku_finds_the_tasks_of_the_stores_of_the_person_only(self):
		mine = {self.todo, self.working, self.handed_in, self.done, self.returned, self.paused, self.voided}
		self.assertEqual({row["id"] for row in self.palette(SELLER_A, "MUG-ABC")}, mine)
		self.assertEqual({row["id"] for row in self.palette(SELLER_B, "MUG-")}, {self.other})
		with patch.object(design_board, "PALETTE_LIMIT", 50):
			self.assertEqual({row["id"] for row in self.palette(LEAD, "MUG-")}, mine | {self.other})

	def test_a_seller_never_finds_the_task_of_another_store_by_its_sku_or_its_id(self):
		self.assertEqual(self.palette(SELLER_A, self.sku(self.other)), [])
		self.assertEqual(self.palette(SELLER_A, self.other), [])
		self.assertEqual([r["id"] for r in self.palette(LEAD, self.other)], [f"id:{self.other}"])
		for row in self.palette(SELLER_A, "MUG-"):
			self.assertNotIn(self.other, row["target"]["to"])
			self.assertNotIn("XYZ", row["detail"])

	def test_a_task_id_opens_that_task(self):
		(row,) = self.palette(SELLER_A, self.todo)
		self.assertEqual(
			row,
			{
				"id": f"id:{self.todo}",
				"label": f"Mở task mã {self.todo}",
				"group": "Mã task",
				"target": {"to": f"/design/board?task={self.todo}"},
				"badge": {"text": "Mới, chờ nhận", "tone": "info"},
				"detail": f"{self.sku(self.todo)} · Store ABC · Thiết kế · {CATEGORY_NAME}",
			},
		)

	def test_the_tasks_taken_over_from_lark_are_a_group_of_their_own(self):
		legacy = self.legacy_task()
		rows = {row["id"]: row for row in self.palette(SELLER_A, "MUG-ABC")}
		self.assertEqual(rows[legacy]["group"], "Lịch sử Lark")
		self.assertEqual(rows[self.todo]["group"], "Task thiết kế")
		self.assertEqual(rows[legacy]["badge"], {"text": "Mới, chờ nhận", "tone": "info"})
		self.assertEqual(rows[legacy]["target"], {"to": f"/design/board?task={legacy}"})

	def test_a_group_is_cut_to_its_limit_in_the_order_of_the_skus(self):
		with patch.object(design_board, "PALETTE_LIMIT", 2):
			rows = self.palette(SELLER_A, "MUG-ABC")
		self.assertEqual(
			[r["label"] for r in rows],
			sorted(
				self.sku(task)
				for task in (
					self.todo,
					self.working,
					self.handed_in,
					self.done,
					self.returned,
					self.paused,
					self.voided,
				)
			)[:2],
		)

	def test_a_text_is_the_start_of_a_sku_not_a_pattern_and_has_a_length_cap(self):
		for text in ("%", "_", "MUG-_BC", "  ", ""):
			with self.subTest(text=text):
				self.assertEqual(self.palette(LEAD, text), [])
		self.assertEqual(self.palette(LEAD, None), [])
		self.assertEqual(self.palette(LEAD, "M" * (design_board.PALETTE_TEXT_MAX + 1)), [])
		self.assertTrue(self.palette(LEAD, f" {self.sku(self.todo)} "))

	def test_a_text_that_is_not_text_is_refused_by_the_type_hint(self):
		for text in (1, ["MUG"], {"q": "MUG"}):
			with self.subTest(text=text):
				self.assertRaises(frappe.FrappeTypeError, self.as_user, SELLER_A, design_board.palette, text)

	def test_nobody_outside_the_board_is_offered_a_task(self):
		self.assertRaises(frappe.PermissionError, self.as_user, OUTSIDER, design_board.palette, "MUG-")


class TestSheet(BoardCase):
	def allowed(self, user, task) -> dict:
		return {a: v["reason"] for a, v in self.as_user(user, design_board.task, task)["actions"].items()}

	def test_the_sheet_names_the_task_and_carries_its_rounds_and_history(self):
		sheet = self.as_user(SELLER_A, design_board.task, self.returned)
		self.assertEqual(sheet["task"]["name"], self.returned)
		self.assertEqual([(r["round_no"], r["decision"]) for r in sheet["rounds"]], [(1, "returned")])
		self.assertEqual(sheet["events"][-1]["event"], "returned")
		self.assertEqual(sheet["reference_files"], [])
		row = next(
			r for r in self.as_user(SELLER_A, design_board.rows, None, 0, 100)["rows"] if r.name == self.done
		)
		self.assertEqual(row.points, frappe.db.get_value(TASK, self.done, "points"))

	def test_the_sheet_shows_the_brief_images_apart_from_the_results(self):
		brief = self.as_user(SELLER_A, self.private_file)
		task = self.new(designer=DRAWER, reference_files=[brief.name])["task"]
		result = self.as_user(DRAWER, self.private_file, b"result")
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(DRAWER, design_task.submit, task, "in_progress", result_files=[result.name])
		sheet = self.as_user(SELLER_A, design_board.task, task)
		self.assertEqual(sheet["reference_files"], [frappe.db.get_value("File", brief.name, "file_url")])
		self.assertIn(
			frappe.db.get_value("File", result.name, "file_url"), sheet["rounds"][0]["result_files"]
		)

	def test_each_move_says_whether_the_person_may_take_it_and_why_not(self):
		seller = self.allowed(SELLER_A, self.handed_in)
		self.assertIsNone(seller["approve"])
		self.assertEqual(seller["claim"], design_board.NO_RIGHT)
		self.assertEqual(seller["revise"], design_board.NOT_NOW)
		drawer = self.allowed(DRAWER, self.handed_in)
		self.assertEqual(drawer["approve"], design_board.NO_RIGHT)
		self.assertEqual(drawer["claim"], design_board.NOT_NOW)
		self.assertEqual(self.allowed(DRAWER_2, self.todo)["claim"], "Task đã giao cho người khác.")
		self.assertEqual(
			self.allowed(DRAWER_2, self.returned)["submit"], "Chỉ designer của task mới gửi kết quả được."
		)
		self.assertIsNone(self.allowed(SELLER_A, self.done)["revise"])
		self.as_user(LEAD, design_task.void_sku, self.done, "Trùng mẫu")
		self.assertEqual(self.allowed(SELLER_A, self.done)["revise"], "SKU của task này đã huỷ.")

	def test_the_designer_who_holds_a_task_in_progress_may_give_it_back(self):
		task = self.new(designer=DRAWER)["task"]
		self.assertEqual(self.allowed(DRAWER, task)["unclaim"], design_board.NOT_NOW)
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.assertIsNone(self.allowed(DRAWER, task)["unclaim"])
		self.assertEqual(
			self.allowed(DRAWER_2, task)["unclaim"], "Chỉ designer đang giữ task mới trả lại được."
		)
		self.assertEqual(self.allowed(SELLER_A, task)["unclaim"], design_board.NO_RIGHT)
		frappe.db.set_value(TASK, task, "rounds_count", 1)
		self.assertEqual(self.allowed(DRAWER, task)["unclaim"], "Đã gửi kết quả, không trả lại việc được.")
		self.assertEqual(self.allowed(DRAWER, self.handed_in)["unclaim"], design_board.NOT_NOW)

	def test_pause_and_resume_are_offered_to_whom_the_move_takes(self):
		task = self.new(designer=DRAWER)["task"]
		users = (DRAWER, DRAWER_2, SELLER_DRAWER, LEAD, SELLER_A)

		def agrees(user, action, *args) -> bool:
			offered = self.allowed(user, task)[action] is None
			frappe.db.savepoint("offered")
			try:
				self.as_user(user, getattr(design_task, action), task, *args)
				taken = True
			except (frappe.PermissionError, frappe.ValidationError):
				taken = False
			frappe.db.rollback(save_point="offered")
			self.assertEqual(offered, taken)
			return taken

		def all_of(action, *args) -> dict:
			found = {}
			for user in users:
				with self.subTest(user=user, action=action, args=args):
					found[user] = agrees(user, action, *args)
			return found

		managers = {SELLER_DRAWER: True, LEAD: True, SELLER_A: True}
		self.assertEqual(all_of("pause", "todo", "x"), {DRAWER: True, DRAWER_2: False, **managers})
		self.assertFalse(any(all_of("resume").values()))
		self.as_user(DRAWER, design_task.pause, task, "todo", "x")
		self.assertFalse(any(all_of("pause", "paused", "x").values()))
		self.assertEqual(all_of("resume"), {DRAWER: True, DRAWER_2: False, **managers})
		self.as_user(LEAD, design_task.resume, task)
		self.as_user(LEAD, design_task.pause, task, "todo", "x")
		self.assertEqual(all_of("resume"), {DRAWER: False, DRAWER_2: False, **managers})
		self.assertEqual(self.allowed(DRAWER, task)["resume"], design_task.PAUSED_BY_ANOTHER)
		self.as_user(LEAD, design_task.resume, task)
		self.as_user(DRAWER, design_task.pause, task, "todo", "x")
		# Rows as no move leaves them: no status to go back to, or nobody known to have paused.
		for lost in (None, "done"):
			frappe.db.set_value(TASK, task, "paused_from", lost)
			self.assertFalse(any(all_of("resume").values()))
		frappe.db.set_value(TASK, task, "paused_from", "todo")
		frappe.db.delete(EVENT, {"parent": task, "event": "paused"})
		self.assertEqual(all_of("resume"), {DRAWER: False, DRAWER_2: False, **managers})

	def test_a_person_who_handed_in_the_round_may_not_decide_it(self):
		task = self.new(designer=SELLER_DRAWER)["task"]
		self.as_user(SELLER_DRAWER, design_task.claim, task, "todo")
		self.as_user(SELLER_DRAWER, design_task.submit, task, "in_progress", LINK)
		self.assertEqual(self.allowed(SELLER_DRAWER, task)["approve"], "Không tự duyệt kết quả mình gửi.")
		self.assertIsNone(self.allowed(SELLER_A, task)["approve"])


class TestPointsAndSiblingMoves(BoardCase):
	"""Re-scoring and locking points, and a task of another product on the design code, as the server refuses them."""

	def allowed(self, user, task) -> dict:
		return {a: v["reason"] for a, v in self.as_user(user, design_board.task, task)["actions"].items()}

	def fence(self, month: str = "2026-05") -> None:
		doc = frappe.get_single(SETTINGS)
		doc.last_lark_month = month
		doc.save(ignore_permissions=True)

	def test_the_points_moves_are_the_creative_leads_on_a_done_task_whose_points_are_open(self):
		for action in ("change_category", "lock_points"):
			with self.subTest(action=action):
				self.assertEqual(self.allowed(LEAD, self.done)[action], design_points.NO_FENCE)
		self.fence()
		for user, reason in (
			(LEAD, None),
			(SELLER_A, design_board.NO_RIGHT),
			(DRAWER, design_board.NO_RIGHT),
		):
			seen = self.allowed(user, self.done)
			with self.subTest(user=user):
				self.assertEqual((seen["change_category"], seen["lock_points"]), (reason, reason))
		# The category changes in every status but a voided one's; the points lock only on a done task.
		seen = self.allowed(LEAD, self.handed_in)
		self.assertEqual((seen["change_category"], seen["lock_points"]), (None, design_board.NOT_NOW))
		self.assertEqual(self.allowed(LEAD, self.voided)["change_category"], design_board.NOT_NOW)
		seen = self.allowed(LEAD, self.legacy_task())
		self.assertEqual((seen["change_category"], seen["lock_points"]), (design_board.READ_ONLY,) * 2)

	def test_the_points_moves_refuse_a_month_lark_paid_and_locked_points(self):
		self.fence()
		frappe.db.set_value(TASK, self.done, "done_day", date(2026, 4, 20))
		seen = self.allowed(LEAD, self.done)
		self.assertEqual(seen["lock_points"], design_points.LARK_MONTH.format("2026-04"))
		self.assertEqual(seen["change_category"], design_points.LARK_MONTH.format("2026-04"))
		with self.assertRaises(frappe.ValidationError):
			self.as_user(LEAD, design_points.lock_points, [self.done])
		frappe.db.set_value(TASK, self.done, "done_day", getdate())
		self.assertIsNone(self.allowed(LEAD, self.done)["change_category"])
		self.assertEqual(self.as_user(LEAD, design_points.lock_points, [self.done])["locked"], [self.done])
		seen = self.allowed(LEAD, self.done)
		self.assertEqual((seen["change_category"], seen["lock_points"]), (design_board.POINTS_LOCKED,) * 2)
		with self.assertRaises(frappe.ValidationError):
			self.as_user(LEAD, design_points.change_category, self.done, self.mug, "x")

	def test_a_task_of_another_product_on_the_design_code_follows_the_sku_and_the_role(self):
		for user, reason in ((SELLER_A, None), (LEAD_SELLER, None), (DRAWER, design_board.NO_RIGHT)):
			with self.subTest(user=user):
				self.assertEqual(self.allowed(user, self.todo)["sibling"], reason)
		self.assertEqual(self.allowed(SELLER_A, self.voided)["sibling"], design_board.NOT_NOW)
		self.assertEqual(self.allowed(SELLER_A, self.legacy_task())["sibling"], design_board.READ_ONLY)
		sku = frappe.db.get_value(TASK, self.todo, "sku_ref")
		self.assertTrue(self.new(user=SELLER_A, reuse_sku=sku, category=self.tee)["task"])
		frappe.db.set_value(SKU, sku, "design_code", "")
		self.assertEqual(self.allowed(SELLER_A, self.todo)["sibling"], "SKU này không có mã design.")
		frappe.db.set_value(SKU, sku, "design_code", "ABC1")
		frappe.db.set_value(STORE, "ABC", "status", "legacy")
		self.assertEqual(
			self.allowed(SELLER_A, self.todo)["sibling"], "Store này chưa dùng bảng thiết kế trên ERP."
		)
		frappe.db.set_value(STORE, "ABC", "status", "live")
		self.as_user(LEAD, design_task.void_sku, self.done, "Trùng mẫu")
		self.assertEqual(self.allowed(SELLER_A, self.done)["sibling"], design_board.SKU_VOID)
		with self.assertRaises(frappe.ValidationError):
			self.new(
				user=SELLER_A, reuse_sku=frappe.db.get_value(TASK, self.done, "sku_ref"), category=self.tee
			)


class TestSales(BoardCase):
	"""The orders that hold the SKU of a task, on its card, its row and its sheet."""

	def sku(self, task: str) -> str:
		return frappe.db.get_value(TASK, task, "sku")

	def sold(self, user=SELLER_A) -> dict[str, int]:
		"""`sales` of every card, row and sheet that carries it, by task; asserts that the three agree."""
		columns = self.as_user(user, design_board.board)["columns"]
		cards = {card.name: card for column in columns.values() for card in column["cards"]}
		rows = {row.name: row for row in self.as_user(user, design_board.rows, None, 0, 100)["rows"]}
		found = {name: card.sales for name, card in cards.items()}
		self.assertEqual(found, {name: rows[name].sales for name in cards})
		for name, sales in found.items():
			self.assertEqual(self.as_user(user, design_board.task, name)["task"]["sales"], sales)
		return found

	def test_it_counts_the_orders_of_the_exact_sku_and_not_the_cancelled_items(self):
		mine, other = self.sku(self.todo), self.sku(self.working)
		order_item("SALES-O1", mine)
		order_item("SALES-O1", mine, "Shipped")
		order_item("SALES-O2", mine, "Done")
		order_item("SALES-O3", mine, "Cancelled")
		order_item("SALES-O4", other, "Cancelled")
		order_item("SALES-O5", f"{mine}-X")
		sold = self.sold()
		self.assertEqual(sold[self.todo], 2)
		self.assertEqual(sold[self.working], 0)
		self.assertEqual(sold[self.done], 0)
		self.assertEqual(self.sold(LEAD)[self.todo], 2)

	def test_a_page_reads_the_orders_of_all_its_skus_in_one_go(self):
		order_item("SALES-O1", self.sku(self.todo))
		with patch.object(design_board, "_sales", wraps=design_board._sales) as read:
			rows = self.as_user(SELLER_A, design_board.rows, None, 0, 100)["rows"]
			self.assertEqual(read.call_count, 1)
			self.assertGreater(len(rows), 1)
			self.as_user(SELLER_A, design_board.column, "todo")
			self.assertEqual(read.call_count, 2)


class TestCover(BoardCase):
	def test_a_card_carries_the_public_preview_and_the_private_image_never_the_object_key(self):
		design_task.set_cover(self.todo, "/private/files/result.png", "site/abc/cover/1.webp")
		with patch.object(thumbs, "public_base", return_value="https://thumb.example.test"):
			board = self.as_user(SELLER_A, design_board.board)["columns"]
			rows = self.as_user(SELLER_A, design_board.rows, None, 0, 100)["rows"]
		cards = {card.name: card for column in board.values() for card in column["cards"]}
		for found in (cards, {row.name: row for row in rows}):
			self.assertEqual(found[self.todo]["cover"], "https://thumb.example.test/site/abc/cover/1.webp")
			self.assertEqual(found[self.todo]["cover_full"], "/private/files/result.png")
			self.assertEqual((found[self.working]["cover"], found[self.working]["cover_full"]), (None, None))
			for card in found.values():
				self.assertFalse({"cover_thumb", "cover_source"} & set(card))
		self.assertFalse(
			{"cover_thumb", "cover_source"}
			& set(self.as_user(SELLER_A, design_board.task, self.todo)["task"])
		)
		# A site without the public bucket shows no cover, and so offers no quick look either.
		with patch.object(thumbs, "public_base", return_value=None):
			cards = self.as_user(SELLER_A, design_board.column, "todo")["cards"]
		card = next(card for card in cards if card.name == self.todo)
		self.assertEqual((card["cover"], card["cover_full"]), (None, None))

	def test_the_cover_filter_keeps_only_the_tasks_with_a_picture_in_the_rows_and_their_total(self):
		design_task.set_cover(self.todo, "/private/files/result.png", "site/abc/cover/1.webp")
		everything = self.as_user(SELLER_A, design_board.rows, None, 0, 100)
		with patch.object(thumbs, "public_base", return_value="https://thumb.example.test"):
			covered = self.as_user(SELLER_A, design_board.rows, {"cover": 1}, 0, 100)
		self.assertGreater(everything["total"], 1)
		self.assertEqual([row.name for row in covered["rows"]], [self.todo])
		self.assertEqual(covered["total"], 1)
		# A task whose picture was taken away (an empty key) is not a task with a picture.
		frappe.db.set_value(TASK, self.todo, "cover_thumb", "")
		self.assertEqual(
			self.as_user(SELLER_A, design_board.rows, {"cover": 1}, 0, 100), {"rows": [], "total": 0}
		)

	def test_the_sheet_names_the_thumbnail_of_each_result_image_by_the_digest_of_its_file(self):
		result = self.as_user(DRAWER, self.private_file, b"result")
		task = self.new(designer=DRAWER)["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(DRAWER, design_task.submit, task, "in_progress", result_files=[result.name])
		url, digest = frappe.db.get_value("File", result.name, ["file_url", "content_hash"])
		with patch.object(thumbs, "public_base", return_value="https://thumb.example.test"):
			(found,) = self.as_user(SELLER_A, design_board.task, task)["rounds"]
		self.assertEqual(found["thumbs"], {url: f"https://thumb.example.test/{task_cover.thumb_key(digest)}"})
		with patch.object(thumbs, "public_base", return_value=None):
			self.assertEqual(self.as_user(SELLER_A, design_board.task, task)["rounds"][0]["thumbs"], {})
		# An image the latest edit took out keeps its thumbnail, for the round as it was before that edit.
		self.as_user(DRAWER, design_task.edit_submission, task, 1, 0, result_links=LINK, result_files=[])
		with patch.object(thumbs, "public_base", return_value="https://thumb.example.test"):
			(found,) = self.as_user(SELLER_A, design_board.task, task)["rounds"]
		self.assertEqual((found["result_files"], found["previous_files"]), (None, url))
		self.assertEqual(found["thumbs"], {url: f"https://thumb.example.test/{task_cover.thumb_key(digest)}"})


class TestMockups(BoardCase):
	"""The filter of the done tasks whose newest round shows the work on the product, and where the address of a mockup
	is given: the round it was sent with, and the card of that filter."""

	BASE = "https://thumb.example.test"

	def shown(self, *mockups: str, task: str | None = None, seen: str = "in_progress") -> str:
		"""A task handed in with a result and a mockup of each name of `mockups`."""
		if not task:
			task = self.new(designer=DRAWER)["task"]
			self.as_user(DRAWER, design_task.claim, task, "todo")
		files = [self.as_user(DRAWER, private_upload, picture(), f"{name}.png") for name in mockups]
		self.as_user(
			DRAWER,
			design_task.submit,
			task,
			seen,
			result_links=LINK,
			mockups=[file.name for file in files],
		)
		return task

	def approve(self, task: str, round_no: int = 1) -> str:
		self.as_user(SELLER_A, design_task.approve, task, round_no)
		return task

	def rows(self, user=SELLER_A, **filters) -> dict:
		return self.as_user(user, design_board.rows, {"mockup": 1, **filters}, 0, 100)

	def test_only_a_done_task_whose_newest_round_has_a_mockup_is_listed(self):
		done = self.approve(self.shown("first", "second"))
		waiting = self.shown("waiting")
		recalled = self.shown("recalled")
		self.as_user(DRAWER, design_task.recall_submission, recalled, 1, 0)
		withdrawn = self.approve(self.shown("withdrawn"))
		self.as_user(SELLER_A, design_task.withdraw_approval, withdrawn, 1, "Nhầm bản")
		older = self.shown("older")
		self.as_user(SELLER_A, design_task.return_, older, 1, "Chữ mờ")
		self.as_user(DRAWER, design_task.submit, older, "returned", result_links=LINK)
		self.approve(older, 2)
		twice = self.shown("one")
		self.as_user(SELLER_A, design_task.return_, twice, 1, "Chữ mờ")
		self.approve(self.shown("two", task=twice, seen="returned"), 2)
		found = self.rows()
		self.assertCountEqual([row.name for row in found["rows"]], [done, twice])
		self.assertEqual(found["total"], 2)
		self.assertEqual(self.as_user(SELLER_A, design_board.grid, {"mockup": 1})["total"], 2)
		self.assertEqual(self.rows(SELLER_B), {"rows": [], "total": 0})
		# Another filter narrows the list and never widens it.
		for status in ("submitted", "in_progress", "returned", "active"):
			with self.subTest(status=status):
				self.assertEqual(self.rows(status=status), {"rows": [], "total": 0})
		self.assertEqual(self.field(waiting, "has_mockup"), 1)

	def test_the_card_shows_the_first_mockup_of_the_newest_round(self):
		task = self.shown("old")
		self.as_user(SELLER_A, design_task.return_, task, 1, "Chữ mờ")
		self.approve(self.shown("first", "second", task=task, seen="returned"), 2)
		url = frappe.get_doc(TASK, task).rounds[1].mockup_files.splitlines()[0]
		digest = frappe.db.get_value("File", {"file_url": url, "attached_to_name": task}, "content_hash")
		thumb = f"{self.BASE}/{task_cover.thumb_key(digest)}"
		filters = {"mockup": 1}
		with patch.object(thumbs, "public_base", return_value=self.BASE):
			answers = {
				"rows": self.rows()["rows"],
				"by due": self.as_user(SELLER_A, design_board.rows, filters, 0, 100, "due asc")["rows"],
				"grid": self.as_user(SELLER_A, design_board.grid, filters)["rows"],
				"board": self.as_user(SELLER_A, design_board.board, filters)["columns"]["done"]["cards"],
				"column": self.as_user(SELLER_A, design_board.column, "done", filters)["cards"],
				"changed": list(
					self.as_user(SELLER_A, design_board.changed, [task], filters)["cards"].values()
				),
			}
			(plain,) = [
				row
				for row in self.as_user(SELLER_A, design_board.rows, None, 0, 100)["rows"]
				if row.name == task
			]
		for at, cards in answers.items():
			with self.subTest(at):
				self.assertEqual(
					[(c["name"], c["cover"], c["cover_full"]) for c in cards], [(task, thumb, url)]
				)
		self.assertEqual((plain["cover"], plain["cover_full"]), (None, None))
		# No preview bucket: the file itself is still there to show.
		with patch.object(thumbs, "public_base", return_value=None):
			(row,) = self.rows()["rows"]
		self.assertEqual((row["cover"], row["cover_full"]), (None, url))

	def test_the_address_of_a_mockup_is_on_its_round_only(self):
		task = self.shown("first", "second")
		urls = frappe.get_doc(TASK, task).rounds[0].mockup_files.splitlines()

		def assert_kept() -> None:
			sheet = self.as_user(SELLER_A, design_board.task, task)
			self.assertEqual(sheet["rounds"][0].pop("mockups"), urls)
			lists = [
				self.as_user(SELLER_A, design_board.rows, None, 0, 100),
				self.as_user(SELLER_A, design_board.grid),
				self.as_user(SELLER_A, design_board.board),
			]
			for at, answer in enumerate((sheet, *lists)):
				text = json.dumps(answer, default=str)
				with self.subTest(at=at):
					self.assertNotIn("has_mockup", text)
					self.assertFalse([url for url in urls if url in text])

		with patch.object(thumbs, "public_base", return_value=self.BASE):
			assert_kept()
			self.as_user(DRAWER, design_task.recall_submission, task, 1, 0)
			assert_kept()
