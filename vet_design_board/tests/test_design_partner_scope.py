"""A design partner works on the board stores of its own channel stores only: never another partner's, VET's or a store
with no channel store, and without a store it sees nothing. VET sellers do not see the partners' stores."""

import json
from unittest.mock import patch

import frappe
from frappe.auth import validate_auth
from vet_erp.contract import access, testing
from vet_erp.contract.testing import PARTNER_ROLE
from werkzeug.test import EnvironBuilder
from werkzeug.wrappers import Request

from vet_design_board import brief_image, design_pins, design_sku, design_task, design_withdraw, task_cover
from vet_design_board.design_board_setup import PIN, SKU, STORE, TASK
from vet_design_board.design_lark import NO_NAME
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import (
	DRAWER,
	LEAD,
	SELLER_A,
	channel_store,
	order_item,
)
from vet_design_board.tests.test_design_task_flow import DRAWER_2, LINK, TaskCase, file_bytes
from vet_design_board.vet_contract import PARTNER_METHODS

PARTNER_A, PARTNER_B, PARTNER_NONE, PARTNER_TWO = (
	testing.email(f"desboard-{n}") for n in ("partner-a", "partner-b", "partner-none", "partner-two")
)
CHANNEL_PA, CHANNEL_PB = "DESBOARD-PA", "DESBOARD-PB"
STORES = {"ABC", "PTA", "PTB", "NOCH"}


