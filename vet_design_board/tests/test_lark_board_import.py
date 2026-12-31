"""The Lark import on the made-up dumps of `vet_erp/core/tests/fixtures/lark_board` (`second/` is a later dump of the
same Base). Apply runs inside each test's savepoint with its per-step commit turned off; the dry-run, which ends with a
full rollback, runs in a class of its own around a committed live store that another connection locks meanwhile."""

import json
import shutil
import tempfile
from datetime import date, datetime
from pathlib import Path
from typing import ClassVar
from unittest.mock import patch
from zoneinfo import ZoneInfo

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import cint, get_datetime, get_system_timezone
from vet_erp.contract.testing import on_another_connection

from vet_design_board import design_points, design_sku, design_task, lark_board_import
from vet_design_board.design_board_setup import (
	CATEGORY,
	COUNTER,
	EVENT,
	MONTH,
	MONTH_WRITE,
	PRODUCT,
	SETTINGS,
	SKU,
	SKU_WRITE,
	STORE,
	TASK,
	writing,
)
from vet_design_board.patches import fill_legacy_design_product, replace_lark_lookup_product
from vet_design_board.tests.design_board_testing import CHANNEL_A, DRAWER, LEAD, SELLER_A, DesignBoardCase

DUMP = Path(__file__).resolve().parents[1] / "core" / "tests" / "fixtures" / "lark_board"
SECOND = DUMP / "second"
FENCE = "2026-04"
DESIGN_A, ORDER = "tblFakeDesignA01", "tblFakeOrder0001"


def config() -> dict:
	conf = json.loads((DUMP / "config.json").read_text(encoding="utf-8"))
	conf.update(designers={"DA": DRAWER, "DB": LEAD}, lark_users={"ou_fake_seller": SELLER_A})
	return conf


def task_of(record_id: str, table: str = DESIGN_A) -> frappe._dict | None:
	return frappe.db.get_value(TASK, {"legacy_key": f"{table}:{record_id}"}, ["*"], as_dict=True)


def events_in_order(task: str) -> bool:
	idx = [r[0] for r in frappe.db.sql(f"select idx from `tab{EVENT}` where parent = %s order by idx", task)]
	return idx == list(range(1, cint(frappe.db.get_value(TASK, task, "events_count")) + 1))


def site_time(moment: str) -> datetime:
	return datetime.fromisoformat(moment).astimezone(ZoneInfo(get_system_timezone())).replace(tzinfo=None)


def report_text(path: Path) -> str:
	return path.read_text(encoding="utf-8")


class ImportCase(DesignBoardCase):
	def setUp(self):
		super().setUp()
		settings = frappe.get_single(SETTINGS)
		settings.last_lark_month = FENCE
		settings.save(ignore_permissions=True)
		commit = patch.object(lark_board_import, "_commit")
		commit.start()
		self.addCleanup(commit.stop)
		folder = Path(tempfile.mkdtemp())
		self.addCleanup(shutil.rmtree, folder, True)
		self.folder, self.report = folder, folder / "report.json"

	def apply(self, dump: Path = DUMP, **kwargs) -> dict:
		values = {"apply": 1, "confirm": frappe.local.site, **kwargs}
		return lark_board_import.run(str(dump), config(), str(self.report), **values)

	def report_data(self) -> dict:
		return json.loads(report_text(self.report))

	def dump_copy(self, source: Path = DUMP, dumped_at: str | None = None) -> Path:
		copy = Path(tempfile.mkdtemp(dir=self.folder))
		shutil.copytree(source, copy, dirs_exist_ok=True, ignore=shutil.ignore_patterns("second"))
		if dumped_at:
			(copy / "_meta.json").write_text(json.dumps({"dumped_at": dumped_at}), encoding="utf-8")
		return copy


