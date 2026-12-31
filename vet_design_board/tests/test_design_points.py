"""The designers' points and bonus of a month read from the board, and the writes of a month: hand inputs, the close
and its snapshot, reopening, a category changed after approval, points locked early, the fence of the months Lark
paid, and both orders of a close and an edit of its month across two connections."""

import random
import string
from datetime import date
from decimal import Decimal
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import getdate, now_datetime
from vet_erp.contract import testing
from vet_erp.contract.testing import REQUEST_WRITE_FLAG as WRITE_FLAG
from vet_erp.contract.testing import SENSITIVE_LOG as LOG_DOCTYPE
from vet_erp.contract.testing import on_another_connection

from vet_design_board import design_points, design_task, request_points
from vet_design_board.design_board_setup import (
	CATEGORY,
	COUNTER,
	EVENT,
	IMPORT_FLAG,
	MONTH,
	MONTH_WRITE,
	PRODUCT,
	REQUEST,
	ROUND,
	SETTINGS,
	STORE,
	TASK,
	TASK_WRITE,
	writing,
)
from vet_design_board.patches import raise_points_per_workday
from vet_design_board.tests.design_board_testing import DRAWER, LEAD, SELLER_A
from vet_design_board.tests.test_design_task_flow import TaskCase

DESIGNER_A, DESIGNER_B, OUTSOURCED = (
	testing.email(f"desboard-{n}") for n in ("designer-a", "designer-b", "outsourced")
)
PREMIUM = "Mug cao cấp"
FEB, FENCE = "2026-02", "2026-05"


def floats_in(value) -> list:
	if isinstance(value, float):
		return [value]
	if isinstance(value, dict):
		return [f for item in value.values() for f in floats_in(item)]
	if isinstance(value, list | tuple):
		return [f for item in value for f in floats_in(item)]
	return []


def done_task_row(store: str, day, points, designer: str, category: str, **values) -> str:
	"""A task approved on `day` worth `points`, inserted as the import inserts one."""
	with writing(TASK_WRITE), writing(IMPORT_FLAG):
		return (
			frappe.get_doc(
				{
					"doctype": TASK,
					"work_type": "design",
					"design_store": store,
					"sku": f"MUG-{store}1",
					"category": category,
					"product": "MUG",
					"status": "done",
					"designer": designer,
					"done_day": day,
					"points": points,
					"points_status": "open",
					"rounds_count": 1,
					"events_count": 1,
					"events": [{"event": "approved", "by_user": "Administrator", "at": now_datetime()}],
					**values,
				}
			)
			.insert(ignore_permissions=True, ignore_links=True)
			.name
		)


def request_row(design: str, designer: str, status: str = "Accepted", **values) -> str:
	"""A design request of a made-up order, inserted as the request service inserts one."""
	with writing(WRITE_FLAG):
		return (
			frappe.get_doc(
				{
					"doctype": REQUEST,
					"order": "TEST-ORDER",
					"line": "TEST-LINE",
					"design": design,
					"placement": "front",
					"status": status,
					"reason": "Missing file",
					"requested_by": "Administrator",
					"designer": designer,
					**values,
				}
			)
			.insert(ignore_permissions=True, ignore_links=True)
			.name
		)


