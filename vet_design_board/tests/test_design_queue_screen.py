"""A designer's queue: what it holds and what is claimed beside it, that each count is the rows of its group, what is late
and due today, the task to do next, the search box, and the orders of the list that are read part by part."""

from collections.abc import Callable
from datetime import timedelta
from unittest.mock import patch

import frappe
from frappe.utils import cint, getdate, now_datetime
from vet_erp.contract import access, testing
from vet_erp.contract.testing import PARTNER_ROLE

from vet_design_board import design_order, design_task
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import FULFILLMENT, TASK
from vet_design_board.screens import design_board, design_queue
from vet_design_board.tests.design_board_testing import (
	CHANNEL_A,
	DRAWER,
	LEAD,
	LEAD_SELLER,
	OUTSIDER,
	SELLER_A,
	SELLER_B,
)
from vet_design_board.tests.test_design_board_screen import BoardCase
from vet_design_board.tests.test_design_order import APPROVER as ORDER_APPROVER
from vet_design_board.tests.test_design_order import DESIGN, OrderTaskCase
from vet_design_board.tests.test_design_order import DESIGNER_B as ORDER_DESIGNER_B
from vet_design_board.tests.test_design_order import DRAWER as ORDER_DRAWER
from vet_design_board.tests.test_design_task_flow import DRAWER_2, SELLER_DRAWER, VIDEO

QUEUE = {"assigned": "me", "open": 1, "legacy": 0}
CLAIMABLE = {"assigned": "claimable", "legacy": 0}
# The rows each tab asks for beside the filters of the queue.
TABS = {
	"all": {},
	"active": {"status": "active"},
	**{status: {"status": status} for status in design_queue.COLUMNS},
}
ORDERS = ("due asc", "due desc", "work asc", "work desc")


class Reads:
	"""Reads of the list and of the summary, through the endpoints a browser calls."""

	as_user: Callable

	def listed(self, user, filters=None, order_by="deadline") -> dict:
		return self.as_user(user, design_board.rows, filters, 0, 100, order_by)

	def names(self, user, filters=None, order_by="deadline") -> list[str]:
		return [row.name for row in self.listed(user, filters, order_by)["rows"]]

	def summary(self, user, find=None) -> dict:
		return self.as_user(user, design_queue.summary, find)

	def paged(self, user, filters, order_by: str, length: int) -> list[str]:
		"""Every row read page after page; asserts that the total never moves and is what the pages list."""
		names, totals = [], set()
		while True:
			page = self.as_user(user, design_board.rows, filters, len(names), length, order_by)
			totals.add(page["total"])
			if not page["rows"]:
				break
			names += [row.name for row in page["rows"]]
		self.assertEqual(totals, {len(names)}, order_by)
		self.assertEqual(len(set(names)), len(names), order_by)
		return names

	def assert_the_tabs_count_their_rows(self, user, find=None) -> dict[str, set[str]]:
		"""Each tab counts the rows it lists, the same tasks in every order; each task is in the tab of its column, once, and
		"active" and "all" are those of their columns. Answers the names of each tab."""
		counts = self.summary(user, find)["counts"]
		self.assertEqual(set(counts), set(TABS))
		held = {}
		for tab, more in TABS.items():
			filters = {**QUEUE, **more, **({"find": find} if find else {})}
			for order_by in ORDERS:
				with self.subTest(tab=tab, find=find, order_by=order_by):
					page = self.listed(user, filters, order_by)
					names = [row.name for row in page["rows"]]
					self.assertEqual((page["total"], len(names)), (counts[tab], counts[tab]))
					self.assertEqual(len(set(names)), len(names))
					self.assertEqual(held.setdefault(tab, set(names)), set(names))
					if tab in design_queue.COLUMNS:
						self.assertEqual(
							{flow.column_of(r.status, r.fix_requested) for r in page["rows"]} - {tab}, set()
						)
		self.assertEqual(held["active"], held["returned"] | held["in_progress"])
		self.assertEqual(held["all"], set().union(*(held[column] for column in design_queue.COLUMNS)))
		return held

	def assert_the_tabs_hold(self, user, expected: dict[str, set[str]], find=None) -> None:
		"""The tabs hold the tasks of `expected`, by column (a column it leaves out holds none)."""
		held = self.assert_the_tabs_count_their_rows(user, find)
		self.assertEqual(
			{column: held[column] for column in design_queue.COLUMNS},
			{column: expected.get(column, set()) for column in design_queue.COLUMNS},
		)


