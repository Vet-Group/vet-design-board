"""The number of a design store: given in order, never twice, past every number Lark gave, and only once the store
went live on a floor taken after its Lark tables were frozen. Two connections never get the same number."""

import random
import string
from datetime import timedelta
from typing import ClassVar

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import now_datetime
from vet_erp.contract import testing
from vet_erp.contract.testing import APPROVER, on_another_connection
from vet_erp.contract.testing import DESIGN_DOCTYPE as DESIGN
from vet_erp.contract.testing import LEAD as DESIGN_LEAD
from vet_erp.contract.testing import LINE_DOCTYPE as LINE
from vet_erp.contract.testing import SENSITIVE_LOG as LOG
from vet_erp.contract.testing import CustomDesignCase as CustomCase
from vet_erp.contract.testing import transition_line as transition

from vet_design_board import design_sku
from vet_design_board.design_board_setup import COUNTER, SKU, SKU_WRITE, STORE, writing
from vet_design_board.tests.design_board_testing import CHANNEL_A, CHANNEL_B, LEAD, DesignBoardCase

SKIPPED = "Design SKU number skipped"


def mint(store="ABC", product="MUG", personalized=False, work_type="design"):
	return design_sku.mint(store, product, personalized, work_type)


class TestMint(DesignBoardCase):
	def test_numbers_follow_each_other(self):
		self.store("ABC")
		self.assertEqual([mint().sku for _ in range(3)], ["MUG-ABC1", "MUG-ABC2", "MUG-ABC3"])
		self.assertEqual(self.counter("ABC").last_seq, 3)
		row = frappe.get_doc(SKU, {"sku": "MUG-ABC3"})
		self.assertEqual((row.origin, row.seq, row.design_code, row.status), ("minted", 3, "ABC3", "active"))

	def test_personalized_and_video_forms(self):
		self.store("ABC")
		self.assertEqual(mint(personalized=True).sku, "MUG-ABC1#")
		self.assertEqual(mint(work_type="video").sku, "VIDEO-MUG-ABC2")

	def test_a_hyphenated_store_code(self):
		self.store("AB-C")
		self.assertEqual(mint("AB-C").sku, "MUG-AB-C1")

	def test_the_first_number_is_past_the_lark_floor(self):
		self.store("ABC", live=False, lark_frozen_at=now_datetime() - timedelta(hours=1))
		self.assertTrue(design_sku.raise_floor("ABC", 61, now_datetime()))
		self.go_live("ABC")
		self.assertEqual(frappe.db.get_value(STORE, "ABC", "floor_at_live"), 61)
		self.assertEqual(mint().sku, "MUG-ABC62")

	def test_a_floor_below_the_last_number_changes_nothing(self):
		self.store("ABC")
		frappe.db.sql("update `tabVET Design Counter` set last_seq = 70 where name = 'ABC'")
		design_sku.raise_floor("ABC", 61, now_datetime())
		self.assertEqual(mint().seq, 71)
		self.assertFalse(design_sku.raise_floor("ABC", 50, now_datetime() - timedelta(days=1)))
		self.assertEqual(self.counter("ABC").legacy_floor, 61)

	def test_a_sibling_keeps_the_design_code_and_the_counter(self):
		self.store("ABC")
		first = mint()
		twin = design_sku.sibling(first.name, "TEE", False)
		self.assertEqual((twin.sku, twin.origin, twin.seq), ("TEE-ABC1", "sibling", 1))
		self.assertEqual(self.counter("ABC").last_seq, 1)
		self.assertEqual(mint().sku, "MUG-ABC2")

	def test_a_sibling_whose_string_exists_is_refused_and_moves_nothing(self):
		self.store("ABC")
		first = mint()
		design_sku.sibling(first.name, "TEE", False)
		with self.assertRaisesRegex(frappe.ValidationError, "TEE-ABC1"):
			design_sku.sibling(first.name, "TEE", False)
		self.assertEqual(frappe.db.count(SKU, {"design_store": "ABC"}), 2)
		self.assertEqual(self.counter("ABC").last_seq, 1)

	def test_the_counter_moves_only_with_its_row(self):
		self.store("ABC")
		frappe.db.savepoint("work")
		mint()
		frappe.db.rollback(save_point="work")  # whatever failed after the mint
		self.assertEqual(self.counter("ABC").last_seq, 0)
		self.assertEqual(mint().sku, "MUG-ABC1")

	def test_a_store_not_live_mints_nothing(self):
		self.store("ABC", live=False)
		with self.assertRaises(frappe.ValidationError):
			mint()

	def test_a_number_lark_holds_above_the_floor_is_skipped_and_logged(self):
		self.store("ABC", live=False, lark_frozen_at=now_datetime() - timedelta(hours=1))
		design_sku.raise_floor("ABC", 61, now_datetime())
		self.go_live("ABC")
		self.legacy_row("MUG-ABC62", "ABC", 62)
		logged = frappe.db.count("Error Log", {"method": SKIPPED})
		self.assertEqual(mint().sku, "MUG-ABC63")
		self.assertEqual(frappe.db.count("Error Log", {"method": SKIPPED}), logged + 1)

	def test_a_void_number_is_never_given_again(self):
		self.store("ABC")
		first = mint()
		design_sku.void(first.name, "Khách huỷ")
		self.assertEqual(frappe.db.get_value(SKU, first.name, "status"), "void")
		self.legacy_row("MUG-ABC2", "ABC", 2, status="void")
		self.assertEqual(mint().sku, "MUG-ABC3")
		with self.assertRaises(frappe.ValidationError):
			design_sku.void(first.name, "lần nữa")

	def test_voiding_needs_a_reason_and_is_logged(self):
		self.store("ABC")
		first = mint()
		with self.assertRaises(frappe.ValidationError):
			design_sku.void(first.name, "  ")
		design_sku.void(first.name, "Sai sản phẩm")
		self.assertTrue(
			frappe.db.exists(
				"VET Sensitive Action Log", {"action": "design_sku_voided", "target": f"{SKU}/{first.name}"}
			)
		)

	def test_a_string_a_legacy_row_holds_without_a_store_is_skipped_quietly(self):
		self.legacy_row("MUG-ABC1")
		# The Lark dump gave no number for the store: the row names no store.
		self.store("ABC", live=False, lark_frozen_at=now_datetime() - timedelta(hours=1))
		design_sku.raise_floor("ABC", 0, now_datetime())
		self.go_live("ABC")
		frappe.local.message_log = []
		self.assertEqual(mint().sku, "MUG-ABC2")
		self.assertEqual(frappe.local.message_log, [])
		self.assertEqual(self.counter("ABC").last_seq, 2)

	def go_live(self, code):
		store = frappe.get_doc(STORE, code)
		store.status = "live"
		store.save(ignore_permissions=True)
		return store