class TestApplyGuards(ImportCase):
	def test_apply_is_refused_without_its_guards(self):
		before = frappe.db.count(TASK)
		with self.assertRaisesRegex(frappe.ValidationError, "confirm must be the site name"):
			self.apply(confirm="another.site")
		undated = self.folder / "undated"
		shutil.copytree(DUMP, undated, ignore=shutil.ignore_patterns("_meta.json", "second"))
		with self.assertRaisesRegex(frappe.ValidationError, "no _meta.json"):
			self.apply(undated)
		with patch.dict(frappe.local.conf, {"vet_env": "production"}):
			with self.assertRaisesRegex(frappe.ValidationError, "vet_design_import_allowed"):
				self.apply()
		conf = config()
		conf["live_codes"] = {}
		with self.assertRaisesRegex(frappe.ValidationError, "without a live code in the config: AB1"):
			lark_board_import.run(str(DUMP), conf, str(self.report), apply=1, confirm=frappe.local.site)
		frappe.db.set_single_value(SETTINGS, "last_lark_month", "")
		with self.assertRaisesRegex(frappe.ValidationError, "has no last_lark_month"):
			self.apply()
		self.assertEqual(frappe.db.count(TASK), before)
		self.assertFalse(self.report.exists())

	def test_apply_is_refused_on_a_dump_it_cannot_trust(self):
		before = frappe.db.count(TASK)
		conf = config()
		del conf["tables"]["tblFakeDashbrd01"]
		with self.assertRaisesRegex(frappe.ValidationError, "tables not in config.tables: tblFakeDashbrd01"):
			lark_board_import.run(str(DUMP), conf, str(self.report), apply=1, confirm=frappe.local.site)
		needs = {"video": (*lark_board_import.core.NEEDS["video"], "A new column")}
		with patch.dict(lark_board_import.core.NEEDS, needs):
			with self.assertRaisesRegex(frappe.ValidationError, "tables missing columns: tblFakeVideo0001"):
				self.apply()
		two_codes = {"Test Store": ["ABC", "ABD"]}
		with patch.object(lark_board_import.core, "ambiguous_store_names", return_value=two_codes):
			with self.assertRaisesRegex(frappe.ValidationError, "more than one code: Test Store"):
				self.apply()
		for moment in ("2026-07-01T10:00:00+07:00", "2099-01-01T10:00:00+07:00"):
			with self.assertRaisesRegex(
				frappe.ValidationError, "before a record's last edit or in the future"
			):
				self.apply(self.dump_copy(dumped_at=moment))
		self.assertEqual(frappe.db.count(TASK), before)

	def test_apply_is_refused_until_the_partner_stores_are_settled(self):
		before = frappe.db.count(TASK)
		conf = config()
		conf["channel_stores"] = {**conf["channel_stores"], "PTN": conf["channel_stores"]["ABC"]}
		with self.assertRaisesRegex(frappe.ValidationError, "the channel store of a partner store: ABC"):
			lark_board_import.run(str(DUMP), conf, str(self.report), apply=1, confirm=frappe.local.site)
		conf = config()
		conf["partner_tables"] = [*conf["partner_tables"], DESIGN_A]
		with self.assertRaisesRegex(
			frappe.ValidationError, "without a decision in config.mixed_stores: "
		) as caught:
			lark_board_import.run(str(DUMP), conf, str(self.report), apply=1, confirm=frappe.local.site)
		mixed = str(caught.exception).split("mixed_stores: ", 1)[1].split(";", 1)[0].split(", ")
		self.assertEqual(frappe.db.count(TASK), before)
		conf["mixed_stores"] = dict.fromkeys(mixed, "vet")
		lark_board_import.run(str(DUMP), conf, str(self.report), apply=1, confirm=frappe.local.site)
		self.assertEqual(set(self.report_data()["stores"]["partner"]) & set(mixed), set())

	def test_apply_is_refused_on_a_dump_older_than_one_applied(self):
		self.apply(SECOND)
		with self.assertRaisesRegex(frappe.ValidationError, "older than one already applied"):
			self.apply()