class TestWhatTheQueueHolds(Reads, BoardCase):
	def test_it_is_the_open_tasks_given_to_the_reader(self):
		free = self.new(**VIDEO)["task"]
		given = self.new(**VIDEO, designer=DRAWER_2)["task"]
		lark = self.legacy_task()
		frappe.db.set_value(TASK, lark, "designer", DRAWER)
		self.assertEqual(
			set(self.names(DRAWER, QUEUE)), {self.todo, self.working, self.handed_in, self.returned}
		)
		self.assertEqual(self.names(DRAWER_2, QUEUE), [given])
		self.assertNotIn(free, self.names(DRAWER, QUEUE))

	def test_claimable_is_what_nobody_holds_and_the_reader_may_claim(self):
		video, gone = self.new(**VIDEO)["task"], self.new(**VIDEO)["task"]
		self.new(**VIDEO, designer=DRAWER_2)
		general = self.new()["task"]
		lark = self.legacy_task()
		frappe.db.set_value(TASK, lark, "work_type", "video")
		self.as_user(SELLER_A, design_task.void, gone, "todo", "Khách huỷ")
		self.assertFalse(frappe.db.get_value(TASK, general, "designer"))
		found = self.listed(DRAWER, CLAIMABLE, "due asc")
		self.assertEqual([row.name for row in found["rows"]], [video])
		# What the list holds is what the card offers to claim.
		self.assertTrue(all(row.claimable for row in found["rows"]))
		# A general task nobody holds is in neither list: the Creative Lead gives it out.
		self.assertNotIn(general, self.names(DRAWER, QUEUE))
		self.assertEqual(self.names(DRAWER, {"assigned": "claimable"}), [video])
		# The older word asks for no status: what is void is in it too, unless `open` leaves it out.
		mine = {row.name for row in self.listed(DRAWER)["rows"] if row.designer == DRAWER}
		self.assertEqual(set(self.names(DRAWER, {"assigned": "me_or_claimable"})), mine | {video, gone})

	def test_claiming_moves_a_task_from_one_list_to_the_other(self):
		video = self.new(**VIDEO)["task"]

		def held() -> tuple:
			lists = (
				self.names(DRAWER, CLAIMABLE),
				self.names(DRAWER, QUEUE),
				self.names(DRAWER_2, CLAIMABLE),
			)
			return tuple(names.count(video) for names in lists)

		self.assertEqual(held(), (1, 0, 1))
		self.as_user(DRAWER, design_task.claim, video, "todo")
		self.assertEqual(held(), (0, 1, 0))
		self.as_user(DRAWER, design_task.unclaim, video, "in_progress")
		self.assertEqual(held(), (1, 0, 1))

	def test_a_task_of_a_store_out_of_reach_is_in_neither(self):
		near = self.new(**VIDEO)["task"]
		far = self.new(user=LEAD_SELLER, design_store="XYZ", **VIDEO)["task"]
		# A designer works for every store; one who is also a seller is held to the stores of the seller.
		for user, seen in ((DRAWER, {near, far}), (SELLER_DRAWER, {near})):
			with self.subTest(user=user):
				self.assertEqual(set(self.names(user, CLAIMABLE)), seen)
				self.assertEqual(self.as_user(user, design_queue.claimable_count), len(seen))
		frappe.db.set_value(TASK, {"name": ["in", [near, far]]}, "designer", SELLER_DRAWER)
		self.assert_the_tabs_hold(SELLER_DRAWER, {"todo": {near}})

	def test_active_is_what_is_being_drawn_and_what_came_back(self):
		self.assertEqual(
			set(self.names(DRAWER, {"assigned": "me", "status": "active"})), {self.working, self.returned}
		)

	def test_the_assigned_filter_takes_no_other_word_and_asked_does_not_take_these(self):
		for filters in ({"assigned": "xyz"}, {"asked": "me_or_claimable"}, {"asked": "claimable"}):
			with self.subTest(filters=filters):
				self.assertRaises(frappe.ValidationError, self.listed, DRAWER, filters)


