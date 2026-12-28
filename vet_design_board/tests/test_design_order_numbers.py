"""The number of the order beside an order task on the lists, the picture of its listing on a card without a design yet, and
the number in their search box: who may know it is vet_erp's to say,
by the rule it shows the item of the task by; and a list waits for nobody who is working on a task."""

import threading
from unittest.mock import patch

import frappe
from vet_erp.contract import design as erp_design
from vet_erp.contract import testing, thumbs
from vet_erp.contract.testing import PARTNER_ROLE

from vet_design_board import design_order, design_task, vet_contract
from vet_design_board.design_board_setup import CREATIVE_LEAD, ORDER_LINE, STORE, TASK
from vet_design_board.screens import design_board, design_queue
from vet_design_board.tests.test_design_order import APPROVER, DESIGN, DESIGNER_B, DRAWER, OrderTaskCase

ELSEWHERE = "DESBOARD-ELSEWHERE"
PARTNER, LEAD = (testing.email(f"desboard-numbers-{n}") for n in ("partner", "lead"))
WAIT = 30


class NumbersCase(OrderTaskCase):
	def setUp(self):
		super().setUp()
		self.number = self.order()
		self.task = self.first_task()

	def first_task(self) -> str:
		return self.open()["task"]

	def rows(self, user, **filters) -> dict:
		found = self.as_user(user, design_board.rows, {"scope": "order", **filters}, 0, 100, "due asc")[
			"rows"
		]
		return {row.name: row for row in found}

	def claim(self, user=DRAWER, task=None) -> None:
		self.as_user(user, design_task.claim, task or self.task, "todo", self.category)

	def outside(self, *users) -> None:
		"""None of `users` may read the order lines of the case, and all of them still read its tasks: they are limited to
		another channel store, which the store of the board is moved to."""
		for user in users:
			self.scope_to(user, ELSEWHERE)
		frappe.db.set_value(STORE, self.board_store, "channel_store", ELSEWHERE)

	def item_shown(self, user, task=None) -> bool:
		"""Whether the page of the task names the order to the person."""
		facts = self.as_user(user, design_order.line_facts, frappe.get_doc(TASK, task or self.task))
		return bool(facts and facts.get("order"))