class TestGoLive(DesignBoardCase):
	def test_refused_without_a_floor_from_lark(self):
		self.store("ABC", live=False, lark_frozen_at=now_datetime())
		with self.assertRaisesRegex(frappe.ValidationError, "chưa đủ điều kiện"):
			self.set_status("ABC", "live")

	def test_refused_without_the_freeze_time(self):
		self.store("ABC", live=False)
		design_sku.raise_floor("ABC", 5, now_datetime())
		with self.assertRaisesRegex(frappe.ValidationError, "chưa đủ điều kiện"):
			self.set_status("ABC", "live")

	def test_refused_when_the_floor_is_older_than_the_freeze(self):
		self.store("ABC", live=False, lark_frozen_at=now_datetime())
		design_sku.raise_floor("ABC", 5, now_datetime() - timedelta(minutes=5))
		with self.assertRaisesRegex(frappe.ValidationError, "chưa đủ điều kiện"):
			self.set_status("ABC", "live")

	def test_a_new_store_goes_live_without_a_floor(self):
		store = self.store("ABC")
		self.assertTrue(store.live_at)
		self.assertEqual(store.floor_at_live, 0)

	def test_codes_that_would_collide_are_refused(self):
		self.store("ABC")
		with self.assertRaisesRegex(frappe.ValidationError, "chưa đủ điều kiện"):
			self.store("X-ABC", CHANNEL_B)
		with self.assertRaisesRegex(frappe.ValidationError, "chưa đủ điều kiện"):
			self.store("AB1", CHANNEL_B)
		self.store("AB-C", CHANNEL_B)

	def test_a_new_store_flag_is_refused_once_lark_rows_exist(self):
		self.store("ABC", live=False)
		self.legacy_row("MUG-ABC7", "ABC", 7)
		store = frappe.get_doc(STORE, "ABC")
		store.no_lark_history = 1
		with self.assertRaises(frappe.ValidationError):
			store.save(ignore_permissions=True)

	def test_a_new_store_is_refused_when_lark_gave_its_code_on_a_row_of_no_store(self):
		self.legacy_row("MUG-XABC4")  # another code ending in ABC
		self.store("ABD")
		self.legacy_row("MUG-ABC7#")
		with self.assertRaisesRegex(frappe.ValidationError, "Lark đã cấp SKU"):
			self.store("ABC")

	def test_a_new_store_is_refused_when_a_lark_sku_with_a_designer_suffix_carries_its_code(self):
		self.legacy_row("MUG-ABC7-D12")
		with self.assertRaisesRegex(frappe.ValidationError, "Lark đã cấp SKU"):
			self.store("ABC")

	def test_a_collision_with_a_store_the_person_cannot_see_does_not_name_it(self):
		self.store("ABC", CHANNEL_B)
		frappe.get_doc(
			{"doctype": "User Permission", "user": LEAD, "allow": "VET Channel Store", "for_value": CHANNEL_A}
		).insert(ignore_permissions=True)
		self.addCleanup(frappe.clear_cache, user=LEAD)  # Frappe caches user permissions past the rollback
		with self.assertRaisesRegex(frappe.ValidationError, "một store khác") as refused:
			self.as_user(LEAD, self.store, "X-ABC")
		self.assertNotIn("ABC", str(refused.exception))

	def test_what_going_live_fixed_does_not_change(self):
		self.store("ABC", live=False, lark_frozen_at=now_datetime() - timedelta(hours=1))
		design_sku.raise_floor("ABC", 9, now_datetime())
		self.set_status("ABC", "live")
		for field, value in (
			("floor_at_live", 3),
			("live_at", now_datetime() + timedelta(days=1)),
			("lark_frozen_at", now_datetime()),
		):
			store = frappe.get_doc(STORE, "ABC")
			store.set(field, value)
			with self.subTest(field=field), self.assertRaises(frappe.ValidationError):
				store.save(ignore_permissions=True)

	def test_a_store_never_goes_back_to_legacy_and_closing_stops_minting(self):
		self.store("ABC")
		self.set_status("ABC", "closed")
		with self.assertRaises(frappe.ValidationError):
			mint()
		with self.assertRaises(frappe.ValidationError):
			self.set_status("ABC", "legacy")
		self.set_status("ABC", "live")
		self.assertEqual(mint().sku, "MUG-ABC1")

	def test_a_rest_save_cannot_write_the_go_live_fields(self):
		store = self.store("ABC", live=False)
		store.live_at, store.floor_at_live = now_datetime(), 40
		store.save(ignore_permissions=True)
		self.assertEqual(list(frappe.db.get_value(STORE, "ABC", ["live_at", "floor_at_live"])), [None, 0])

	def set_status(self, code, status):
		store = frappe.get_doc(STORE, code)
		store.status = status
		store.save(ignore_permissions=True)