class TestApply(ImportCase):
	def test_apply_imports_the_dump(self):
		summary = self.apply()
		stores = {s.name: s for s in frappe.get_all(STORE, fields=["*"])}
		for code in ("ABC", "AB-C", "ABX", "XYZ", "LKQ", "PTN"):
			self.assertEqual(stores[code].status, "legacy", code)
		self.assertEqual((stores["ABX"].legacy_code, stores["ABC"].channel_store), ("AB1", CHANNEL_A))
		self.assertEqual(stores["ABC"].label, "Test Store ABC")
		legacy = frappe.get_all(TASK, filters={"is_legacy": 1}, fields=["name", "work_type", "sku_ref"])
		self.assertEqual(len(legacy), 21)
		self.assertTrue(all(events_in_order(t.name) for t in legacy))
		self.assertEqual({t.sku_ref for t in legacy if t.work_type == "order"}, {None})
		self.assertEqual(frappe.db.count(SKU, {"origin": "legacy"}), 18)
		# A partner table is imported like the others, and the stores of its codes are partner stores.
		self.assertEqual(task_of("recFakeP001", "tblFakePartner01").design_store, "PTN")
		self.assertEqual((stores["PTN"].partner, stores["ABC"].partner), (1, 0))
		self.assertEqual(summary["partner_stores"], 1)
		gone = task_of("recFakeB002", "tblFakeDesignB01")
		self.assertEqual((gone.design_store, gone.sku), (None, "MUG-QRS9-DB"))
		shared = frappe.get_doc(SKU, {"sku": "MUG-ABC61-DA"})
		self.assertEqual((shared.legacy_records, shared.first_task), (2, task_of("recFakeA001").name))
		self.assertEqual(task_of("recFakeA009").sku_ref, shared.name)
		task = task_of("recFakeA004")
		self.assertEqual(
			(task.design_store, task.status, task.designer, task.points), ("ABC", "done", DRAWER, 2)
		)
		category = frappe.db.get_value(CATEGORY, {"category_name": "Mug thường"})
		self.assertEqual(
			(task.requested_by, task.category, task.done_day), (SELLER_A, category, date(2026, 3, 12))
		)
		# A design task carries its category's product, as one asked for on the ERP does.
		self.assertEqual(task.product, "MUG")
		self.assertEqual(
			(task.request_text, task.reference_links, task.note),
			("Test brief A004\nsecond line", "https://example.test/ref-a004", "Test note A004"),
		)
		self.assertEqual(task_of("recFakeA011").design_store, "ABX")
		self.assertTrue(frappe.db.exists(PRODUCT, "TSHIRT"))
		self.assertFalse(frappe.db.exists(PRODUCT, "VIDEO"))
		# Lark used 99 on a row the import leaves out (unknown status): it still counts.
		counter = self.counter("ABC")
		self.assertEqual((counter.legacy_floor, counter.last_seq), (99, 0))
		self.assertEqual(summary["missing_from_dump"], 0)
		self.assertEqual(get_datetime(counter.floor_set_at), site_time("2026-07-15T10:00:00+07:00"))
		self.assertEqual(self.counter("XYZ").legacy_floor, 105)
		designers = {row.legacy_code: row for row in frappe.get_single(SETTINGS).designers}
		self.assertEqual((designers["DA"].user, designers["DB"].user), (DRAWER, LEAD))
		self.assertNotIn("OUTS", designers)
		march = frappe.get_doc(MONTH, "2026-03")
		self.assertEqual((march.source, march.status, march.leader), ("lark", "closed", LEAD))
		self.assertEqual({row.designer: row.points for row in march.designers}, {DRAWER: 15, LEAD: 2})
		for later in ("2026-06", "2026-07"):
			self.assertFalse(frappe.db.exists(MONTH, later))
		# An order-return row done after the fence is counted, not imported, and scores nothing on ERP.
		self.assertIsNone(task_of("recFakeO002", ORDER))
		self.assertEqual(summary["order_after_fence"], {"count": 1, "points": "1.5"})
		self.assertEqual(design_points.points_by_day("2026-07"), [])
		self.assertEqual((summary["conflicts"], summary["conflict_counts"]), (1, {"order_after_fence": 1}))
		self.assertEqual((summary["duplicate_skus"], summary["rows"]["imported"]), (1, 21))
		report = self.report_data()
		self.assertEqual(report["tables"][DESIGN_A]["skipped"], {"empty": 1, "unknown_status": 1})
		self.assertEqual(report["tables"]["tblFakeDesignB01"]["without_store"], 1)
		self.assertEqual(self.counter("PTN").legacy_floor, 4)
		self.assertEqual(report["stores"]["tables"]["PTN"], ["tblFakePartner01"])
		self.assertEqual(
			(report["stores"]["partner"], report["stores"]["partner_and_internal"]), (["PTN"], [])
		)
		self.assertEqual(report["stores"]["unmapped"], ["AB1", "LKQ", "PTN", "XYZ"])
		self.assertEqual(report["designers"]["unmapped"], {"OUTS": 1})
		self.assertEqual(report["stores"]["names"], {"ABC": ["Test Store ABC", "Test Store ABC renamed"]})
		self.assertEqual(list(report["products"]["refused"]), ["VIDEO"])
		self.assertEqual(report["categories"]["long_refs"], 1)
		tshirt = frappe.get_doc(CATEGORY, {"category_name": "Áo thun test"})
		# Its row has a new code: the category starts with it, marked as having its new code.
		self.assertEqual((tshirt.product, tshirt.product_confirmed, tshirt.supplier_refs), ("TSHIRT", 1, []))
		self.assertFalse(frappe.db.exists(PRODUCT, "TSHIRTX"))
		self.assertEqual(report["months"]["skipped_erp"], ["2026-06", "2026-07"])
		imported = report["reconciliation"]["imported"]["2026-03"]
		self.assertEqual(imported["different"], [])
		# The outsourced designer has no daily row.
		daily = report["reconciliation"]["lark_daily"]["2026-03"]
		self.assertEqual(
			(daily["different"], daily["only_lark"], daily["only_ours"]), ([], [], ["OUTS 2026-03-17"])
		)
		text = report_text(self.report)
		self.assertNotIn("@", text)
		self.assertNotIn("Test Designer", text)

	def test_html_typed_on_lark_is_sanitized_even_when_the_text_parses_as_json(self):
		copy = self.dump_copy()
		records = copy / "records" / f"{DESIGN_A}.jsonl"
		typed = '["<img src=x onerror=alert(1)>"]'
		lines = records.read_text(encoding="utf-8").splitlines()
		for i, line in enumerate(lines):
			record = json.loads(line)
			if record["record_id"] == "recFakeA004":
				record["fields"].update({"Yêu cầu thiết kế": typed, "Chủ đề": typed, "Cấp độ": typed})
				lines[i] = json.dumps(record, ensure_ascii=False)
		records.write_text("\n".join(lines) + "\n", encoding="utf-8")
		self.apply(copy)
		task = task_of("recFakeA004")
		stored = (task.request_text, task.theme, json.loads(task.legacy_data)["level"])
		self.assertFalse([text for text in stored if "onerror" in text], stored)
		self.assertEqual(stored, (design_task._clean(typed),) * 3)

	def test_a_second_apply_on_the_same_dump_changes_nothing(self):
		self.apply()
		counts = {doctype: frappe.db.count(doctype) for doctype in (STORE, SKU, TASK, EVENT, MONTH, CATEGORY)}
		modified = frappe.get_all(TASK, filters={"is_legacy": 1}, pluck="modified", order_by="name")
		rows = self.apply()["rows"]
		self.assertEqual(
			[rows[k] for k in ("imported", "updated", "sku_changed", "unchanged")], [0, 0, 0, 21]
		)
		self.assertEqual({doctype: frappe.db.count(doctype) for doctype in counts}, counts)
		self.assertEqual(
			frappe.get_all(TASK, filters={"is_legacy": 1}, pluck="modified", order_by="name"), modified
		)
		report = self.report_data()
		self.assertEqual((report["sku"]["registry_created"], report["months"]["written"]), (0, []))
		self.assertEqual(report["stores"]["created"], [])

	def test_the_patch_gives_an_older_lark_design_task_its_category_product_once(self):
		self.apply()
		task = task_of("recFakeA004")
		# As the import left a design task before it set the product.
		frappe.db.set_value(TASK, task.name, "product", None, update_modified=False)

		self.assertEqual(fill_legacy_design_product.execute(), 1)

		self.assertEqual(
			frappe.db.get_value(TASK, task.name, ["product", "modified"]), ("MUG", task.modified)
		)
		self.assertEqual(fill_legacy_design_product.execute(), 0)

	def test_a_design_task_takes_its_category_product_when_lark_holds_the_lookup_id(self):
		copy = self.dump_copy()
		records = copy / "records" / f"{DESIGN_A}.jsonl"
		lines = records.read_text(encoding="utf-8").splitlines()
		for i, line in enumerate(lines):
			record = json.loads(line)
			if record["record_id"] == "recFakeA004":
				record["fields"]["Mã sản phẩm"] = ["optFakeLookup"]
				lines[i] = json.dumps(record, ensure_ascii=False)
		records.write_text("\n".join(lines) + "\n", encoding="utf-8")
		self.apply(copy)
		task = task_of("recFakeA004")
		self.assertEqual((task.product, frappe.db.get_value(SKU, task.sku_ref, "product")), ("MUG", "MUG"))

	def test_the_patch_replaces_a_lark_lookup_id_on_an_older_task_and_its_sku_once(self):
		self.apply()
		task = task_of("recFakeA004")
		# As the import left a design task and its SKU when it took Lark's lookup id for their product.
		frappe.db.set_value(TASK, task.name, "product", "optFakeLookup", update_modified=False)
		frappe.db.set_value(SKU, task.sku_ref, "product", "optFakeLookup", update_modified=False)

		self.assertEqual(replace_lark_lookup_product.execute(), 2)

		self.assertEqual(
			frappe.db.get_value(TASK, task.name, ["product", "modified"]), ("MUG", task.modified)
		)
		self.assertEqual(frappe.db.get_value(SKU, task.sku_ref, "product"), "MUG")
		self.assertEqual(replace_lark_lookup_product.execute(), 0)

	def test_a_category_differing_only_in_accents_is_the_existing_one(self):
		existing = frappe.get_doc(
			{"doctype": CATEGORY, "category_name": "Ao thun test", "points": 1, "active": 1}
		).insert(ignore_permissions=True)
		self.apply()
		self.assertIn("Áo thun test", self.report_data()["categories"]["duplicates"])
		self.assertEqual(
			frappe.get_all(CATEGORY, filters={"category_name": ["like", "%thun test"]}, pluck="name"),
			[existing.name],
		)

	def test_legacy_rows_refuse_moves(self):
		self.apply()
		with self.assertRaisesRegex(frappe.ValidationError, "chỉ để xem"):
			self.as_user(DRAWER, design_task.claim, task_of("recFakeA003").name, "todo")

	def test_a_conflict_row_still_raises_the_floor(self):
		self.store("XYZ")
		summary = self.apply()
		self.assertEqual(summary["conflict_counts"]["above_live_floor"], 2)
		self.assertIsNone(task_of("recFakeA013"))
		self.assertEqual(self.counter("XYZ").legacy_floor, 105)
		self.assertEqual(design_sku.mint("XYZ", "MUG", False, "design").seq, 106)

	def test_a_row_in_an_erp_closed_month_leaves_the_month_alone(self):
		with writing(MONTH_WRITE):
			frappe.get_doc(
				{
					"doctype": MONTH,
					"year_month": "2026-06",
					"source": "erp",
					"status": "closed",
					"designers": [{"designer": DRAWER, "points": 40, "required_points": 100, "workdays": 26}],
				}
			).insert(ignore_permissions=True)
		before = frappe.get_doc(MONTH, "2026-06").as_dict()
		summary = self.apply()
		after = frappe.get_doc(MONTH, "2026-06").as_dict()
		self.assertEqual(after.modified, before.modified)
		self.assertEqual([r.points for r in after.designers], [40])
		self.assertEqual(summary["conflict_counts"]["closed_month"], 1)
		self.assertIsNone(task_of("recFakeA006"))
		conflict = next(c for c in self.report_data()["conflicts"] if c["kind"] == "closed_month")
		self.assertEqual(
			conflict,
			{
				"kind": "closed_month",
				"legacy_key": f"{DESIGN_A}:recFakeA006",
				"store_code": "ABC",
				"seq": 67,
				"month": "2026-06",
				"points": "2",
			},
		)