class TestOrderNumbers(NumbersCase):
	def test_a_row_names_the_order_to_whom_the_page_of_the_task_does(self):
		for state in ("nobody has it", "claimed"):
			if state == "claimed":
				self.claim()
			for user in (DRAWER, DESIGNER_B, testing.LEAD):
				with self.subTest(state=state, user=user):
					rows = self.rows(user)
					expected = self.number if self.item_shown(user) else None
					self.assertEqual(rows[self.task]["order"], expected)
					found = self.rows(user, find=self.number)
					self.assertEqual(set(found), {self.task} if expected else set())

	def test_who_cannot_read_the_item_learns_its_order_by_claiming_the_task(self):
		self.outside(DRAWER, DESIGNER_B)
		self.assertIsNone(self.rows(DRAWER)[self.task]["order"])
		self.assertEqual(self.rows(DRAWER, find=self.number), {})
		self.claim()
		self.assertTrue(self.item_shown(DRAWER))
		self.assertEqual(self.rows(DRAWER)[self.task]["order"], self.number)
		self.assertEqual(set(self.rows(DRAWER, find=self.number)), {self.task})
		self.assertIsNone(self.rows(DESIGNER_B)[self.task]["order"])
		self.assertEqual(self.rows(DESIGNER_B, find=self.number), {})

	def test_the_item_itself_never_leaves_the_server(self):
		self.claim()
		pages = [
			self.rows(DRAWER).values(),
			self.as_user(DRAWER, design_board.grid, {"scope": "order"})["rows"],
			[
				card
				for column in self.as_user(DRAWER, design_board.board, {"scope": "order"})["columns"].values()
				for card in column["cards"]
			],
			[self.as_user(DRAWER, design_queue.summary)["next"]],
		]
		for at, rows in enumerate(pages):
			with self.subTest(page=at):
				rows = [row for row in rows if row["name"] == self.task]
				self.assertEqual([row["order"] for row in rows], [self.number])
				self.assertFalse({"order_line", "placement"} & set(rows[0]))

	def test_a_second_placement_of_the_item_is_known_only_to_who_claimed_it(self):
		back = self.open(placement="back")["task"]
		self.outside(DRAWER, DESIGNER_B)
		self.claim()
		rows = self.rows(DRAWER)
		self.assertEqual((rows[self.task]["order"], rows[back]["order"]), (self.number, None))
		self.assertEqual(set(self.rows(DRAWER, find=self.number)), {self.task})
		self.claim(DESIGNER_B, back)
		self.assertEqual(set(self.rows(DESIGNER_B, find=self.number)), {back})

	def test_a_number_finds_only_inside_the_other_filters_and_only_whole(self):
		self.claim()
		self.assertEqual(set(self.rows(DRAWER, find=f" {self.number} ")), {self.task})
		self.assertEqual(self.rows(DRAWER, find=self.number, status="paused"), {})
		self.assertEqual(self.rows(DRAWER, find=self.number[:-1]), {})
		counts = self.as_user(DRAWER, design_queue.summary, self.number)["counts"]
		self.assertEqual((counts["all"], counts["in_progress"]), (1, 1))

	def test_a_design_partner_does_not_know_the_order_of_a_task_it_reads(self):
		self.claim()
		testing.make_user(PARTNER, (PARTNER_ROLE,))
		frappe.get_doc(
			{
				"doctype": "User Permission",
				"user": PARTNER,
				"allow": "VET Channel Store",
				"for_value": self.store(),
			}
		).insert(ignore_permissions=True)
		frappe.db.set_value(STORE, self.board_store, "partner", 1)
		self.assertIsNone(self.rows(PARTNER)[self.task]["order"])
		self.assertEqual(self.rows(PARTNER, find=self.number), {})

	def test_a_page_asks_once_and_a_page_with_no_order_task_does_not_ask(self):
		self.claim()
		self.open(placement="back")
		asked = patch.object(erp_design, "order_facts_of_tasks", wraps=erp_design.order_facts_of_tasks)
		with asked as calls:
			self.assertEqual(len(self.rows(DRAWER)), 2)
			calls.assert_called_once_with([(self.line, "back"), (self.line, "front")])
			self.as_user(DRAWER, design_board.rows, {"scope": "video"})
			self.assertEqual(calls.call_count, 1)
			# The columns of the board are one page too.
			columns = self.as_user(DRAWER, design_board.board, {"scope": "order"})["columns"]
			self.assertGreater(sum(bool(column["cards"]) for column in columns.values()), 1)
			self.assertEqual(calls.call_count, 2)

	def test_the_lists_open_without_the_facts_when_vet_erp_fails(self):
		self.claim()

		secret = "the order of a person"

		def fail(_pairs):
			frappe.msgprint("what vet_erp says of it")
			raise KeyError(secret)

		pages = {
			"rows": lambda: self.rows(DRAWER).values(),
			"grid": lambda: self.as_user(DRAWER, design_board.grid, {"scope": "order"})["rows"],
			"board": lambda: self.as_user(DRAWER, design_board.board, {"scope": "order"})["columns"][
				"in_progress"
			]["cards"],
			"changed": lambda: self.as_user(DRAWER, design_board.changed, [self.task])["cards"].values(),
			"next": lambda: [self.as_user(DRAWER, design_queue.summary)["next"]],
		}
		frappe.db.set_value(
			ORDER_LINE,
			self.line,
			"channel_image_url",
			"https://cdn.shopify.com/s/files/1/0001/products/mug.png",
		)
		self.addCleanup(frappe.flags.pop, "design_order_facts_failed", None)
		said = len(frappe.local.message_log)
		with (
			patch.object(erp_design, "order_facts_of_tasks", side_effect=fail),
			patch.object(frappe, "log_error") as logged,
		):
			for at, page in pages.items():
				with self.subTest(page=at):
					card = next(card for card in page() if card["name"] == self.task)
					self.assertEqual((card["order"], card["cover"], card["cover_full"]), (None, None, None))
			# One for the whole request, kept apart from its transaction, and without what the error says.
			logged.assert_called_once()
			self.assertTrue(logged.call_args.kwargs["defer_insert"])
			self.assertIn("KeyError", logged.call_args.kwargs["message"])
			self.assertNotIn(secret, str(logged.call_args))
			frappe.flags.pop("design_order_facts_failed")  # the next request
			self.rows(DRAWER)
			self.assertEqual(logged.call_count, 2)
		self.assertEqual(len(frappe.local.message_log), said)
		self.assertEqual(self.rows(DRAWER)[self.task]["order"], self.number)

	def test_a_refusal_of_vet_erp_stays_a_refusal(self):
		self.claim()
		with (
			patch.object(erp_design, "order_facts_of_tasks", side_effect=frappe.PermissionError),
			patch.object(frappe, "log_error") as logged,
			self.assertRaises(frappe.PermissionError),
		):
			self.rows(DRAWER)
		logged.assert_not_called()

	def test_a_word_is_no_number_of_an_order(self):
		with patch.object(erp_design, "tasks_of_order_number", return_value=[]) as asked:
			self.rows(DRAWER, find="mug")
			asked.assert_not_called()
			self.rows(DRAWER, find="#1001")
			asked.assert_called_once_with("#1001")