class TestServiceOnly(DesignBoardCase):
	def test_the_registry_is_written_only_by_the_service(self):
		self.store("ABC")
		row = frappe.get_doc(SKU, mint().name)
		row.product = "TEE"
		with self.assertRaises(frappe.PermissionError):
			row.save(ignore_permissions=True)
		with self.assertRaises(frappe.ValidationError):
			frappe.delete_doc(SKU, row.name, ignore_permissions=True)
		with self.assertRaises(frappe.ValidationError):
			frappe.rename_doc(SKU, row.name, "renamed-sku", force=True)
		with self.assertRaises(frappe.PermissionError):
			frappe.get_doc({"doctype": SKU, "sku": "MUG-NEW1", "origin": "legacy"}).insert(
				ignore_permissions=True
			)

	def test_the_counter_is_written_only_by_the_service(self):
		self.store("ABC")
		counter = frappe.get_doc(COUNTER, "ABC")
		counter.last_seq = 0
		with self.assertRaises(frappe.PermissionError):
			counter.save(ignore_permissions=True)
		with self.assertRaises(frappe.ValidationError):
			frappe.delete_doc(COUNTER, "ABC", ignore_permissions=True)

	def test_a_store_is_never_deleted_or_renamed(self):
		self.store("ABC")
		with self.assertRaises(frappe.ValidationError):
			frappe.delete_doc(STORE, "ABC", ignore_permissions=True)
		with self.assertRaises(frappe.ValidationError):
			frappe.rename_doc(STORE, "ABC", "ABD", force=True)