class TestFind(Reads, BoardCase):
	def test_it_finds_the_start_of_a_sku_even_one_that_reads_as_a_task_id(self):
		frappe.db.set_value(TASK, self.todo, "sku", "MUGABCDEF123")
		frappe.db.set_value(TASK, self.working, "sku", "MUGABCDEF199")
		self.assertTrue(design_board.TASK_ID.fullmatch("MUGABCDEF1"))
		self.assertEqual(set(self.names(DRAWER, {"find": " MUGABCDEF1 "})), {self.todo, self.working})
		self.assert_the_tabs_count_their_rows(DRAWER, "MUGABCDEF1")

	def test_it_finds_a_task_by_its_whole_id_among_the_other_filters(self):
		self.assertEqual(self.names(DRAWER, {"find": self.todo}), [self.todo])
		self.assertEqual(self.names(DRAWER, {"find": self.todo, "status": "paused"}), [])
		self.assertEqual(self.names(DRAWER, {"find": self.todo[:-1]}), [])
		self.assertEqual(self.summary(DRAWER, self.todo)["counts"]["all"], 1)
		self.assert_the_tabs_count_their_rows(DRAWER, self.todo)
		# The search box of the board stays the start of a SKU alone.
		self.assertEqual(self.names(DRAWER, {"q": self.todo}), [])

	def test_wildcards_are_plain_text_and_an_empty_text_is_no_filter(self):
		frappe.db.set_value(TASK, self.todo, "sku", "50%_OFF")
		self.assertEqual(self.names(DRAWER, {"find": "50%_"}), [self.todo])
		for text in ("%", "_", "50_"):
			with self.subTest(text=text):
				self.assertEqual(self.names(DRAWER, {"find": text}), [])
		self.assertEqual(self.names(DRAWER, {"find": "  "}), self.names(DRAWER))

	def test_a_text_that_is_not_text_is_refused(self):
		for wrong in (5, ["MUG"], {"like": "%"}, True):
			with self.subTest(find=wrong):
				self.assertRaises(frappe.ValidationError, self.listed, DRAWER, {"find": wrong})

	def test_the_id_of_a_task_of_another_store_answers_as_one_that_does_not_exist(self):
		far = self.new(user=LEAD_SELLER, design_store="XYZ", **VIDEO)["task"]
		near = self.new(**VIDEO)["task"]
		frappe.db.set_value(TASK, {"name": ["in", [near, far]]}, "designer", SELLER_DRAWER)
		self.assertEqual(self.names(DRAWER, {"legacy": 0, "find": far}), [far])

		def answer(text: str) -> tuple:
			found = self.listed(SELLER_DRAWER, {**QUEUE, "find": text})
			return ([row.name for row in found["rows"]], found["total"], self.summary(SELLER_DRAWER, text))

		missing = "zzzzzzzzzz"
		self.assertEqual(answer(far), answer(missing))
		self.assertEqual(answer(far)[:2], ([], 0))
		# An id that is also the start of a SKU the person sees finds that SKU, and nothing more.
		for text in (far, missing):
			with self.subTest(text=text):
				frappe.db.set_value(TASK, near, "sku", f"{text}-1")
				self.assertEqual(answer(text)[:2], ([near], 1))
				self.assertEqual(answer(text)[2]["counts"]["all"], 1)

	def test_a_sku_that_reads_as_the_id_of_a_hidden_task_finds_only_what_the_person_sees(self):
		far = self.new(user=LEAD_SELLER, design_store="XYZ", **VIDEO)["task"]
		near = self.new(**VIDEO)["task"]
		other = self.new(**VIDEO)["task"]
		frappe.db.set_value(TASK, near, "sku", f"{far}-1")
		frappe.db.set_value(TASK, {"name": ["in", [near, far, other]]}, "designer", SELLER_DRAWER)
		self.assert_the_tabs_hold(SELLER_DRAWER, {"todo": {near}}, far)
		# Who sees both stores finds the one by its id and the other by its SKU.
		self.assertEqual(set(self.names(DRAWER, {"legacy": 0, "find": far})), {near, far})