class TestTheListingPicture(NumbersCase):
	"""The card of an order task without a design yet."""

	LISTING = "https://cdn.shopify.com/s/files/1/0001/products/mug.png"
	BASE = "https://thumb.example.test"

	def setUp(self):
		super().setUp()
		self.listing(self.LISTING)
		for name, value in (("enabled", True), ("public_base", self.BASE)):
			patcher = patch.object(thumbs, name, return_value=value)
			patcher.start()
			self.addCleanup(patcher.stop)

	def listing(self, url: str | None) -> None:
		frappe.db.set_value(
			ORDER_LINE, self.line, {"channel_image_url": url, "channel_image_scope": "variant"}
		)

	def cover(self, user=DRAWER) -> tuple:
		row = self.rows(user)[self.task]
		return row["cover"], row["cover_full"]

	def test_every_list_shows_it_until_there_is_a_design(self):
		self.claim()
		pages = {
			"rows": self.rows(DRAWER).values(),
			"grid": self.as_user(DRAWER, design_board.grid, {"scope": "order"})["rows"],
			"board": self.as_user(DRAWER, design_board.board, {"scope": "order"})["columns"]["in_progress"][
				"cards"
			],
			"changed": self.as_user(DRAWER, design_board.changed, [self.task])["cards"].values(),
			"next": [self.as_user(DRAWER, design_queue.summary)["next"]],
		}
		for at, rows in pages.items():
			with self.subTest(page=at):
				row = next(row for row in rows if row["name"] == self.task)
				self.assertTrue(row["cover"].startswith(self.LISTING))
				self.assertIsNone(row["cover_full"])
		design_task.set_cover(self.task, "/private/files/result.png", "site/abc/cover/1.webp")
		design = (f"{self.BASE}/site/abc/cover/1.webp", "/private/files/result.png")
		self.assertEqual(self.cover(), design)
		design_task.set_cover(self.task, None, None)
		self.assertTrue(self.cover()[0].startswith(self.LISTING))

	def test_an_order_without_one_keeps_the_placeholder_and_its_number(self):
		# What is no address of the store's listings is none: a customer's file is never on a card.
		for url in (None, "", "/private/files/customer.png", "https://elsewhere.example.test/customer.png"):
			with self.subTest(url=url):
				self.listing(url)
				self.assertEqual(self.cover(), (None, None))
				self.assertEqual(self.rows(DRAWER)[self.task]["order"], self.number)

	def test_who_may_not_know_the_order_sees_no_picture_of_it(self):
		self.outside(DRAWER, DESIGNER_B)
		self.assertEqual(self.cover(), (None, None))
		self.claim()
		self.assertTrue(self.cover()[0].startswith(self.LISTING))
		self.assertEqual(self.cover(DESIGNER_B), (None, None))


class TestPausedBeforeTheClaim(NumbersCase):
	"""A designer reads the customer's item once they claim the task: pausing one they were only given opens nothing."""

	def setUp(self):
		super().setUp()
		testing.make_user(LEAD, (CREATIVE_LEAD,))
		self.outside(DRAWER, DESIGNER_B)
		self.as_user(LEAD, design_task.assign, self.task, DRAWER, "todo")

	def told(self) -> list:
		"""The designer both readers of vet_erp are told."""
		return [
			design_order.of_designs([(DESIGN, "front")])[0]["designer"],
			design_order.of_lines([self.line])[0]["designer"],
		]

	def assert_closed(self, *users) -> None:
		for user in users:
			self.assertFalse(self.item_shown(user))
			self.assertIsNone(self.as_user(user, design_board.task, self.task).get("order"))
			self.assertIsNone(self.rows(user)[self.task]["order"])
			self.assertEqual(self.rows(user, find=self.number), {})

	def test_the_request_stays_closed_before_during_and_after_whoever_pauses(self):
		for user in (LEAD, DRAWER):
			with self.subTest(user=user):
				self.assert_closed(DRAWER)
				self.as_user(user, design_task.pause, self.task, "todo", "x")
				self.assertEqual(self.told(), [None, None])
				self.assertEqual(design_order.of_lines([self.line])[0]["status"], "paused")
				self.assert_closed(DRAWER)
				self.as_user(user, design_task.resume, self.task)
				self.assertEqual(self.told(), [DRAWER, DRAWER])
				self.assert_closed(DRAWER)

	def test_a_paused_task_given_to_another_opens_to_neither(self):
		self.as_user(DRAWER, design_task.pause, self.task, "todo", "x")
		self.as_user(LEAD, design_task.assign, self.task, DESIGNER_B, "paused")
		self.assertEqual(self.told(), [None, None])
		self.assert_closed(DRAWER, DESIGNER_B)

	def test_a_task_claimed_and_then_paused_stays_open_to_its_designer(self):
		self.claim()
		self.as_user(DRAWER, design_task.pause, self.task, "in_progress", "x")
		self.assertEqual(self.told(), [DRAWER, DRAWER])
		self.assertTrue(self.item_shown(DRAWER))
		self.assertEqual(self.rows(DRAWER)[self.task]["order"], self.number)
		self.as_user(
			DRAWER, design_task.unclaim, self.task, self.as_user(DRAWER, design_task.resume, self.task)
		)
		self.as_user(DRAWER, design_task.pause, self.task, "todo", "x")
		self.assertEqual(self.told(), [None, None])
		self.assert_closed(DRAWER)