class TestMintAcrossConnections(IntegrationTestCase):
	"""What two connections see needs committed rows: each test commits a store of its own, and the class removes
	every row of those stores at the end."""

	stores: ClassVar[list[str]] = []

	def setUp(self):
		super().setUp()
		code = "RACE" + "".join(random.choices(string.ascii_uppercase, k=6))
		frappe.get_doc(
			{"doctype": STORE, "store_code": code, "label": code, "status": "live", "no_lark_history": 1}
		).insert(ignore_permissions=True)
		frappe.db.commit()  # nosemgrep
		self.stores.append(code)
		self.code = code

	@classmethod
	def tearDownClass(cls):
		frappe.db.rollback()
		for code in cls.stores:
			frappe.db.delete(SKU, {"design_store": code})
			frappe.db.delete(COUNTER, {"name": code})
			frappe.db.delete(STORE, {"name": code})
		frappe.db.commit()  # nosemgrep
		super().tearDownClass()

	def snapshot_isolation(self, value: int) -> None:
		"""Set for this connection's next transaction (MariaDB reads it when a transaction starts); production runs
		with it off (infra/host/mariadb.cnf), MariaDB 11.6+ defaults it on."""
		before = frappe.db.sql("select @@session.innodb_snapshot_isolation")[0][0]
		frappe.db.sql("set session innodb_snapshot_isolation = %s", value)
		self.addCleanup(frappe.db.sql, "set session innodb_snapshot_isolation = %s", before)

	def taken_elsewhere_after_the_snapshot(self) -> None:
		code = self.code
		frappe.db.sql("select last_seq from `tabVET Design Counter` where name = %s", code)  # the snapshot

		def take_one():
			with writing(SKU_WRITE):
				frappe.get_doc(
					{
						"doctype": SKU,
						"sku": f"OTHER-{code}1",
						"origin": "legacy",
						"design_store": code,
						"seq": 1,
					}
				).insert(ignore_permissions=True)

		self.assertNotIn("error", on_another_connection(take_one))

	def test_a_number_committed_elsewhere_after_this_transaction_began_is_skipped(self):
		self.snapshot_isolation(0)
		self.taken_elsewhere_after_the_snapshot()
		self.assertEqual(mint(self.code).seq, 2)

	def test_with_snapshot_isolation_the_mint_fails_instead_of_giving_a_taken_number(self):
		self.snapshot_isolation(1)
		self.taken_elsewhere_after_the_snapshot()
		with self.assertRaises(frappe.QueryDeadlockError):
			mint(self.code)
		frappe.db.rollback()
		self.assertEqual(frappe.db.get_value(COUNTER, self.code, "last_seq"), 0)

	def test_a_second_connection_waits_for_the_counter_and_then_gets_the_next_number(self):
		code = self.code
		first = mint(code)
		waited = on_another_connection(
			lambda: frappe.db.sql(
				"select last_seq from `tabVET Design Counter` where name = %s for update nowait", code
			)
		)
		self.assertIn("error", waited)
		frappe.db.commit()  # nosemgrep
		after = on_another_connection(lambda: mint(code).seq)
		self.assertEqual(after.get("result"), first.seq + 1)