class TestPeople(ImportCase):
	"""A Lark person is the ERP user of their Lark e-mail, and a later import puts an account found since on the tasks
	that have nobody there, whatever their points. The fixture's people have `@example.test` e-mails no user holds."""

	OUTS, SELLER = "designer-outs@example.test", "seller@example.test"

	def user(self, email: str, role: str) -> str:
		return (
			frappe.get_doc(
				{
					"doctype": "User",
					"email": email,
					"first_name": "Lark",
					"send_welcome_email": 0,
					"user_type": "System User",
					"roles": [{"role": role}],
				}
			)
			.insert(ignore_permissions=True)
			.name
		)

	def run_without_lark_users(self) -> dict:
		conf = config()
		conf["lark_users"] = {}
		return lark_board_import.run(str(DUMP), conf, str(self.report), apply=1, confirm=frappe.local.site)

	def test_a_lark_person_whose_email_is_an_erp_user_is_that_user(self):
		outs = self.user(self.OUTS, "VET Designer")
		self.apply()
		report = self.report_data()
		self.assertEqual(report["designers"]["unmapped"], {})
		self.assertEqual((report["people"]["by_email"], report["people"]["designer_codes_by_person"]), (1, 1))
		self.assertEqual(task_of("recFakeA017").designer, outs)
		self.assertNotIn(self.OUTS, report_text(self.report))

	def test_a_reimport_puts_an_account_found_since_on_tasks_with_locked_points(self):
		self.run_without_lark_users()
		before = self.report_data()["people"]["tasks_without_requester"]
		task = task_of("recFakeA017")
		self.assertEqual((task.designer, task.requested_by, task.legacy_designer_code), (None, None, "OUTS"))
		frappe.db.set_value(TASK, task.name, "points_status", "locked", update_modified=False)
		outs, seller = self.user(self.OUTS, "VET Designer"), self.user(self.SELLER, "VET Seller")
		summary = self.run_without_lark_users()
		after = task_of("recFakeA017")
		self.assertEqual(
			(after.designer, after.requested_by, after.points_status, after.points),
			(outs, seller, "locked", task.points),
		)
		self.assertTrue(events_in_order(after.name))
		self.assertEqual(task_of("recFakeA001").requested_by, seller)
		self.assertGreater(summary["rows"]["people"], 0)
		self.assertLess(self.report_data()["people"]["tasks_without_requester"], before)
		self.assertEqual(self.run_without_lark_users()["rows"]["people"], 0)