class PointsCase(TaskCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		for user in (DESIGNER_A, DESIGNER_B, OUTSOURCED):
			testing.make_user(user, ("VET Designer",))
		if not frappe.db.exists(CATEGORY, {"category_name": PREMIUM}):
			frappe.get_doc(
				{"doctype": CATEGORY, "category_name": PREMIUM, "product": "MUG", "points": 5}
			).insert(ignore_permissions=True)

	def setUp(self):
		super().setUp()
		self.premium = frappe.db.get_value(CATEGORY, {"category_name": PREMIUM})
		self.settings(points_per_workday=7)  # the examples are months Lark paid at 7

	def settings(self, **values):
		doc = frappe.get_single(SETTINGS)
		doc.update(values)
		doc.save(ignore_permissions=True)
		return doc

	def designers(self, *rows: tuple[str, int]) -> None:
		self.settings(designers=[{"user": user, "outsourced": outsourced} for user, outsourced in rows])

	def done(self, day, points, designer=DESIGNER_A, **values) -> str:
		return done_task_row("ABC", day, points, designer, self.mug, **values)

	def request(self, designer=DESIGNER_A, **values) -> str:
		return request_row("TEST-DESIGN", designer, **values)

	def rows(self, year_month: str) -> dict:
		return {row["designer"]: row for row in design_points.compute_month(year_month)["rows"]}

	def logged(self, action: str, target: str) -> bool:
		return bool(frappe.db.exists(LOG_DOCTYPE, {"action": action, "target": target}))


class TestPointsByDay(PointsCase):
	def test_done_tasks_and_accepted_requests_count_on_their_day(self):
		self.done("2026-03-02", 2)
		self.done("2026-03-03", 3)
		self.request(decided_at="2026-03-03 23:30:00", points=1.5)
		self.done("2026-03-02", 4, is_legacy=1, legacy_key="lark-1", work_type="order")
		for status in ("todo", "void"):
			self.done("2026-03-02", 100, status=status)
		self.request(status="Cancelled", decided_at="2026-03-02 10:00:00", points=100)
		self.request(decided_at="2026-04-01 00:00:00", points=100)  # the next month
		self.assertEqual(
			design_points.points_by_day("2026-03"),
			[
				(DESIGNER_A, date(2026, 3, 2), Decimal("6.00")),
				(DESIGNER_A, date(2026, 3, 3), Decimal("4.50")),
			],
		)

	def test_a_quantity_of_three_triples_the_points_of_an_approved_task(self):
		self.done_task(quantity=3)
		today = getdate()
		self.assertEqual(
			design_points.points_by_day(today.strftime("%Y-%m"), DRAWER), [(DRAWER, today, Decimal("6.00"))]
		)


class TestMonth(PointsCase):
	def setUp(self):
		super().setUp()
		self.settings(last_lark_month="2026-01", team_leader=LEAD)
		self.designers((DESIGNER_A, 0), (DESIGNER_B, 0), (OUTSOURCED, 1))

	def test_february_2026_with_three_leave_days_owes_154_points_and_pays_by_tier(self):
		self.done("2026-02-10", 180, DESIGNER_A)
		self.done("2026-02-10", 177.1, DESIGNER_B)
		for who in (DESIGNER_A, DESIGNER_B):
			design_points.set_inputs(FEB, who, leave_days=3)
		rows = self.rows(FEB)
		self.assertEqual(rows[DESIGNER_A]["required_points"], Decimal(154))
		self.assertEqual((rows[DESIGNER_A]["tier"], rows[DESIGNER_A]["bonus_amount"]), ("tier2", 1375400))
		self.assertEqual(
			(rows[DESIGNER_B]["ratio"], rows[DESIGNER_B]["tier"], rows[DESIGNER_B]["bonus_amount"]),
			(Decimal("0.15"), "tier1", 1143450),
		)

	def test_january_2027_owes_7_5_points_a_weekday_and_4_a_saturday(self):
		self.settings(points_per_workday=7, points_per_saturday=0)
		raise_points_per_workday.execute()
		design_points.set_inputs("2027-01", DESIGNER_B, leave_days=1)
		rows = self.rows("2027-01")
		self.assertEqual(rows[DESIGNER_A]["required_points"], Decimal("177.5"))  # 21 x 7.5 + 5 x 4
		self.assertEqual(rows[DESIGNER_B]["required_points"], Decimal(170))

	def test_the_patch_keeps_numbers_set_by_hand(self):
		self.settings(points_per_workday=8, points_per_saturday=5)
		raise_points_per_workday.execute()
		doc = frappe.get_single(SETTINGS)
		self.assertEqual((doc.points_per_workday, doc.points_per_saturday), (8, 5))

	def test_a_day_of_three_items_of_a_third_of_a_point_counts_one(self):
		for _ in range(3):
			self.done("2026-02-11", 0.333)
		self.assertEqual(
			design_points.points_by_day(FEB, DESIGNER_A), [(DESIGNER_A, date(2026, 2, 11), Decimal("1.00"))]
		)

	def test_a_hand_set_number_counts_only_while_its_box_is_ticked(self):
		design_points.set_inputs(FEB, DESIGNER_A, override_workdays=1, workdays=20, leave_days=1)
		design_points.set_inputs(FEB, DESIGNER_B, override_required=0, required_points=10)
		design_points.set_inputs(FEB, OUTSOURCED, override_required=1, required_points=0)
		rows = self.rows(FEB)
		self.assertEqual(rows[DESIGNER_A]["required_points"], Decimal(133))  # (20 - 1) x 7
		self.assertEqual(rows[DESIGNER_B]["required_points"], Decimal(168))  # 24 workdays x 7
		self.assertEqual(rows[OUTSOURCED]["required_points"], Decimal(0))
		with self.assertRaisesRegex(frappe.ValidationError, "ngày công"):
			design_points.set_inputs(FEB, DESIGNER_A, override_workdays=1)
		with self.assertRaisesRegex(frappe.ValidationError, "âm"):
			design_points.set_inputs(FEB, DESIGNER_A, leave_days=-1)
		with self.assertRaisesRegex(frappe.ValidationError, "nhỏ hơn số ngày nghỉ"):
			design_points.set_inputs(FEB, DESIGNER_A, override_workdays=1, workdays=1, leave_days=2)
		self.assertEqual(
			frappe.db.count(LOG_DOCTYPE, {"action": "design_month_inputs_set", "target": f"{MONTH}/{FEB}"}), 3
		)

	def test_the_leader_is_paid_on_the_excess_of_the_team_without_outsourced_designers(self):
		self.done("2026-02-10", 168 + 120, DESIGNER_A)
		self.done("2026-02-10", 168 + 50, OUTSOURCED)
		month = design_points.compute_month(FEB)
		self.assertEqual(month["team_excess"], Decimal(120))
		self.assertEqual(
			(month["leader"], month["leader_rate"], month["leader_bonus"]), (LEAD, 17000, 2040000)
		)

	def test_a_designer_switched_off_is_not_scored_even_with_points(self):
		self.settings(
			designers=[
				{"user": DESIGNER_A, "outsourced": 0},
				{"user": DESIGNER_B, "outsourced": 0, "active": 0},
			]
		)
		self.done("2026-02-10", 168 + 120, DESIGNER_A)
		self.done("2026-02-10", 168 + 50, DESIGNER_B)
		self.done("2026-02-10", 10, OUTSOURCED)  # not in the settings: still scored
		month = design_points.compute_month(FEB)
		rows = {row["designer"]: row for row in month["rows"]}
		self.assertEqual(set(rows), {DESIGNER_A, OUTSOURCED})
		unlisted = rows[OUTSOURCED]  # scored as before: the month's workdays, one of the team
		self.assertEqual(
			(unlisted["points"], unlisted["required_points"], unlisted["outsourced"]),
			(Decimal(10), Decimal(168), 0),
		)
		self.assertEqual(month["team_excess"], Decimal(120))

	def test_numbers_read_from_the_database_reach_the_formulas_as_decimals(self):
		for _ in range(3):
			self.done("2026-02-12", 0.1)
		design_points.set_inputs(FEB, DESIGNER_A, override_workdays=1, workdays=23.0, leave_days=1.5)
		design_points.set_inputs(FEB, DESIGNER_B, override_required=1, required_points=147.0)
		self.assertEqual(design_points.points_by_day(FEB, DESIGNER_A)[0][2], Decimal("0.30"))
		month = design_points.compute_month(FEB)
		rows = {row["designer"]: row for row in month["rows"]}
		self.assertEqual(rows[DESIGNER_A]["required_points"], Decimal("150.5"))  # (23 - 1.5) x 7
		self.assertEqual(rows[DESIGNER_B]["required_points"], Decimal(147))
		self.assertEqual(floats_in(month), [])


class TestClose(PointsCase):
	def setUp(self):
		super().setUp()
		self.settings(last_lark_month=FENCE, team_leader=LEAD)
		self.designers((DESIGNER_A, 0))

	def test_the_current_month_is_not_closed(self):
		this_month = getdate().strftime("%Y-%m")
		with self.assertRaisesRegex(frappe.ValidationError, "đã qua"):
			design_points.close_month(this_month)
		self.assertFalse(frappe.db.exists(MONTH, this_month))

	def test_a_closed_month_locks_its_tasks_and_keeps_its_snapshot(self):
		task = self.done("2026-06-10", 200)
		closed = design_points.close_month("2026-06")
		self.assertEqual((closed["status"], closed["rows"][0]["points"]), ("closed", Decimal("200")))
		self.assertEqual(frappe.db.get_value(TASK, task, "points_status"), "locked")
		self.assertTrue(self.logged("design_month_closed", f"{MONTH}/2026-06"))
		with self.assertRaisesRegex(frappe.ValidationError, "đã chốt"):
			self.as_user(LEAD, design_points.change_category, task, self.premium, "Đúng loại")
		with self.assertRaisesRegex(frappe.ValidationError, "đã chốt"):
			design_points.set_inputs("2026-06", DESIGNER_A, leave_days=1)
		self.settings(tier2_rate=99999, points_per_workday=1, team_leader=None)
		self.done("2026-06-11", 50)  # a row no write of the board makes: the snapshot does not read it
		self.assertEqual(design_points.compute_month("2026-06"), closed)
		self.assertEqual(floats_in(closed), [])

	def test_only_a_system_manager_reopens_with_a_reason_and_the_points_unlock(self):
		task = self.done("2026-06-10", 10)
		design_points.close_month("2026-06")
		with self.assertRaises(frappe.PermissionError):
			self.as_user(LEAD, design_points.reopen_month, "2026-06", "Sai ngày nghỉ")
		with self.assertRaisesRegex(frappe.ValidationError, "lý do"):
			design_points.reopen_month("2026-06", " ")
		design_points.reopen_month("2026-06", "Sai ngày nghỉ")
		self.assertEqual(
			frappe.db.get_value(MONTH, "2026-06", ["status", "reopen_reason"]), ("open", "Sai ngày nghỉ")
		)
		self.assertEqual(frappe.db.get_value(TASK, task, "points_status"), "open")
		self.assertTrue(self.logged("design_month_reopened", f"{MONTH}/2026-06"))
		self.as_user(LEAD, design_points.change_category, task, self.premium, "Đúng loại")
		self.assertEqual(frappe.db.get_value(TASK, task, "category"), self.premium)

	def test_a_category_of_another_product_or_a_locked_task_is_refused(self):
		task = self.done("2026-06-10", 2)
		with self.assertRaisesRegex(frappe.ValidationError, "mã sản phẩm khác"):
			self.as_user(LEAD, design_points.change_category, task, self.tee, "Sai loại")
		with self.assertRaisesRegex(frappe.ValidationError, "lý do"):
			self.as_user(LEAD, design_points.change_category, task, self.premium, "")
		self.as_user(LEAD, design_points.lock_points, [task])
		with self.assertRaisesRegex(frappe.ValidationError, "đã đổi trạng thái"):
			self.as_user(LEAD, design_points.change_category, task, self.premium, "Đúng loại")
		for user in (SELLER_A, DRAWER):
			with self.subTest(user=user), self.assertRaises(frappe.PermissionError):
				self.as_user(user, design_points.change_category, task, self.premium, "Đúng loại")
		self.assertEqual(frappe.db.get_value(TASK, task, ["category", "points"]), (self.mug, 2))


class TestLarkFence(PointsCase):
	def setUp(self):
		super().setUp()
		self.settings(last_lark_month=FENCE)

	def test_erp_writes_no_month_lark_paid(self):
		task = self.done("2026-05-20", 2)
		request = self.request(decided_at="2026-05-20 10:00:00")
		with writing(MONTH_WRITE):
			frappe.get_doc(
				{"doctype": MONTH, "year_month": "2026-07", "source": "lark", "status": "closed"}
			).insert(ignore_permissions=True)
		calls = {
			"set_inputs": lambda m: design_points.set_inputs(m, DESIGNER_A, leave_days=1),
			"close_month": design_points.close_month,
			"reopen_month": lambda m: design_points.reopen_month(m, "Mở lại"),
		}
		for year_month in ("2026-05", "2026-07"):
			for name, call in calls.items():
				with self.subTest(call=name, month=year_month):
					with self.assertRaisesRegex(frappe.ValidationError, "tháng của Lark"):
						call(year_month)
		for name, call in (
			("change_category", lambda: design_points.change_category(task, self.premium, "Đúng loại")),
			("lock_points", lambda: design_points.lock_points([task])),
			("set_category", lambda: request_points.set_category(request, self.premium)),
		):
			with self.subTest(call=name), self.assertRaisesRegex(frappe.ValidationError, "tháng của Lark"):
				call()
		self.assertFalse(frappe.db.exists(MONTH, "2026-05"))
		self.assertEqual(frappe.db.get_value(MONTH, "2026-07", "status"), "closed")
		self.assertEqual(frappe.db.get_value(TASK, task, ["category", "points_status"]), (self.mug, "open"))
		self.assertIsNone(frappe.db.get_value(REQUEST, request, "category"))
		design_points.set_inputs("2026-06", DESIGNER_A, leave_days=1)
		self.assertEqual(frappe.db.get_value(MONTH, "2026-06", ["source", "status"]), ("erp", "open"))

	def test_without_a_lark_month_set_no_month_is_written(self):
		self.settings(last_lark_month="")
		for call in (
			lambda: design_points.set_inputs("2026-06", DESIGNER_A, leave_days=1),
			lambda: design_points.close_month("2026-06"),
		):
			with self.assertRaisesRegex(frappe.ValidationError, "Chưa đặt tháng cuối của Lark"):
				call()
		self.assertFalse(frappe.db.exists(MONTH, "2026-06"))

	def test_only_a_system_manager_moves_the_lark_month_once_set(self):
		self.settings(last_lark_month="")
		logged_before = frappe.db.count(LOG_DOCTYPE, {"action": "design_last_lark_month_changed"})

		def move(to: str):
			doc = frappe.get_single(SETTINGS)
			doc.last_lark_month = to
			doc.save()

		self.as_user(LEAD, move, FENCE)
		with self.assertRaises(frappe.PermissionError):
			self.as_user(LEAD, move, "2026-06")
		self.assertEqual(frappe.db.get_single_value(SETTINGS, "last_lark_month"), FENCE)
		with self.assertRaisesRegex(frappe.ValidationError, "YYYY-MM"):
			move("2026-13")
		move("2026-06")
		self.assertEqual(frappe.db.get_single_value(SETTINGS, "last_lark_month"), "2026-06")
		logged = frappe.db.count(LOG_DOCTYPE, {"action": "design_last_lark_month_changed"})
		self.assertEqual(logged - logged_before, 2)


class TestOneWriter(PointsCase):
	def setUp(self):
		super().setUp()
		self.settings(last_lark_month=FENCE)

	def test_every_step_goes_through_the_one_writer_and_the_history_counts_one_to_n(self):
		with patch.object(design_task, "write", wraps=design_task.write) as writes:
			task = self.done_task()
			self.as_user(LEAD, design_points.change_category, task, self.premium, "Đúng loại cao cấp")
			locked = self.as_user(LEAD, design_points.lock_points, [task])
			self.as_user(SELLER_A, design_task.annotate, task, "creative_ratio", "original")
		self.assertEqual(locked, {"locked": [task], "skipped": []})
		self.assertEqual(writes.call_count, 6)  # claim, submit, approve, change, lock, note
		doc = frappe.get_doc(TASK, task)
		self.assertEqual(
			[e.event for e in doc.events],
			["created", "claimed", "submitted", "approved", "category_changed", "points_locked", "annotated"],
		)
		self.assertEqual([e.idx for e in doc.events], list(range(1, doc.events_count + 1)))
		self.assertEqual((doc.category, doc.points, doc.points_status), (self.premium, 5, "locked"))
		self.assertTrue(self.logged("design_category_changed", f"{TASK}/{task}"))

	def test_locking_points_skips_each_task_its_update_did_not_move(self):
		open_task, locked = self.done_task(), self.done_task()
		self.as_user(LEAD, design_points.lock_points, [locked])
		todo = self.new()["task"]
		out = self.as_user(LEAD, design_points.lock_points, [open_task, locked, todo, "no-such-task"])
		self.assertEqual(out, {"locked": [open_task], "skipped": [locked, todo, "no-such-task"]})
		with self.assertRaises(frappe.PermissionError):
			self.as_user(SELLER_A, design_points.lock_points, [open_task])


def short_wait(work):
	def run():
		frappe.db.sql("set session innodb_lock_wait_timeout = 1")
		return work()

	return run


class TestCloseAcrossConnections(IntegrationTestCase):
	"""What two connections see needs committed rows: each test commits a store, its done task, an accepted request,
	two categories and the Lark month of the settings, and takes them away after. Administrator is the designer of the
	tasks and scores the request, which another designer drew: nobody scores the request they drew."""

	MONTH, DAY, DESIGNER = "2026-10", "2026-10-15", "Administrator"

	def setUp(self):
		super().setUp()
		self.code = "PTS" + "".join(random.choices(string.ascii_uppercase, k=6))
		self.made_product = not frappe.db.exists(PRODUCT, "MUG")
		if self.made_product:
			frappe.get_doc({"doctype": PRODUCT, "product_code": "MUG"}).insert(ignore_permissions=True)
		frappe.get_doc(
			{
				"doctype": STORE,
				"store_code": self.code,
				"label": self.code,
				"status": "live",
				"no_lark_history": 1,
			}
		).insert(ignore_permissions=True)
		self.low, self.high = (
			frappe.get_doc(
				{"doctype": CATEGORY, "category_name": f"{self.code} {n}", "product": "MUG", "points": n}
			)
			.insert(ignore_permissions=True)
			.name
			for n in (2, 5)
		)
		self.fence_before = frappe.db.get_single_value(SETTINGS, "last_lark_month")
		settings = frappe.get_single(SETTINGS)
		settings.last_lark_month = FENCE
		settings.save(ignore_permissions=True)
		self.task = self.done(2)
		self.request = request_row(f"TEST-{self.code}", DRAWER, decided_at=f"{self.DAY} 10:00:00")
		frappe.db.commit()  # nosemgrep
		self.addCleanup(self._remove)

	def _remove(self):
		frappe.db.rollback()
		tasks = frappe.get_all(TASK, filters={"design_store": self.code}, pluck="name")
		for child in (ROUND, EVENT):
			frappe.db.delete(child, {"parent": ["in", tasks or [""]]})
		frappe.db.delete(TASK, {"design_store": self.code})
		frappe.db.delete(REQUEST, {"design": f"TEST-{self.code}"})
		frappe.db.delete("VET Design Month Designer", {"parent": self.MONTH})
		frappe.db.delete(MONTH, {"name": self.MONTH})
		frappe.db.delete(CATEGORY, {"name": ["in", [self.low, self.high]]})
		frappe.db.delete(COUNTER, {"name": self.code})
		frappe.db.delete(STORE, {"name": self.code})
		if self.made_product:
			frappe.db.delete(PRODUCT, {"name": "MUG"})
		frappe.db.set_single_value(SETTINGS, "last_lark_month", self.fence_before)
		frappe.db.commit()  # nosemgrep

	def done(self, points, **values) -> str:
		return done_task_row(self.code, self.DAY, points, self.DESIGNER, self.low, **values)

	def points(self, designer=DESIGNER) -> Decimal:
		rows = design_points.compute_month(self.MONTH)["rows"]
		return next(row["points"] for row in rows if row["designer"] == designer)

	def test_a_close_held_open_makes_every_write_of_its_month_wait_then_refuses_them(self):
		design_points.close_month(self.MONTH)  # held, not committed
		writes = (
			lambda: design_points.set_inputs(self.MONTH, self.DESIGNER, leave_days=1),
			lambda: design_points.change_category(self.task, self.high, "Đúng loại"),
			lambda: request_points.set_category(self.request, self.high),
		)
		for write in writes:
			self.assertIn("error", on_another_connection(short_wait(write)))
		frappe.db.commit()  # nosemgrep
		for write in writes:
			self.assertIn("đã chốt", str(on_another_connection(write).get("error")))
		self.assertEqual(frappe.db.get_value(TASK, self.task, ["category", "points"]), (self.low, 2))
		self.assertIsNone(frappe.db.get_value(REQUEST, self.request, "category"))
		self.assertEqual(
			frappe.get_all(
				"VET Design Month Designer",
				filters={"parent": self.MONTH, "designer": self.DESIGNER},
				pluck="leave_days",
			),
			[0],
		)

	def test_a_close_waits_for_an_edit_of_its_month_and_its_snapshot_holds_the_edit(self):
		design_points.change_category(self.task, self.high, "Đúng loại")  # held, not committed
		request_points.set_category(self.request, self.high)
		self.assertIn(
			"error", on_another_connection(short_wait(lambda: design_points.close_month(self.MONTH)))
		)
		self.assertEqual(frappe.db.get_value(MONTH, self.MONTH, "status"), "open")
		frappe.db.commit()  # nosemgrep
		self.assertNotIn("error", on_another_connection(lambda: design_points.close_month(self.MONTH)))
		self.assertEqual(frappe.db.get_value(MONTH, self.MONTH, "status"), "closed")
		self.assertEqual((self.points(), self.points(DRAWER)), (Decimal(5), Decimal(5)))

	def test_rows_committed_after_the_first_read_of_the_close_are_locked_and_counted(self):
		late = self.done(0, status="submitted", done_day=None)
		early = self.done(2)
		design_points.lock_points([early])
		frappe.db.commit()  # nosemgrep
		# Production reads without snapshot isolation: a locking read sees a row committed after this read.
		frappe.db.sql("set session innodb_snapshot_isolation = OFF")
		try:
			self.assertEqual(frappe.db.get_value(TASK, late, "status"), "submitted")  # the close's first read
			edited = on_another_connection(
				lambda: (
					design_task.write(
						late,
						("submitted",),
						"done",
						event={"event": "approved"},
						done_day=self.DAY,
						points=4.0,
					),
					design_task.write(early, ("done",), "done", event={"event": "annotated"}, points=7.0),
				)
			)
			self.assertEqual(edited, {"result": (True, True)})
			design_points.close_month(self.MONTH)
			self.assertEqual(frappe.db.get_value(TASK, late, "points_status"), "locked")
			self.assertEqual(self.points(), Decimal(13))  # 2 + 4 + 7
		finally:
			frappe.db.rollback()
			frappe.db.sql("set session innodb_snapshot_isolation = DEFAULT")

	def test_hand_inputs_committed_after_the_first_read_of_the_close_reach_its_snapshot(self):
		frappe.db.sql("set session innodb_snapshot_isolation = OFF")
		try:
			self.assertFalse(frappe.db.exists(MONTH, self.MONTH))  # the close's first read
			given = on_another_connection(
				lambda: design_points.set_inputs(
					self.MONTH, self.DESIGNER, override_required=1, required_points=1
				)
			)
			self.assertNotIn("error", given)
			design_points.close_month(self.MONTH)
			self.assertEqual(
				frappe.get_all(
					"VET Design Month Designer",
					filters={"parent": self.MONTH, "designer": self.DESIGNER},
					fields=["override_required", "required_points"],
					as_list=True,
				),
				((1, 1.0),),
			)
		finally:
			frappe.db.rollback()
			frappe.db.sql("set session innodb_snapshot_isolation = DEFAULT")