class TestPartnerScope(TaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		for channel in (CHANNEL_PA, CHANNEL_PB):
			channel_store(channel)
		for user, channels in (
			(PARTNER_A, (CHANNEL_PA,)),
			(PARTNER_B, (CHANNEL_PB,)),
			(PARTNER_NONE, ()),
			(PARTNER_TWO, (CHANNEL_PA, CHANNEL_PB)),
		):
			testing.make_user(user, (PARTNER_ROLE,))
			for channel in channels:
				frappe.get_doc(
					{
						"doctype": "User Permission",
						"user": user,
						"allow": "VET Channel Store",
						"for_value": channel,
					}
				).insert(ignore_permissions=True)

	def setUp(self):
		super().setUp()
		self.store("PTA", CHANNEL_PA, partner=1)
		self.store("PTB", CHANNEL_PB, partner=1)
		self.store("NOCH", None)
		self.theirs = self.new(user=PARTNER_B, design_store="PTB")["task"]
		self.vets = self.new()["task"]

	def names(self, user, doctype) -> set[str]:
		return set(self.as_user(user, frappe.get_list, doctype, pluck="name", limit=500))

	def test_a_partner_sees_only_its_stores(self):
		self.assertEqual(self.names(PARTNER_A, STORE) & STORES, {"PTA"})
		self.assertEqual(self.names(PARTNER_B, STORE) & STORES, {"PTB"})
		self.assertEqual(self.names(PARTNER_NONE, STORE) & STORES, set())
		self.assertEqual(self.names(SELLER_A, STORE) & STORES, {"ABC"})
		offered = {store.name for store in self.as_user(PARTNER_A, design_board.options)["stores"]}
		self.assertEqual(offered & STORES, {"PTA"})
		for code in ("PTB", "ABC", "NOCH"):
			self.assertFalse(self.as_user(PARTNER_A, frappe.has_permission, STORE, "read", code), code)

	def test_a_partners_card_names_no_picture_of_a_brief_which_it_may_not_call_for(self):
		file = self.as_user(PARTNER_A, self.private_file, file_bytes("brief.png"))
		task = self.new(user=PARTNER_A, design_store="PTA", reference_files=[file.name])["task"]
		with patch.object(task_cover, "_commit"):
			self.assertEqual(brief_image.make(task), "made")
		cards = {
			user: next(row for row in self.as_user(user, design_board.rows)["rows"] if row.name == task)
			for user in (PARTNER_A, "Administrator")
		}
		self.assertIn("brief_picture", cards["Administrator"]["cover"])
		self.assertEqual((cards[PARTNER_A]["cover"], cards[PARTNER_A]["cover_full"]), (None, None))
		self.assertEqual(self.as_user(PARTNER_A, design_board.rows, {"cover": 1})["total"], 0)
		self.assertNotIn("vet_design_board.screens.design_board.brief_picture", PARTNER_METHODS)
		for user in (PARTNER_B, PARTNER_NONE):
			with self.subTest(user=user), self.assertRaises(frappe.PermissionError):
				self.as_user(user, design_board.brief_picture, task)

	def test_a_partner_of_the_store_is_stopped_at_the_request_for_a_picture_of_a_brief(self):
		file = self.as_user(PARTNER_A, self.private_file, file_bytes("brief.png"))
		task = self.new(user=PARTNER_A, design_store="PTA", reference_files=[file.name])["task"]
		with patch.object(task_cover, "_commit"):
			self.assertEqual(brief_image.make(task), "made")

		def ask(user: str, method: str) -> None:
			"""What Frappe does with a request of a signed-in person before it runs the method."""
			path = f"/api/method/vet_design_board.screens.design_board.{method}"
			environ = EnvironBuilder(path=path, query_string={"task": task}).get_environ()
			with patch.object(frappe.local, "request", Request(environ), create=True):
				self.as_user(user, validate_auth)

		with self.assertRaises(frappe.PermissionError):
			ask(PARTNER_A, "brief_picture")
		# The controls: the partner passes with a method of its own, and somebody else with this one; and it is the request
		# that is refused, for this partner may read the task.
		ask(PARTNER_A, "rows")
		ask(SELLER_A, "brief_picture")
		self.assertEqual(self.as_user(PARTNER_A, design_board.brief_picture, task).status_code, 200)

	def test_a_partner_counts_the_late_tasks_of_its_stores_only(self):
		for name in (self.theirs, self.vets):
			frappe.db.set_value(
				TASK, name, "deadline", frappe.utils.add_days(frappe.utils.now_datetime(), -1)
			)

		def late(user) -> int:
			return sum(
				column["late"] for column in self.as_user(user, design_board.board)["columns"].values()
			)

		self.assertEqual(late(PARTNER_A), 0)
		self.assertEqual(late(PARTNER_NONE), 0)
		self.assertEqual(late(PARTNER_B), 1)
		self.assertEqual(late(PARTNER_TWO), 1)
		# A VET seller does not count a partner's late task either.
		self.assertEqual(late(SELLER_A), 1)

	def test_a_partner_is_offered_no_requester_and_a_link_naming_one_shows_no_task(self):
		mine = self.new(user=PARTNER_A, design_store="PTA")["task"]
		options = self.as_user(PARTNER_A, design_board.options)
		self.assertEqual(options["requesters"], [])
		cards = self.as_user(PARTNER_A, design_board.board, {"requested_by": PARTNER_A})
		self.assertNotIn(
			mine, [card.name for column in cards["columns"].values() for card in column["cards"]]
		)
		every = self.as_user(PARTNER_A, design_board.board)
		self.assertIn(mine, [card.name for column in every["columns"].values() for card in column["cards"]])

	def test_a_partner_is_offered_the_tasks_and_themes_of_its_stores_only_under_the_search_boxes(self):
		mine = self.new(user=PARTNER_A, design_store="PTA")["task"]
		for task in (mine, self.theirs, self.vets):
			frappe.db.set_value(TASK, task, "theme", f"Chủ đề {task}")
		themes = self.as_user(PARTNER_A, design_board.suggest, "theme", {"theme": "Chủ đề"})
		self.assertEqual([row["theme"] for row in themes], [f"Chủ đề {mine}"])
		for task in (mine, self.theirs, self.vets):
			sku = frappe.db.get_value(TASK, task, "sku")
			found = [row["name"] for row in self.as_user(PARTNER_A, design_board.suggest, "q", {"q": sku})]
			self.assertEqual(found, [mine] if task == mine else [], sku)

	def test_a_free_filter_row_on_the_requester_matches_no_task_for_a_partner(self):
		mine = self.new(user=PARTNER_A, design_store="PTA")["task"]
		sku = frappe.db.get_value(TASK, mine, "sku")

		def found(*rows, match="all"):
			cond = {
				"match": match,
				"rows": [dict(zip(("field", "op", "value"), r, strict=False)) for r in rows],
			}
			board = self.as_user(PARTNER_A, design_board.board, {"cond": cond})
			return {card.name for column in board["columns"].values() for card in column["cards"]}

		starts = ("sku", "starts_with", sku)
		self.assertEqual(found(starts), {mine})
		self.assertEqual(found(("requested_by", "is", PARTNER_A)), set())
		self.assertEqual(found(("requested_by", "is_not", PARTNER_A)), set())
		self.assertEqual(found(starts, ("requested_by", "is", PARTNER_A)), set())
		# A row that matches nothing does not take the others with it when any of them may hold.
		self.assertEqual(found(("requested_by", "is", PARTNER_A), starts, match="any"), {mine})
		# A designer is named by the key a partner reads; a key that names nobody matches no task.
		self.assertEqual(found(starts, ("designer", "is", "no-such-key")), set())
		self.assertEqual(found(starts, ("designer", "is_not", "no-such-key")), set())
		self.assertEqual(found(starts, ("designer", "is_empty")) | {mine}, {mine})
		# Tasks of another store stay out whatever a row says.
		self.assertEqual(found(("sku", "contains", "-")) & {self.theirs, self.vets}, set())
		either = (("sku", "contains", "-"), ("theme", "is_empty"), ("theme", "is_not_empty"))
		self.assertEqual(found(*either, match="any") & {self.theirs, self.vets}, set())

	def test_a_partner_is_offered_the_tasks_of_its_stores_only_in_the_palette(self):
		mine = self.new(user=PARTNER_A, design_store="PTA")["task"]
		sku = lambda task: frappe.db.get_value(TASK, task, "sku")  # noqa: E731
		self.assertEqual([r["id"] for r in self.as_user(PARTNER_A, design_board.palette, sku(mine))], [mine])
		for text in (sku(self.theirs), self.theirs, sku(self.vets), self.vets):
			self.assertEqual(self.as_user(PARTNER_A, design_board.palette, text), [], text)
		found = self.as_user(PARTNER_A, design_board.palette, sku(mine)[:-1])
		self.assertEqual({row["id"] for row in found} & {mine, self.theirs, self.vets}, {mine})
		self.assertNotIn("@", json.dumps(found))

	def test_a_partner_reads_no_task_or_sku_of_another_store(self):
		mine = self.new(user=PARTNER_A, design_store="PTA")["task"]
		self.assertEqual(self.names(PARTNER_A, TASK) & {mine, self.theirs, self.vets}, {mine})
		self.assertEqual(self.names(PARTNER_NONE, TASK) & {mine, self.theirs, self.vets}, set())
		listed = {row.name for row in self.as_user(PARTNER_A, design_board.rows, None, 0, 100)["rows"]}
		self.assertEqual(listed & {mine, self.theirs, self.vets}, {mine})
		cards = self.as_user(PARTNER_A, design_board.board)["columns"]
		self.assertEqual(
			{card.name for c in cards.values() for card in c["cards"]} & {self.theirs, self.vets}, set()
		)
		alike = self.as_user(PARTNER_A, design_board.duplicates, "PTA", self.mug, None)
		self.assertEqual([row["name"] for row in alike], [mine])
		for store in ("PTB", "ABC"):
			self.assertRaises(
				frappe.PermissionError,
				self.as_user,
				PARTNER_A,
				design_board.duplicates,
				store,
				self.mug,
				None,
			)
		skus = {frappe.db.get_value(TASK, task, "sku_ref") for task in (mine, self.theirs, self.vets)}
		self.assertEqual(self.names(PARTNER_A, SKU) & skus, {frappe.db.get_value(TASK, mine, "sku_ref")})
		for task in (mine, self.theirs, self.vets):
			sku = frappe.db.get_value(TASK, task, "sku")
			found = [row.sku for row in self.as_user(PARTNER_A, design_sku.lookup, sku)]
			self.assertEqual(found, [sku] if task == mine else [], sku)
		for task in (self.theirs, self.vets):
			self.assertRaises(frappe.PermissionError, self.as_user, PARTNER_A, design_board.task, task)
		for store in ("PTB", "ABC"):
			given = {"design_store": store}
			self.assertEqual(self.as_user(PARTNER_A, design_board.rows, given, 0, 100)["rows"], [], store)
			self.assertEqual(self.as_user(PARTNER_A, design_board.column, "todo", given)["cards"], [], store)

	def test_the_queue_filters_and_sort_only_narrow_what_a_partner_reads(self):
		mine = self.new(user=PARTNER_A, design_store="PTA")["task"]
		every = {row.name for row in self.as_user(PARTNER_A, design_board.rows, None, 0, 100)["rows"]}
		self.assertIn(mine, every)
		for given in ({"open": 1}, {"assigned": "me"}, {"open": 1, "assigned": "me"}):
			with self.subTest(given=given):
				for order in ("deadline", "queue"):
					found = {
						row.name
						for row in self.as_user(PARTNER_A, design_board.rows, given, 0, 100, order)["rows"]
					}
					self.assertLessEqual(found, every)
					self.assertFalse(found & {self.theirs, self.vets})
		queue = self.as_user(PARTNER_A, design_board.rows, {"open": 1}, 0, 100, "queue")
		self.assertEqual({row.name for row in queue["rows"]} & {mine, self.theirs, self.vets}, {mine})
		self.assertNotIn("@", json.dumps(queue, default=str))
		# What the partner asked for is theirs alone: "me" is the session, whoever else asked for the other stores' tasks.
		asked = self.as_user(PARTNER_A, design_board.rows, {"asked": "me"}, 0, 100)["rows"]
		self.assertEqual({row.name for row in asked} & {mine, self.theirs, self.vets}, {mine})

	def test_a_partner_takes_nothing_of_another_store_into_a_task(self):
		file = self.as_user(PARTNER_B, self.private_file)
		sku = frappe.db.get_value(TASK, self.theirs, "sku_ref")
		for given in ({"replaces": self.theirs}, {"reuse_sku": sku}, {"reference_files": [file.name]}):
			with (
				self.subTest(given=given),
				self.assertRaises((frappe.PermissionError, frappe.ValidationError)),
			):
				self.new(user=PARTNER_A, design_store="PTA", **given)

	def test_a_partner_hears_nothing_of_another_store(self):
		theirs = self.submitted(user=PARTNER_B, design_store="PTB")
		bell = self.as_user(PARTNER_B, testing.unread)["items"]
		self.assertIn(theirs, json.dumps(bell, default=str))
		# The designer who took the task is named, never by e-mail.
		self.assertNotIn("@", json.dumps(bell, default=str))
		for read in (testing.unread, testing.get_my_work):
			self.assertNotIn(theirs, json.dumps(self.as_user(PARTNER_A, read), default=str), read.__name__)

	def test_a_partner_of_two_stores_works_on_both(self):
		self.assertEqual(self.names(PARTNER_TWO, STORE) & STORES, {"PTA", "PTB"})
		self.assertIn(self.theirs, self.names(PARTNER_TWO, TASK))

	def test_a_partner_creates_and_moves_tasks_of_its_stores_only(self):
		for code in ("PTB", "ABC", "NOCH"):
			with self.subTest(store=code), self.assertRaises(frappe.PermissionError):
				self.new(user=PARTNER_A, design_store=code)
		moves = (
			(design_task.pause, ("todo", "x")),
			(design_task.void, ("todo", "x")),
			(design_task.update, ("todo", {"theme": "x"})),
			(design_task.assign, (access.person_key(DRAWER), "todo")),
			(design_task.resume, ()),
			(design_task.return_, (1, "x")),
			(design_task.revise, ("x",)),
			(design_task.annotate, ("has_sales", 1)),
		)
		for task in (self.theirs, self.vets):
			for move, args in moves:
				with self.subTest(task=task, move=move.__name__), self.assertRaises(frappe.PermissionError):
					self.as_user(PARTNER_A, move, task, *args)

	def test_a_partner_decides_only_the_rounds_of_its_stores(self):
		handed_in = self.submitted(user=PARTNER_B, design_store="PTB")
		with self.assertRaises(frappe.PermissionError):
			self.as_user(PARTNER_A, design_task.approve, handed_in, 1)
		self.as_user(PARTNER_B, design_task.approve, handed_in, 1)
		self.assertEqual(frappe.db.get_value(TASK, handed_in, "status"), "done")

	def test_a_partner_who_may_approve_may_take_the_approval_back_in_its_stores_only(self):
		from vet_design_board.vet_contract import PARTNER_METHODS

		self.assertIn("vet_design_board.design_task.withdraw_approval", PARTNER_METHODS)
		settings = frappe.get_single("VET Design Board Settings")
		settings.last_lark_month = "2026-05"
		settings.save(ignore_permissions=True)
		done = self.submitted(user=PARTNER_B, design_store="PTB")
		self.as_user(PARTNER_B, design_task.approve, done, 1)
		with self.assertRaises(frappe.PermissionError):
			self.as_user(PARTNER_A, design_task.withdraw_approval, done, 1, "Sai file")
		self.assertEqual(
			self.as_user(PARTNER_B, design_task.withdraw_approval, done, 1, "Sai file"), "returned"
		)
		self.assertEqual(frappe.db.get_value(TASK, done, "status"), "returned")

	def test_a_partner_reads_designers_by_name_and_never_an_email(self):
		offered = self.as_user(PARTNER_A, design_board.options)["designers"]
		key, key_2 = (access.person_key(user) for user in (DRAWER, DRAWER_2))
		self.assertIn(key, {d["name"] for d in offered})
		self.assertNotIn("@", json.dumps(offered))
		# An e-mail from a partner names nobody; the key they read does.
		with self.assertRaises(frappe.ValidationError):
			self.new(user=PARTNER_A, design_store="PTA", designer=DRAWER)
		task = self.new(user=PARTNER_A, design_store="PTA", designer=key)["task"]
		self.assertEqual(frappe.db.get_value(TASK, task, "designer"), DRAWER)
		self.as_user(PARTNER_A, design_task.assign, task, key_2, "todo")
		self.as_user(DRAWER_2, design_task.claim, task, "todo")
		self.as_user(DRAWER_2, design_task.submit, task, "in_progress", result_links=LINK)

		sheet = self.as_user(PARTNER_A, design_board.task, task)
		listed = self.as_user(PARTNER_A, design_board.rows, None, 0, 100)
		for read in (sheet, listed, self.as_user(PARTNER_A, design_board.board)):
			self.assertNotIn("@", json.dumps(read, default=str))
		self.assertEqual((sheet["task"]["designer"], sheet["rounds"][0]["designer"]), (key_2, key_2))
		# Test users are named after their e-mail, which a partner never reads (`test_a_partner_reads_no_name_made_from_an_email`).
		self.assertIsNone(sheet["task"]["designer_name"])
		mine = self.as_user(PARTNER_A, design_board.rows, {"designer": key_2}, 0, 100)["rows"]
		self.assertEqual([row.name for row in mine], [task])
		for other in (DRAWER_2, "Đức"):
			self.assertEqual(
				self.as_user(PARTNER_A, design_board.rows, {"designer": other}, 0, 100)["rows"], []
			)
		with self.assertRaisesRegex(frappe.ValidationError, "không nhận task thiết kế"):
			self.new(user=PARTNER_A, design_store="PTA", designer="Đức")
		# Staff read the user id, as before.
		self.assertEqual(self.as_user(LEAD, design_board.task, task)["task"]["designer"], DRAWER_2)

	def test_a_partner_pins_rounds_of_its_stores_and_reads_pins_by_name(self):
		def handed_in(user, store) -> tuple[str, str]:
			task = self.new(user=user, design_store=store, designer=access.person_key(DRAWER))["task"]
			image = self.as_user(DRAWER, self.private_file, frappe.generate_hash().encode())
			self.as_user(DRAWER, design_task.claim, task, "todo")
			self.as_user(DRAWER, design_task.submit, task, "in_progress", result_files=[image.name])
			return task, image.file_url

		theirs, their_image = handed_in(PARTNER_B, "PTB")
		with self.assertRaises(frappe.PermissionError):
			self.as_user(PARTNER_A, design_pins.add_pin, theirs, 1, their_image, 0.5, 0.5, "x")
		their_pin = self.as_user(PARTNER_B, design_pins.add_pin, theirs, 1, their_image, 0.5, 0.5, "x")
		for user in (PARTNER_A, SELLER_A):
			with self.subTest(user=user):
				with self.assertRaises(frappe.PermissionError):
					self.as_user(user, design_pins.remove_pin, theirs, their_pin)
				with self.assertRaises(frappe.PermissionError):
					self.as_user(user, design_board.task, theirs)
		self.assertTrue(frappe.db.exists(PIN, their_pin))
		mine, image = handed_in(PARTNER_A, "PTA")
		gone = self.as_user(PARTNER_A, design_pins.add_pin, mine, 1, image, 0.5, 0.5, "Sửa")
		self.as_user(PARTNER_A, design_pins.remove_pin, mine, gone)
		self.as_user(PARTNER_A, design_pins.add_pin, mine, 1, image, 0.5, 0.5, f"Hỏi {DRAWER}")
		frappe.db.set_value(
			"User", PARTNER_TWO, {"first_name": "Mai", "full_name": "Mai"}
		)  # not made from the e-mail
		self.as_user(PARTNER_TWO, design_pins.add_pin, mine, 1, image, 0.2, 0.2, "Đậm hơn")
		sheet = self.as_user(PARTNER_A, design_board.task, mine)
		pins = sheet["rounds"][0]["pins"]
		self.assertNotIn("@", json.dumps(sheet, default=str))
		self.assertEqual(
			[(p["author"], p["mine"]) for p in pins],
			[(access.person_key(PARTNER_A), 1), (access.person_key(PARTNER_TWO), 0)],
		)
		self.assertEqual(pins[1]["author_name"], "Mai")
		# A user id the partner typed in a note is not looked up: it does not tell them who that user is.
		self.assertEqual(pins[0]["note"], "Hỏi ?")
		staff = self.as_user(LEAD, design_board.task, mine)["rounds"][0]["pins"]
		self.assertEqual([p["author"] for p in staff], [PARTNER_A, PARTNER_TWO])
		self.assertIn(DRAWER, staff[0]["note"])

	def test_a_partner_is_not_told_how_many_orders_hold_the_sku_of_a_task(self):
		task = self.new(user=PARTNER_A, design_store="PTA")["task"]
		order_item("SALES-O1", frappe.db.get_value(TASK, task, "sku"))
		sheet = self.as_user(PARTNER_A, design_board.task, task)["task"]
		listed = self.as_user(PARTNER_A, design_board.rows, None, 0, 100)["rows"]
		cards = self.as_user(PARTNER_A, design_board.board)["columns"]["todo"]["cards"]
		for found in (sheet, *listed, *cards):
			self.assertNotIn("sales", found)
		self.assertEqual(self.as_user(LEAD, design_board.task, task)["task"]["sales"], 1)

	def test_a_partner_reads_the_default_designer_of_a_store_by_key_and_never_an_email(self):
		def default() -> str | None:
			options = self.as_user(PARTNER_A, design_board.options)
			self.assertNotIn("@", json.dumps(options, default=str))
			return next(s.default_designer for s in options["stores"] if s.name == "PTA")

		self.assertIsNone(default())
		frappe.db.set_value(STORE, "PTA", "default_designer", DRAWER)
		self.assertEqual(default(), access.person_key(DRAWER))

	def test_a_partner_opens_its_own_files_and_those_of_its_tasks_only(self):
		mine = self.as_user(PARTNER_A, self.private_file)
		task = self.new(
			user=PARTNER_A,
			design_store="PTA",
			reference_files=[mine.name],
			designer=access.person_key(DRAWER),
		)["task"]
		result = self.as_user(DRAWER, self.private_file)
		self.as_user(DRAWER, design_task.claim, task, "todo")
		self.as_user(DRAWER, design_task.submit, task, "in_progress", result_files=[result.name])
		theirs = self.as_user(PARTNER_B, self.private_file)
		self.new(user=PARTNER_B, design_store="PTB", reference_files=[theirs.name])
		staff = self.private_file()
		for name, may in ((mine.name, True), (result.name, True), (theirs.name, False), (staff.name, False)):
			self.assertEqual(self.as_user(PARTNER_A, testing.partner_may_open, name), may, name)

	def test_a_reference_link_is_a_web_link(self):
		for links in ("javascript:alert(1)", "https://ok.test\ndata:text/html,x"):
			with self.subTest(links=links), self.assertRaises(frappe.ValidationError):
				self.new(user=PARTNER_A, design_store="PTA", reference_links=links)
		self.new(user=PARTNER_A, design_store="PTA", reference_links="https://ok.test\n\nHTTP://b.test")

	def test_the_grid_lets_a_partner_rank_what_it_asked_for(self):
		task = self.new(user=PARTNER_A, design_store="PTA")["task"]
		rows = {row.name: row for row in self.as_user(PARTNER_A, design_board.grid, None)["rows"]}
		self.assertTrue(rows[task].editable["priority"])
		self.assertNotEqual(rows[task].requested_by, PARTNER_A)

	def test_the_grid_gives_a_partner_no_orders_and_groups_people_by_the_key_they_read(self):
		task = self.new(user=PARTNER_A, design_store="PTA", designer=access.person_key(DRAWER))["task"]
		self.as_user(DRAWER, design_task.claim, task, "todo")
		whole = self.as_user(PARTNER_A, design_board.grid, None, group="designer", page_length=0)
		self.assertNotIn("sales", whole["sums"])
		keys = [group["key"] for group in whole["groups"]]
		self.assertTrue(keys)
		self.assertFalse([key for key in keys if "@" in key], keys)
		key = access.person_key(DRAWER)
		self.assertIn(key, keys)
		rows = self.as_user(PARTNER_A, design_board.grid, None, group="designer", key=key)["rows"]
		self.assertIn(task, [row.name for row in rows])

	def test_a_partner_may_change_the_priority_of_and_withdraw_what_it_asked_for(self):
		allowed = testing.allowed_methods()
		for method in (
			"vet_design_board.design_task.set_priority",
			"vet_design_board.design_withdraw.withdraw",
		):
			self.assertIn(method, allowed)
		task = self.new(user=PARTNER_A, design_store="PTA")["task"]
		# Not a task of another partner of the same store, nor one of a store they do not hold.
		for user in (PARTNER_TWO, PARTNER_B):
			with self.subTest(user=user):
				with self.assertRaises(frappe.PermissionError):
					self.as_user(user, design_task.set_priority, task, 2)
				with self.assertRaises(frappe.PermissionError):
					self.as_user(user, design_withdraw.withdraw, task, "todo", "Khách huỷ")
		self.assertTrue(self.as_user(PARTNER_A, design_board.task, task)["actions"]["priority"]["allowed"])
		self.as_user(PARTNER_A, design_task.set_priority, task, 2)
		self.assertEqual(frappe.db.get_value(TASK, task, "priority"), 2)
		self.assertEqual(self.as_user(PARTNER_A, design_withdraw.withdraw, task, "todo", "Khách huỷ"), "void")

	def test_a_user_id_in_a_note_names_nobody_to_a_partner(self):
		task = self.new(user=PARTNER_A, design_store="PTA")["task"]
		frappe.db.set_value("User", DRAWER, {"first_name": "Lan", "full_name": "Lan"})
		self.as_user(PARTNER_A, design_task.pause, task, "todo", f"Hỏi {DRAWER} và nobody@example.test")
		notes = [e["note"] for e in self.as_user(PARTNER_A, design_board.task, task)["events"] if e["note"]]
		self.assertEqual(notes[-1], "Hỏi ? và ?")

	def test_a_partner_reads_no_name_made_from_an_email(self):
		# Test users are named after their e-mail, as the sign-in names a person the identity provider gives no name.
		frappe.db.set_value("User", DRAWER_2, {"first_name": "Lan", "full_name": "Lan"})
		offered = {
			d["name"]: d["full_name"] for d in self.as_user(PARTNER_A, design_board.options)["designers"]
		}
		self.assertEqual(offered[access.person_key(DRAWER_2)], "Lan")
		self.assertEqual(offered[access.person_key(DRAWER)], NO_NAME)
		task = self.new(user=PARTNER_A, design_store="PTA", designer=access.person_key(DRAWER))["task"]
		sheet = self.as_user(PARTNER_A, design_board.task, task)["task"]
		self.assertIsNone(sheet["designer_name"])
		self.assertIsNone(sheet["requested_by_name"])
		local = DRAWER.split("@")[0]
		for read in (sheet, self.as_user(PARTNER_A, design_board.rows, None, 0, 100)):
			self.assertNotIn(local, json.dumps(read, default=str))
		# Staff read the names as they are.
		self.assertEqual(self.as_user(LEAD, design_board.task, task)["task"]["designer_name"], local)

	def test_the_board_event_of_a_task_reaches_only_people_who_may_read_it(self):
		with patch("frappe.publish_realtime") as publish:
			task = self.new(user=PARTNER_B, design_store="PTB")["task"]
		sent = [call for call in publish.call_args_list if call.args[0] == "vet_design_task"]
		self.assertTrue(sent)
		self.assertEqual({call.args[1]["task"] for call in sent}, {task})
		self.assertFalse([call for call in sent if call.kwargs.get("room")])
		told = {call.kwargs.get("user") for call in sent}
		self.assertTrue({PARTNER_B, PARTNER_TWO, "Administrator"} <= told)
		self.assertFalse({PARTNER_A, PARTNER_NONE, SELLER_A} & told)