class TestReimport(ImportCase):
	def setUp(self):
		super().setUp()
		self.apply()

	def test_the_second_dump_refreshes_open_rows_and_repoints_a_changed_sku(self):
		design_task.set_month_points_status(date(2026, 2, 1), date(2026, 2, 28), "locked")
		annotated = task_of("recFakeA004").name
		self.as_user(SELLER_A, design_task.annotate, annotated, "amazon_listing", "")
		counter = self.counter("ABC")
		old_ref = task_of("recFakeA003").sku_ref
		summary = self.apply(SECOND)
		self.assertEqual(summary["rows"]["sku_changed"], 2)
		self.assertEqual(task_of("recFakeA001").points, 2)  # locked: untouched
		self.assertEqual(self.report_data()["tables"][DESIGN_A]["skipped"]["points_locked"], 1)
		done = task_of("recFakeA002")
		self.assertEqual((done.status, done.done_day), ("done", date(2026, 4, 20)))
		self.assertIsNotNone(done.done_at)
		self.assertEqual(task_of("recFakeA005").points, 1.5)
		kept = task_of("recFakeA004")
		self.assertEqual((kept.amazon_listing, kept.creative_ratio), (None, "not_listed"))
		moved = task_of("recFakeA003")
		self.assertEqual((moved.sku, moved.designer), ("MUG-ABC62-DB", LEAD))
		self.assertEqual(
			frappe.db.get_value(SKU, moved.sku_ref, ["sku", "origin"]), ("MUG-ABC62-DB", "legacy")
		)
		self.assertEqual(
			frappe.db.get_value(SKU, old_ref, ["status", "void_reason"]), ("void", "SKU changed in Lark")
		)
		note = frappe.db.get_value(EVENT, {"parent": moved.name, "idx": 2}, "note")
		self.assertIn("sku: MUG-ABC62-DA → MUG-ABC62-DB", note)
		self.assertEqual(task_of("recFakeA007").sku, "MUG-ABC70-DA")
		for record_id in ("recFakeA002", "recFakeA003", "recFakeA004", "recFakeA005", "recFakeA007"):
			self.assertTrue(events_in_order(task_of(record_id).name), record_id)
		after = self.counter("ABC")
		self.assertEqual((after.legacy_floor, after.last_seq), (counter.legacy_floor, counter.last_seq))

	def test_a_reimport_fills_an_empty_brief_and_never_overwrites_one(self):
		design_task.set_month_points_status(date(2026, 2, 1), date(2026, 2, 28), "locked")
		edited = task_of("recFakeA006").name
		frappe.db.set_value(TASK, edited, "request_text", "Brief written on ERP", update_modified=False)
		summary = self.apply(SECOND)
		locked = task_of("recFakeA001")
		self.assertEqual((locked.note, locked.points), ("Test note added later A001", 2))
		self.assertTrue(events_in_order(locked.name))
		self.assertEqual(task_of("recFakeA005").request_text, "Test brief added later A005")
		# A brief the task already has stays, whether Lark changed it or the ERP wrote it.
		self.assertEqual(task_of("recFakeA004").request_text, "Test brief A004\nsecond line")
		self.assertEqual(task_of("recFakeA006").request_text, "Brief written on ERP")
		self.assertEqual(summary["rows"]["brief"], 1)
		self.assertEqual(self.apply(SECOND)["rows"]["brief"], 0)

	def test_a_reimport_keeps_sales_the_erp_found_and_still_brings_sales_from_lark(self):
		sold_at = get_datetime("2026-12-01 10:00:00")
		sold = task_of("recFakeA002").name  # no sales label on Lark
		# As the hourly sales job marks it: no annotated event.
		frappe.db.set_value(TASK, sold, {"has_sales": 1, "has_sales_at": sold_at}, update_modified=False)
		unsold = task_of("recFakeA008").name  # Lark labels it as sold
		frappe.db.set_value(TASK, unsold, "has_sales", 0, update_modified=False)
		events = cint(frappe.db.get_value(TASK, sold, "events_count"))
		rows = self.apply()["rows"]
		self.assertEqual((rows["updated"], rows["unchanged"]), (1, 20))
		kept = task_of("recFakeA002")
		self.assertEqual((kept.has_sales, kept.has_sales_at, kept.events_count), (1, sold_at, events))
		self.assertEqual(task_of("recFakeA008").has_sales, 1)

	def test_html_in_a_brief_a_reimport_fills_is_sanitized(self):
		copy = self.dump_copy(SECOND)
		records = copy / "records" / f"{DESIGN_A}.jsonl"
		typed = '["<img src=x onerror=alert(1)>"]'
		brief = json.dumps("Test brief added later A005", ensure_ascii=False)
		text = records.read_text(encoding="utf-8")
		self.assertIn(brief, text)
		records.write_text(text.replace(brief, json.dumps(typed)), encoding="utf-8")
		self.assertEqual(self.apply(copy)["rows"]["brief"], 1)
		self.assertEqual(task_of("recFakeA005").request_text, design_task._clean(typed))

	def test_a_changed_sku_that_hits_a_minted_pair_is_a_conflict(self):
		with writing(SKU_WRITE):
			frappe.get_doc(
				{"doctype": SKU, "sku": "MUG-ABC70", "origin": "minted", "design_store": "ABC", "seq": 70}
			).insert(ignore_permissions=True)
		summary = self.apply(SECOND)
		self.assertEqual(summary["conflict_counts"]["minted_pair"], 1)
		self.assertEqual(task_of("recFakeA007").sku, "MUG-ABC65-DA")
		self.assertFalse(frappe.db.exists(SKU, {"sku": "MUG-ABC70-DA"}))

	def test_a_row_that_moved_store_is_a_conflict_and_leaves_the_task_alone(self):
		task = task_of("recFakeA005")
		other = frappe.get_all(STORE, filters={"name": ["!=", task.design_store]}, pluck="name", limit=1)[0]
		frappe.db.set_value(TASK, task.name, "design_store", other)  # as if the dump now named another store
		summary = self.apply(SECOND)
		moved = {c["legacy_key"] for c in self.report_data()["conflicts"] if c["kind"] == "store_changed"}
		self.assertEqual(moved, {f"{DESIGN_A}:recFakeA005"})
		self.assertEqual(summary["conflict_counts"]["store_changed"], 1)
		kept = task_of("recFakeA005")
		self.assertEqual((kept.design_store, kept.points), (other, 1))

	def test_a_row_imported_without_a_store_gets_its_first_one(self):
		task = task_of("recFakeA005")
		# As if the first dump was read before anyone chose the store on Lark: no store and no SKU yet.
		frappe.db.set_value(TASK, task.name, {"design_store": None, "sku": None, "sku_ref": None})
		summary = self.apply(SECOND)
		self.assertNotIn("store_changed", summary["conflict_counts"])
		filled = task_of("recFakeA005")
		self.assertEqual((filled.design_store, filled.sku, filled.points), (task.design_store, task.sku, 1.5))
		self.assertEqual(filled.sku_ref, task.sku_ref)

	def test_the_registry_row_of_an_unchanged_sku_gets_the_first_store_too(self):
		task = task_of("recFakeA005")
		fields = ["design_store", "seq", "design_code"]
		before = frappe.db.get_value(SKU, task.sku_ref, fields)
		self.assertTrue(all(before))
		# As if the SKU was typed before anyone chose the store: neither the task nor its registry row has one.
		frappe.db.set_value(TASK, task.name, "design_store", None)
		frappe.db.set_value(SKU, task.sku_ref, {"design_store": None, "seq": 0, "design_code": None})
		self.apply(SECOND)
		filled = task_of("recFakeA005")
		self.assertEqual((filled.design_store, filled.sku_ref), (task.design_store, task.sku_ref))
		self.assertEqual(frappe.db.get_value(SKU, task.sku_ref, fields), before)

	def test_a_row_without_a_store_whose_points_are_locked_is_left_alone(self):
		design_task.set_month_points_status(date(2026, 2, 1), date(2026, 2, 28), "locked")
		task = task_of("recFakeA001")
		frappe.db.set_value(TASK, task.name, "design_store", None)
		summary = self.apply(SECOND)
		self.assertNotIn("store_changed", summary["conflict_counts"])
		self.assertIsNone(task_of("recFakeA001").design_store)

	def test_a_sku_the_import_voided_is_active_again_when_lark_puts_it_back(self):
		first = task_of("recFakeA003").sku_ref
		self.apply(SECOND)  # recFakeA003 moved to MUG-ABC62-DB and MUG-ABC62-DA was voided
		second = task_of("recFakeA003").sku_ref
		self.apply(self.dump_copy(dumped_at="2026-07-21T10:00:00+07:00"))  # and Lark moved it back
		self.assertNotIn("sku_taken", [c["kind"] for c in self.report_data()["conflicts"]])
		task = task_of("recFakeA003")
		self.assertEqual((task.sku, task.sku_ref), ("MUG-ABC62-DA", first))
		fields = ["status", "void_reason", "voided_by", "voided_at"]
		self.assertEqual(frappe.db.get_value(SKU, first, fields), ("active", None, None, None))
		self.assertEqual(frappe.db.get_value(SKU, second, "status"), "void")

	def test_a_sku_emptied_and_refilled_on_lark_is_active_again(self):
		before = task_of("recFakeA003")
		copy = self.dump_copy()
		records = copy / "records" / f"{DESIGN_A}.jsonl"
		lines = [json.loads(line) for line in records.read_text(encoding="utf-8").splitlines()]
		for record in lines:
			if record["record_id"] == "recFakeA003":
				record["fields"]["Mã SKU sản phẩm"] = None  # its category was cleared
		records.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in lines), encoding="utf-8")
		self.apply(copy)
		emptied = task_of("recFakeA003")
		self.assertEqual((emptied.sku, emptied.sku_ref), (None, None))
		self.assertEqual(frappe.db.get_value(SKU, before.sku_ref, "status"), "void")
		self.assertNotIn("sku_taken", self.apply(self.dump_copy())["conflict_counts"])  # and picked again
		back = task_of("recFakeA003")
		self.assertEqual((back.sku, back.sku_ref), (before.sku, before.sku_ref))
		self.assertEqual(frappe.db.get_value(SKU, back.sku_ref, "status"), "active")
		log = {"action": "design_sku_restored", "target": f"{SKU}/{back.sku_ref}"}
		self.assertEqual(frappe.db.count("VET Sensitive Action Log", log), 1)

	def test_a_sku_a_person_voided_is_never_given_back(self):
		first = task_of("recFakeA003").sku_ref
		self.apply(SECOND)
		frappe.db.set_value(SKU, first, "void_reason", "Voided by hand")
		self.apply(self.dump_copy(dumped_at="2026-07-21T10:00:00+07:00"))
		back = {c["legacy_key"] for c in self.report_data()["conflicts"] if c["kind"] == "sku_taken"}
		self.assertIn(f"{DESIGN_A}:recFakeA003", back)
		self.assertEqual(task_of("recFakeA003").sku, "MUG-ABC62-DB")

	def test_a_record_gone_from_the_dump_is_reported_and_kept(self):
		copy = self.dump_copy()
		records = copy / "records" / f"{DESIGN_A}.jsonl"
		lines = records.read_text(encoding="utf-8").splitlines()
		records.write_text("\n".join(r for r in lines if '"recFakeA004"' not in r) + "\n", encoding="utf-8")
		summary = self.apply(copy)
		self.assertEqual(summary["missing_from_dump"], 1)
		self.assertEqual(self.report_data()["missing_from_dump"]["keys"], [f"{DESIGN_A}:recFakeA004"])
		self.assertIsNotNone(task_of("recFakeA004"))

	def test_a_refresh_racing_a_month_close_is_a_conflict(self):
		read = lark_board_import._known

		def read_then_close(ctx):
			read(ctx)
			design_task.set_month_points_status(date(2026, 3, 1), date(2026, 3, 31), "locked")

		with patch.object(lark_board_import, "_known", read_then_close):
			summary = self.apply(SECOND)
		raced = {c["legacy_key"] for c in self.report_data()["conflicts"] if c["kind"] == "changed_meanwhile"}
		self.assertIn(f"{DESIGN_A}:recFakeA005", raced)
		self.assertGreaterEqual(summary["conflict_counts"]["changed_meanwhile"], 1)
		self.assertEqual(task_of("recFakeA005").points, 1)