class TestAPersonalizedSkuOfTheDesignBoard(CustomCase):
	PERSONAL = "CUS-SKU-P1#"

	def registry(self, sku: str, personalized: int, status: str = "active") -> None:
		with writing(SKU_WRITE):
			frappe.get_doc(
				{
					"doctype": SKU,
					"sku": sku,
					"origin": "legacy",
					"work_type": "design",
					"status": status,
					"personalized": personalized,
				}
			).insert(ignore_permissions=True)

	def ask(self, line: str) -> dict:
		return self.as_user(APPROVER, testing.make_request, line, "front", "Missing file")

	def custom(self, sku: str) -> int:
		return frappe.db.get_value(DESIGN, sku, "is_custom")

	def test_its_new_design_is_customize_logged_and_reaches_the_open_items(self):
		self.registry(self.PERSONAL, 1)
		order = self.ingest(sku=self.PERSONAL, serial=2)
		line = self.lines_of(order)[0]
		self.design(self.PERSONAL)
		self.assertEqual(self.custom(self.PERSONAL), 1)
		self.assertEqual(self.logged("sku_custom_set", f"{DESIGN}/{self.PERSONAL}"), 1)
		reason = frappe.db.get_value(LOG, {"target": f"{DESIGN}/{self.PERSONAL}"}, "reason")
		self.assertIn("automatic", reason)
		self.work()
		self.assertEqual(self.state(line), ("Blocked", "CUSTOM_BRIEF"))
		self.assertEqual(self.own(line), f"{self.PERSONAL}@{order}")

	def test_an_item_of_it_without_a_design_takes_no_upload_or_request_at_the_item(self):
		self.registry(self.PERSONAL, 1)
		order = self.ingest(sku=self.PERSONAL, serial=2)
		line = self.lines_of(order)[0]
		with self.assertRaisesRegex(frappe.ValidationError, "resolve lại"):
			self.send(self.master(), line=line)
		with self.assertRaisesRegex(frappe.ValidationError, "resolve lại"):
			self.ask(line)
		self.assertFalse(frappe.db.exists(DESIGN, self.PERSONAL))
		self.assertFalse(frappe.db.exists(testing.REQUEST_DOCTYPE, {"line": line}))
		self.design(self.PERSONAL)  # the design board approves the task: the item gets a design of its own
		self.work()
		name = self.ask(line)["name"]
		self.assertEqual(
			frappe.db.get_value(testing.REQUEST_DOCTYPE, name, "design"), f"{self.PERSONAL}@{order}"
		)

	def test_an_item_held_for_a_person_without_a_design_takes_no_upload_or_request_either(self):
		# Its release resolves it again and makes it Customize: a file put in the SKU's design would not be printed.
		self.registry(self.PERSONAL, 1)
		line = self.lines_of(self.ingest(sku=self.PERSONAL, serial=2))[0]
		self.assertEqual(self.state(line)[0], "Blocked")
		# Held as `channel_lines` holds a Blocked line.
		frappe.db.set_value(LINE, line, "reason_code", "CHANNEL_DESYNC")
		with self.assertRaisesRegex(frappe.ValidationError, "resolve lại"):
			self.send(self.master(), line=line)
		with self.assertRaisesRegex(frappe.ValidationError, "resolve lại"):
			self.ask(line)
		self.assertFalse(frappe.db.exists(DESIGN, self.PERSONAL))
		self.assertFalse(frappe.db.exists(testing.REQUEST_DOCTYPE, {"line": line}))

	def test_a_person_who_flags_it_before_its_design_exists_is_logged_once_as_the_person(self):
		self.registry(self.PERSONAL, 1)
		self.ingest(sku=self.PERSONAL, serial=2)
		self.as_user(DESIGN_LEAD, testing.set_sku_custom, self.PERSONAL, 1)
		self.assertEqual(self.custom(self.PERSONAL), 1)
		self.assertEqual(self.logged("sku_custom_set", f"{DESIGN}/{self.PERSONAL}"), 1)
		reason = frappe.db.get_value(LOG, {"target": f"{DESIGN}/{self.PERSONAL}"}, "reason")
		self.assertNotIn("automatic", reason)

	def test_a_sku_the_board_did_not_make_personalized_is_not_flagged(self):
		self.registry("CUS-SKU-N1", 0)
		self.registry("CUS-SKU-V1#", 1, status="void")
		# The last ends in `#` but the registry does not know it.
		for sku in ("CUS-SKU-N1", "CUS-SKU-V1#", "CUS-SKU-X1#"):
			self.design(sku)
			self.assertEqual(self.custom(sku), 0, sku)
			self.assertEqual(self.logged("sku_custom_set", f"{DESIGN}/{sku}"), 0, sku)

	def test_a_flag_a_person_removed_stays_removed(self):
		self.registry(self.PERSONAL, 1)
		self.design(self.PERSONAL)
		self.as_user(DESIGN_LEAD, testing.set_sku_custom, self.PERSONAL, 0)
		frappe.get_doc(DESIGN, self.PERSONAL).save(ignore_permissions=True)
		line = self.lines_of(self.ingest(sku=self.PERSONAL, serial=2))[0]
		self.work()
		self.assertEqual(self.custom(self.PERSONAL), 0)
		self.assertEqual(frappe.db.get_value(LINE, line, ["state", "is_custom"]), ("Ready", 0))

	def test_a_page_reads_the_flags_of_its_skus_once_in_advance(self):
		self.registry(self.PERSONAL, 1)
		self.design("CUS-SKU-F1")
		frappe.db.set_value(DESIGN, "CUS-SKU-F1", "is_custom", 1)
		skus = (self.PERSONAL, "CUS-SKU-F1", "CUS-SKU-PLAIN1")
		self.assertEqual([testing.sku_turns(s) for s in skus], [True, True, False])
		frappe.flags.resolve_cache = {}
		try:
			testing.preload_turns(skus)
			# The page answers from what it read in advance, not from the tables again.
			frappe.db.set_value(DESIGN, "CUS-SKU-F1", "is_custom", 0)
			self.assertEqual([testing.sku_turns(s) for s in skus], [True, True, False])
		finally:
			frappe.flags.resolve_cache = None
		self.assertFalse(testing.sku_turns("CUS-SKU-F1"))

	def test_the_report_counts_personalized_skus_whose_design_is_not_customize(self):
		before, flagged, no_design, plain, void = (
			"CUS-SKU-P2#",
			"CUS-SKU-P3#",
			"CUS-SKU-P4#",
			"CUS-SKU-N2",
			"CUS-SKU-V2#",
		)
		for sku in (before, void):  # their registry rows come later (a Lark import): not flagged
			self.design(sku)
		self.registry(before, 1)
		self.registry(void, 1, status="void")
		for serial in (2, 3, 4):
			self.ingest(sku=before, serial=serial)
		held = self.lines_of(self.ingest(sku=before, serial=5))[0]
		# Left to a person: the flag turns it only when the person releases it, so it is not counted.
		transition(held, "dispatch_nack", reason_code="DSP_NACK")
		self.registry(flagged, 1)
		self.design(flagged)
		self.registry(no_design, 1)
		self.registry(plain, 0)
		self.design(plain)
		self.assertEqual(self.custom(before), 0)
		report = testing.personalized_not_custom()
		rows = {r.sku: r.open_items for r in report["rows"]}
		self.assertEqual(rows.get(before), 3)
		for sku in (flagged, no_design, plain, void):
			self.assertNotIn(sku, rows)
		self.assertEqual((report["skus"], report["open_items"]), (len(rows), sum(rows.values())))