class TestTasksOfItems(NumbersCase):
	"""`of_lines`, which vet_erp reads (`ORDER_DESIGN_LINE_TASKS`)."""

	def test_it_is_registered_and_gives_what_the_reader_by_design_gives(self):
		self.assertEqual(vet_contract.ORDER_DESIGN_LINE_TASKS, ("vet_design_board.design_order.of_lines",))
		self.claim()
		self.open(placement="back")
		keys = ("line", "design", "placement", "status", "fix_requested", "designer")
		by_design = design_order.of_designs([(DESIGN, "front"), (DESIGN, "back")])
		found = design_order.of_lines([self.line])
		self.assertEqual([set(row) for row in found], [set(keys)] * 2)
		self.assertCountEqual(found, [{key: row[key] for key in keys} for row in by_design])
		self.assertEqual(design_order.of_lines([]), [])
		self.assertEqual(design_order.of_lines(["no-such-line"]), [])

	def test_a_void_and_a_lark_task_are_left_out_and_a_done_one_is_not(self):
		for values, count in (
			({"status": "done"}, 1),
			({"status": "void"}, 0),
			({"status": "todo", "is_legacy": 1}, 0),
		):
			with self.subTest(values=values):
				frappe.db.set_value(TASK, self.task, values)
				self.assertEqual(len(design_order.of_lines([self.line])), count)


class TestAListWaitsForNobody(NumbersCase):
	"""A second real connection holds an order task, as a person working on it does. It is a row only that connection has
	written, so nothing is committed and its rollback removes it."""

	HELD_LINE, HELD_DESIGN = "desboard-held-line", "desboard-held-design"

	def setUp(self):
		before = frappe.db.sql("select @@session.innodb_lock_wait_timeout")[0][0]
		frappe.db.sql("set session innodb_lock_wait_timeout = 1")
		self.addCleanup(frappe.db.sql, "set session innodb_lock_wait_timeout = %s", (before,))
		super().setUp()

	def first_task(self) -> str:
		"""Written as it is: to open and to claim a task takes locks that would keep the other connection's row out."""
		return self.write(frappe.generate_hash(length=10), self.line, DESIGN, DRAWER)

	def write(self, name, line, design, designer=None) -> str:
		frappe.db.sql(
			"insert into `tabVET Design Task` (name, creation, requested_at, work_type, status, is_legacy, "
			"design_store, order_line, order_design, placement, order_key, designer) "
			"values (%s, now(), now(), 'order', 'in_progress', 0, %s, %s, %s, 'front', %s, %s)",
			(name, self.board_store, line, design, f"{design}|front", designer),
		)
		return name

	def hold_a_task(self) -> None:
		site, held, done, failure = frappe.local.site, threading.Event(), threading.Event(), []

		def run():
			frappe.init(site=site)
			frappe.connect()
			try:
				self.write("deskheld01", self.HELD_LINE, self.HELD_DESIGN)
				frappe.db.sql("select name from `tabVET Design Task` where name = 'deskheld01' for update")
				held.set()
				done.wait(WAIT)
			except Exception as error:  # read below
				failure.append(error)
				held.set()
			finally:
				frappe.db.rollback()
				frappe.destroy()

		thread = threading.Thread(target=run)
		thread.start()
		self.addCleanup(thread.join, WAIT)
		self.addCleanup(done.set)
		self.assertTrue(held.wait(WAIT))
		self.assertEqual(failure, [])

	def test_the_reader_by_item_and_the_lists_answer_while_a_task_is_held(self):
		self.hold_a_task()
		found = design_order.of_lines([self.line, self.HELD_LINE])
		self.assertEqual([(row["line"], row["designer"]) for row in found], [(self.line, DRAWER)])
		self.assertEqual(self.rows(DRAWER, find=self.number)[self.task]["order"], self.number)
		# The task is held: the reader a decision is made by waits for it.
		with self.assertRaises(frappe.QueryTimeoutError):
			design_order.of_designs([(self.HELD_DESIGN, "front")])
		# A page that only shows the tasks asks without the lock: it answers, without the row nobody committed.
		self.assertEqual(design_order.of_designs([(self.HELD_DESIGN, "front")], lock=False), [])