class TestSummary(Reads, BoardCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		cls.partner, cls.coordinator = testing.email("queue-partner"), testing.email("queue-coordinator")
		testing.make_user(cls.partner, (PARTNER_ROLE,))
		testing.make_user(cls.coordinator, ("VET Coordinator",))
		for user in (cls.partner, cls.coordinator):
			frappe.get_doc(
				{
					"doctype": "User Permission",
					"user": user,
					"allow": "VET Channel Store",
					"for_value": CHANNEL_A,
				}
			).insert(ignore_permissions=True)

	def test_each_tab_holds_the_tasks_of_its_column_in_every_order(self):
		soon = now_datetime() + timedelta(days=1)
		# Nobody's yet: in no tab.
		self.new(**VIDEO)
		dated, undated = self.done_task(), self.done_task()
		for name, deadline in ((dated, soon), (undated, None)):
			frappe.db.set_value(TASK, name, {"work_type": "order", "fix_requested": 1, "deadline": deadline})
		frappe.db.set_value(TASK, self.paused, "designer", DRAWER)
		frappe.db.set_value(TASK, self.todo, "deadline", soon)
		frappe.db.set_value(TASK, self.working, "deadline", None)
		# Given to the reader, but Lark's: it is theirs on the board, and never in the queue.
		lark = self.legacy_task("in_progress")
		frappe.db.set_value(TASK, lark, "designer", DRAWER)
		self.assertIn(lark, self.names(DRAWER, {"assigned": "me", "status": "active"}))
		self.assert_the_tabs_hold(
			DRAWER,
			{
				"todo": {self.todo},
				"returned": {self.returned, dated, undated},
				"in_progress": {self.working},
				"submitted": {self.handed_in},
				"paused": {self.paused},
			},
		)

	def test_late_due_today_and_next_count_nothing_of_a_store_out_of_reach(self):
		now = now_datetime().replace(hour=15, minute=0, second=0, microsecond=0)
		tonight = now.replace(hour=23, minute=59, second=59)
		clock = patch.object(design_queue, "now_datetime", return_value=now)
		clock.start()
		self.addCleanup(clock.stop)
		made = {}
		for key, store, deadline in (
			("far_late", "XYZ", now - timedelta(days=5)),
			("far_today", "XYZ", tonight),
			("far_own", "XYZ", now - timedelta(days=9)),
			("near_late", "ABC", now - timedelta(days=2)),
			("near_today", "ABC", tonight),
		):
			made[key] = self.new(user=LEAD_SELLER, design_store=store, **VIDEO)["task"]
			frappe.db.set_value(TASK, made[key], {"deadline": deadline, "designer": SELLER_DRAWER})
		# Their own work under way, in a store that is no longer theirs.
		frappe.db.set_value(TASK, made["far_own"], "status", "in_progress")
		held = self.summary(SELLER_DRAWER)
		self.assertEqual((held["overdue"], held["due_today"], held["next"].name), (1, 1, made["near_late"]))
		self.assertEqual(self.as_user(SELLER_DRAWER, design_queue.menu_count), 2)
		# The same tasks in the hands of a designer held to no store: they are there to be seen.
		frappe.db.set_value(TASK, {"name": ["in", list(made.values())]}, "designer", DRAWER_2)
		free = self.summary(DRAWER_2)
		self.assertEqual((free["overdue"], free["due_today"], free["next"].name), (3, 2, made["far_own"]))

	def test_only_what_waits_for_the_designer_is_late_or_due_today(self):
		now = now_datetime().replace(hour=15, minute=0, second=0, microsecond=0)
		morning, tonight = now.replace(hour=9), now.replace(hour=21)
		midnight = now.replace(hour=0) + timedelta(days=1)
		frappe.db.set_value(TASK, {"designer": DRAWER}, "deadline", None)

		def late_and_today(**deadlines) -> tuple[int, int]:
			for field, value in deadlines.items():
				frappe.db.set_value(TASK, getattr(self, field), "deadline", value)
			with patch.object(design_queue, "now_datetime", return_value=now):
				found = self.summary(DRAWER)
			return found["overdue"], found["due_today"]

		frappe.db.set_value(TASK, self.paused, "designer", DRAWER)
		self.assertEqual(late_and_today(), (0, 0))
		# Handed in and past its deadline, paused and due today: neither waits for the designer.
		self.assertEqual(late_and_today(handed_in=morning, paused=tonight), (0, 0))
		# Due this morning, read in the afternoon: late, and not due today as well.
		self.assertEqual(late_and_today(working=morning), (1, 0))
		self.assertEqual(late_and_today(todo=tonight), (1, 1))
		# At its very minute it is not late yet; at midnight the day is over.
		self.assertEqual(late_and_today(working=now), (0, 2))
		self.assertEqual(late_and_today(returned=midnight), (0, 2))
		self.assertEqual(late_and_today(returned=midnight - timedelta(seconds=1)), (0, 3))

	def test_next_reads_one_row_a_part_and_counts_nothing(self):
		same = now_datetime().replace(microsecond=0) + timedelta(days=1)
		first, second = sorted(self.new(**VIDEO, designer=DRAWER_2)["task"] for _ in range(2))
		frappe.db.set_value(TASK, {"name": ["in", [first, second]]}, "deadline", same)

		def read() -> tuple:
			with (
				patch.object(design_board, "_by_column", side_effect=AssertionError("counted")),
				patch.object(design_board, "_cards", side_effect=design_board._cards) as cards,
			):
				found = self.as_user(DRAWER_2, design_queue._next)
			return (found and found.name, [len(call.args[0]) for call in cards.call_args_list])

		# Of one deadline the name decides; a miss builds no card.
		self.assertEqual(read(), (first, [1]))
		frappe.db.set_value(TASK, {"name": ["in", [first, second]]}, "deadline", None)
		self.assertEqual(read(), (first, [1]))
		frappe.db.delete(TASK, {"work_type": "video"})
		self.assertEqual(read(), (None, []))

	def test_each_count_is_the_rows_of_its_tab_and_a_column_with_none_is_zero(self):
		self.assert_the_tabs_count_their_rows(DRAWER)
		counts = self.summary(DRAWER)["counts"]
		self.assertEqual(counts["all"], sum(counts[status] for status in design_queue.COLUMNS))
		self.assertEqual((counts["active"], counts["paused"]), (2, 0))
		# A person who holds nothing reads zeros, not a missing key.
		self.new(**VIDEO)
		empty = self.summary(DRAWER_2)
		self.assertEqual(empty["counts"], dict.fromkeys(TABS, 0))
		self.assertEqual((empty["overdue"], empty["due_today"], empty["next"]), (0, 0, None))

	def test_late_and_due_today_and_next_do_not_follow_the_search_box(self):
		now = now_datetime().replace(hour=15, minute=0, second=0, microsecond=0)
		clock = patch.object(design_queue, "now_datetime", return_value=now)
		clock.start()
		self.addCleanup(clock.stop)
		frappe.db.set_value(TASK, {"designer": DRAWER}, "deadline", now + timedelta(days=9))
		frappe.db.set_value(TASK, self.working, "deadline", now - timedelta(days=2))
		frappe.db.set_value(TASK, self.todo, "deadline", now.replace(hour=23, minute=59, second=59))
		# Late by the clock, but done: nobody works on it.
		frappe.db.set_value(TASK, self.done, "deadline", now - timedelta(days=2))
		whole = self.summary(DRAWER)
		self.assertEqual((whole["overdue"], whole["due_today"]), (1, 1))
		self.assertEqual(whole["next"].name, self.working)
		searched = self.summary(DRAWER, "NO-SUCH-SKU")
		self.assertEqual(searched["counts"]["all"], 0)
		self.assertEqual({**searched, "counts": None}, {**whole, "counts": None})

	def test_next_is_the_readers_own_work_first_and_a_deadline_wins_in_a_group(self):
		now = now_datetime()
		video = self.new(**VIDEO, designer=DRAWER)["task"]
		# Nobody's yet and the most urgent of all: it is not theirs to go on with.
		frappe.db.set_value(TASK, self.new(**VIDEO)["task"], "deadline", now - timedelta(days=3))

		def due(**days) -> None:
			for field, value in days.items():
				name = video if field == "video" else getattr(self, field)
				frappe.db.set_value(
					TASK, name, "deadline", now + timedelta(days=value) if value is not None else None
				)

		def following() -> str | None:
			found = self.summary(DRAWER)["next"]
			return found and found.name

		due(working=None, returned=5, todo=1, video=2)
		self.assertEqual(following(), self.returned)
		# Under way with no deadline still comes before a new task that has one.
		frappe.db.set_value(TASK, self.returned, "status", "submitted")
		self.assertEqual(following(), self.working)
		frappe.db.set_value(TASK, self.working, "status", "paused")
		self.assertEqual(following(), self.todo)
		due(todo=None)
		self.assertEqual(following(), video)
		frappe.db.set_value(TASK, video, "designer", DRAWER_2)
		self.assertEqual(following(), self.todo)
		frappe.db.set_value(TASK, self.todo, "status", "submitted")
		self.assertIsNone(following())

	def test_next_is_a_card(self):
		found = self.summary(DRAWER)["next"]
		self.assertIn("category_name", found)
		self.assertNotIn("cover_thumb", found)

	def test_it_is_for_the_people_who_work_design_tasks(self):
		self.assertTrue(access.is_partner(self.partner))
		# Fulfillment hands print files to the board and works none of its tasks.
		self.assertTrue(access.allows(FULFILLMENT, self.coordinator))
		for user in (OUTSIDER, SELLER_A, self.partner, self.coordinator):
			with self.subTest(user=user):
				self.assertFalse(access.allows(design_queue.WORK, user))
				self.assertRaises(frappe.PermissionError, self.summary, user)


class TestMenuCounts(Reads, BoardCase):
	"""The numbers beside "Việc thiết kế" and "Yêu cầu thiết kế" in the menu."""

	def test_the_queue_counts_what_waits_for_the_designer(self):
		frappe.db.set_value(TASK, self.paused, "designer", DRAWER)
		self.new(**VIDEO)
		counts = self.summary(DRAWER)["counts"]
		self.assertEqual((counts["all"], counts["submitted"], counts["paused"]), (5, 1, 1))
		self.assertEqual(self.as_user(DRAWER, design_queue.menu_count), 3)
		self.assertEqual(self.as_user(DRAWER_2, design_queue.menu_count), 0)

	def test_the_claimable_count_is_the_total_of_its_list(self):
		for made in range(3):
			self.assertEqual(self.as_user(DRAWER, design_queue.claimable_count), made)
			self.assertEqual(self.listed(DRAWER, CLAIMABLE, "due asc")["total"], made)
			self.new(**VIDEO)

	def test_both_are_for_the_people_who_work_design_tasks(self):
		for user in (OUTSIDER, SELLER_A):
			for method in (design_queue.menu_count, design_queue.claimable_count):
				with self.subTest(user=user, method=method.__name__):
					self.assertRaises(frappe.PermissionError, self.as_user, user, method)


class TestLibrary(Reads, BoardCase):
	"""What the design library asks `rows` for."""

	def test_it_holds_the_finished_designs_with_a_picture_of_the_stores_of_the_person(self):
		library = {"status": "done", "cover": 1, "legacy": 0}
		# Finished, but with no picture to show.
		self.assertEqual(self.names(SELLER_A, library, "done_day desc"), [])
		for name in (self.done, self.todo):
			frappe.db.set_value(TASK, name, "cover_thumb", f"thumb/{name}")
		self.assertEqual(self.names(SELLER_A, library, "done_day desc"), [self.done])
		self.assertEqual(self.names(SELLER_B, library, "done_day desc"), [])
		self.assertEqual(self.names(SELLER_A, {**library, "design_store": "XYZ"}, "done_day desc"), [])
		# A fix is asked of it: its file is not the final one.
		frappe.db.set_value(TASK, self.done, {"work_type": "order", "fix_requested": 1})
		self.assertEqual(self.names(SELLER_A, library, "done_day desc"), [])


class TestOrders(Reads, BoardCase):
	"""`due`, `work`, `open_first` and `designer`, read part by part."""

	def setUp(self):
		super().setUp()
		frappe.db.delete(TASK)
		at = now_datetime().replace(microsecond=0)
		soon, later = at + timedelta(days=1), at + timedelta(days=3)
		self.rows = {}
		# Three tasks of one deadline and three with none in a status, so a page of two or of four ends inside each.
		for status, deadlines in (
			("todo", (soon, soon, soon, later, None, None, None)),
			("returned", (later, None)),
			("in_progress", (soon, None)),
			# No task at all in "submitted": an empty part between two others.
			("paused", (None,)),
			("done", (soon, None)),
			("void", (later,)),
		):
			for deadline in deadlines:
				name = self.new()["task"]
				frappe.db.set_value(TASK, name, {"status": status, "deadline": deadline})
				self.rows[name] = (status, deadline)
		# Done long ago, so the board's "Xong" no longer holds it: the list still does.
		old = getdate() - timedelta(days=design_board.DONE_DAYS + 9)
		frappe.db.set_value(TASK, {"status": "done"}, "done_day", old)

	def expected(self, order_by: str) -> list[str]:
		field, _, direction = order_by.partition(" ")
		down = direction == "desc"

		def dated(names: list[str], reverse: bool) -> list[str]:
			names = sorted(names)
			have = [name for name in names if self.rows[name][1]]
			# Stable: the names of one deadline keep going up in both directions.
			have.sort(key=lambda name: self.rows[name][1], reverse=reverse)
			return have + [name for name in names if not self.rows[name][1]]

		if field == "due":
			return dated(list(self.rows), down)
		if field == "open_first":
			closed = [name for name, (status, _) in self.rows.items() if status in ("done", "void")]
			# The day a task was done, the newest first; a void one has none.
			days = {name: str(frappe.db.get_value(TASK, name, "done_day") or "") for name in closed}
			opened = [name for name in self.rows if name not in closed]
			return dated(opened, False) + sorted(closed, key=lambda name: (days[name], name), reverse=True)
		ranks = design_board.WORK_RANK[::-1] if down else design_board.WORK_RANK
		return [
			name
			for status in ranks
			for name in dated([n for n, (held, _) in self.rows.items() if held == status], False)
		]

	def test_every_page_of_every_order_adds_up_to_each_task_once_in_that_order(self):
		for order_by in ("due", "due asc", "due desc", "work", "work asc", "work desc", "open_first"):
			for length in (1, 2, 4, 5, 100):
				with self.subTest(order_by=order_by, length=length):
					self.assertEqual(self.paged(LEAD, None, order_by, length), self.expected(order_by))

	def test_a_task_with_no_deadline_is_last_by_deadline_and_stays_in_its_rank_by_work(self):
		for order_by in ("due asc", "due desc"):
			names = self.names(LEAD, None, order_by)
			flags = [self.rows[name][1] is None for name in names]
			self.assertEqual(flags, sorted(flags), order_by)
		statuses = [self.rows[name] for name in self.names(LEAD, None, "work")]
		self.assertEqual(statuses[1], ("returned", None))
		self.assertEqual(statuses[2][0], "todo")
		self.assertIsNotNone(statuses[2][1])

	def test_the_filters_and_the_mine_group_narrow_every_part(self):
		for name in list(self.rows)[::2]:
			frappe.db.set_value(TASK, name, "designer", DRAWER)
		either = {
			"match": "any",
			"rows": [{"field": "status", "op": "is", "value": value} for value in ("todo", "done")],
		}
		for filters in ({"mine": 1}, {"designer": DRAWER, "open": 1}, {"cond": either}, {"status": "active"}):
			for order_by in ("due", "work desc", "open_first"):
				with self.subTest(filters=filters, order_by=order_by):
					kept = set(self.names(DRAWER, filters))
					self.assertTrue(0 < len(kept) < len(self.rows))
					self.assertEqual(
						self.paged(DRAWER, filters, order_by, 3),
						[name for name in self.expected(order_by) if name in kept],
					)

	def test_no_part_is_sorted_in_memory_where_a_cap_would_hide_the_last_rows(self):
		with (
			patch.object(design_board, "_grid_lean", side_effect=AssertionError("read into memory")),
			patch.object(design_board, "GRID_LEAN_MAX", 2),
		):
			for order_by in ("due", "work", "open_first"):
				self.assertEqual(self.paged(LEAD, None, order_by, 4), self.expected(order_by))
			self.assertEqual(set(self.paged(LEAD, None, "designer", 4)), set(self.rows))
			self.assertEqual(set(self.paged(LEAD, None, "theme desc", 4)), set(self.rows))

	def test_open_first_puts_the_lark_rows_after_the_open_tasks_of_the_board(self):
		lark = [name for name, (status, _) in self.rows.items() if status == "todo"][:2]
		for name in lark:
			frappe.db.set_value(TASK, name, "is_legacy", 1)
		names = self.names(LEAD, None, "open_first")
		dated = [name for name in names if self.rows[name][0] not in ("done", "void") and self.rows[name][1]]
		self.assertEqual(set(dated[-2:]), set(lark))

	def test_the_open_and_the_closed_part_hold_under_every_filter_of_the_list(self):
		day = str(getdate())
		one = {"match": "all", "rows": [{"field": "status", "op": "is_not", "value": "paused"}]}
		for filters in (
			{"open": 1},
			{"all_done": 1},
			{"legacy": 0},
			{"legacy": 1},
			{"status": "done"},
			{"status": "active"},
			{"due": "overdue"},
			{"due": "week"},
			{"unassigned": 1},
			{"assigned": "me_or_claimable"},
			{"assigned": "claimable"},
			{"asked": "me"},
			{"from": day, "to": day},
			{"done_from": "2020-01-01", "done_to": day},
			{"scope": "templates"},
			{"scope": "internal"},
			{"scope": "video"},
			{"scope": "order"},
			{"find": "MUG"},
			{"theme": "a"},
			{"priority": 1},
			{"cover": 1},
			{"cond": one},
			{"mine": 1, "cond": one, "due": "week"},
		):
			with self.subTest(filters=filters):
				kept = set(self.names(LEAD, filters))
				self.assertEqual(
					self.paged(LEAD, filters, "open_first", 3),
					[name for name in self.expected("open_first") if name in kept],
				)

	def test_by_designer_the_names_stand_in_order_and_the_tasks_nobody_holds_are_last(self):
		for at, name in enumerate(self.rows):
			frappe.db.set_value(TASK, name, "designer", (DRAWER, DRAWER_2, None)[at % 3])
		self.assertEqual(len(self.paged(LEAD, None, "designer", 2)), len(self.rows))
		for order_by in ("designer asc", "designer desc"):
			rows = self.listed(LEAD, None, order_by)["rows"]
			held = [design_board._fold(row["designer_name"]) for row in rows if row["designer"]]
			self.assertEqual(held, sorted(held, reverse=order_by.endswith("desc")))
			flags = [row["designer"] is None or row["designer"] == "" for row in rows]
			self.assertEqual(flags, sorted(flags))

	def test_a_design_partner_reads_every_order_and_no_user_id(self):
		frappe.db.set_value(TASK, {"status": "todo"}, "designer", DRAWER)
		with patch.object(design_board.access, "is_partner", return_value=True):
			for order_by in ("open_first", "designer", "theme"):
				self.assertEqual(set(self.paged(LEAD, None, order_by, 4)), set(self.rows))
			held = {row["designer"] for row in self.listed(LEAD, None, "designer")["rows"] if row["designer"]}
		self.assertEqual(len(held), 1)
		self.assertNotIn(DRAWER, held)

	def test_a_sort_that_is_none_is_refused(self):
		for order_by in ("due sideways", "work asc, name", "active"):
			with self.subTest(order_by=order_by):
				self.assertRaises(frappe.ValidationError, self.names, LEAD, None, order_by)


class TestOrderTasks(Reads, OrderTaskCase):
	"""An order task nobody holds is there to be claimed; one done with a fix asked of it is work again."""

	def pending_fix(self) -> str:
		task = self.claimed()
		self.hand_in(task)
		self.as_user(ORDER_APPROVER, design_order.request_fix, DESIGN, "front", "Cạnh bị cắt")
		row = frappe.db.get_value(TASK, task, ["status", "fix_requested"], as_dict=True)
		self.assertEqual((row.status, cint(row.fix_requested)), ("done", 1))
		return task

	def test_an_order_task_nobody_holds_is_in_no_queue_until_it_is_claimed(self):
		task = self.open()["task"]
		for user in (ORDER_DRAWER, ORDER_DESIGNER_B):
			with self.subTest(user=user):
				self.assertEqual((self.names(user, QUEUE), self.names(user, CLAIMABLE)), ([], [task]))
				found = self.summary(user)
				self.assertEqual((found["counts"]["all"], found["next"]), (0, None))
				self.assertEqual(self.as_user(user, design_queue.claimable_count), 1)
		self.as_user(ORDER_DRAWER, design_task.claim, task, "todo", self.category)
		self.assertEqual((self.names(ORDER_DRAWER, QUEUE), self.names(ORDER_DRAWER, CLAIMABLE)), ([task], []))
		self.assertEqual(
			(self.names(ORDER_DESIGNER_B, QUEUE), self.names(ORDER_DESIGNER_B, CLAIMABLE)), ([], [])
		)

	def test_a_pending_fix_past_its_deadline_is_late_once(self):
		task = self.pending_fix()
		frappe.db.set_value(TASK, task, "deadline", now_datetime() - timedelta(hours=1))
		found = self.summary(ORDER_DRAWER)
		self.assertEqual((found["overdue"], found["due_today"]), (1, 0))
		self.assertEqual(self.as_user(ORDER_DRAWER, design_queue.menu_count), 1)

	def test_a_pending_fix_is_counted_and_listed_as_work_that_came_back(self):
		task = self.pending_fix()
		self.assertEqual(self.names(ORDER_DRAWER, {**QUEUE, "status": "active"}), [task])
		self.assertEqual(self.names(ORDER_DRAWER, {**QUEUE, "status": "returned"}), [task])
		found = self.summary(ORDER_DRAWER)
		self.assertEqual((found["counts"]["returned"], found["counts"]["active"]), (1, 1))
		self.assertEqual(found["next"].name, task)
		self.assert_the_tabs_count_their_rows(ORDER_DRAWER)
		for order_by in ("due", "work", "open_first", "designer"):
			self.assertEqual(self.paged(ORDER_DRAWER, QUEUE, order_by, 1), [task])
		# Among every task of the list it stands with the open ones, before what is really done.
		closed = self.open(placement="back")["task"]
		frappe.db.set_value(TASK, closed, {"status": "done", "done_day": getdate()})
		names = self.paged(ORDER_DRAWER, None, "open_first", 1)
		self.assertLess(names.index(task), names.index(closed))
		# Once the fix is taken back it is done, and the queue holds it no more.
		self.as_user(ORDER_APPROVER, design_task.cancel_fix, task, "done")
		self.assertEqual(self.summary(ORDER_DRAWER)["counts"]["all"], 0)

	def test_a_suggestion_says_that_a_fix_is_asked_of_a_done_task(self):
		task = self.pending_fix()
		frappe.db.set_value(TASK, task, "sku", "MUG-ORDFIX1")

		def suggested() -> list[dict]:
			return self.as_user(ORDER_DRAWER, design_board.suggest, "q", {"q": "MUG-ORDF"})

		found = suggested()
		self.assertEqual([row["name"] for row in found], [task])
		self.assertEqual((found[0]["status"], found[0]["fix_requested"]), ("done", 1))
		self.assertEqual(flow.column_of(found[0]["status"], found[0]["fix_requested"]), flow.RETURNED)
		# `q` is still the start of a SKU, never a task id.
		self.assertEqual(self.as_user(ORDER_DRAWER, design_board.suggest, "q", {"q": task}), [])
		self.as_user(ORDER_APPROVER, design_task.cancel_fix, task, "done")
		self.assertEqual(suggested()[0]["fix_requested"], 0)