class TestDryRun(IntegrationTestCase):
	"""Another connection sees only committed rows: the class commits a live store `LKQ` (a code of the dump) and
	removes its rows at the end."""

	CODE = "LKQ"
	made: ClassVar[bool] = False

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		if not frappe.db.exists(STORE, cls.CODE):
			frappe.get_doc(
				{
					"doctype": STORE,
					"store_code": cls.CODE,
					"label": cls.CODE,
					"status": "live",
					"no_lark_history": 1,
				}
			).insert(ignore_permissions=True)
			frappe.db.commit()  # nosemgrep
			cls.made = True

	@classmethod
	def tearDownClass(cls):
		frappe.db.rollback()
		if cls.made:
			frappe.db.delete(SKU, {"design_store": cls.CODE})
			frappe.db.delete(COUNTER, {"name": cls.CODE})
			frappe.db.delete(STORE, {"name": cls.CODE})
			frappe.db.commit()  # nosemgrep
		super().tearDownClass()

	def test_a_dry_run_writes_nothing_and_leaves_live_counters_free(self):
		doctypes = (
			STORE,
			COUNTER,
			PRODUCT,
			CATEGORY,
			SKU,
			TASK,
			EVENT,
			MONTH,
			"VET Design Board Designer",
			"User",
		)
		before = {doctype: frappe.db.count(doctype) for doctype in doctypes}
		locks = []

		def lock_live_counter(_ctx):
			locks.append(
				on_another_connection(
					lambda: frappe.db.sql(
						"select last_seq from `tabVET Design Counter` where name = %s for update nowait",
						self.CODE,
					)
				)
			)

		folder = Path(tempfile.mkdtemp())
		self.addCleanup(shutil.rmtree, folder, True)
		with patch.object(lark_board_import, "STEPS", (*lark_board_import.STEPS, lock_live_counter)):
			summary = lark_board_import.run(str(DUMP), config(), str(folder / "report.json"), dev_users=1)
		self.assertEqual(len(locks), 1)
		self.assertNotIn("error", locks[0])
		self.assertEqual({doctype: frappe.db.count(doctype) for doctype in doctypes}, before)
		self.assertEqual(summary["mode"], "dry-run")
		self.assertGreater(summary["rows"]["imported"], 0)
		report = json.loads(report_text(folder / "report.json"))
		self.assertEqual(report["floors"][self.CODE]["final"], 3)
		self.assertFalse(report["floors"][self.CODE]["raised"])
		self.assertIn(f"{DESIGN_A}:recFakeA014", {c["legacy_key"] for c in report["conflicts"]})
		self.assertGreater(report["designers"]["dev_users"], 0)
		text = report_text(folder / "report.json")
		self.assertNotIn("@", text)
		self.assertNotIn("Test Designer", text)

	def test_the_report_names_the_step_that_failed(self):
		def explode(_ctx):
			raise RuntimeError("made up")

		folder = Path(tempfile.mkdtemp())
		self.addCleanup(shutil.rmtree, folder, True)
		with patch.object(lark_board_import, "STEPS", (lark_board_import.STEPS[0], explode)):
			with self.assertRaises(RuntimeError):
				lark_board_import.run(str(DUMP), config(), str(folder / "report.json"), dev_users=1)
		report = json.loads(report_text(folder / "report.json"))
		self.assertEqual(report["failed_step"], "explode: RuntimeError")
