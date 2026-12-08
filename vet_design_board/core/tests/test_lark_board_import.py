"""Reading a Lark design Base dump into board rows, on the made-up dumps under fixtures/lark_board (`second/` is a
later dump of the same Base)."""

import json
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

import pytest

from vet_design_board.core import design_points as dp
from vet_design_board.core import design_sku as core_sku
from vet_design_board.core import lark_board_import as lbi

DUMP = Path(__file__).resolve().parent / "fixtures" / "lark_board"
CONFIG = json.loads((DUMP / "config.json").read_text(encoding="utf-8"))
TZ = "Asia/Bangkok"
DESIGN_A, DESIGN_B, VIDEO, ORDER = (
	"tblFakeDesignA01",
	"tblFakeDesignB01",
	"tblFakeVideo0001",
	"tblFakeOrder0001",
)


def by_role(dump: dict, role: str) -> list[tuple[str, dict]]:
	return [
		(table_id, record)
		for table_id, given in CONFIG["tables"].items()
		if given == role
		for record in lbi.records(dump, table_id)
	]


def maps(dump: dict, designers: dict | None = None, lark_users: dict | None = None) -> lbi.Maps:
	codes = lbi.designer_codes(record for _t, record in by_role(dump, "designers"))
	names = lbi.store_names(record for _t, record in by_role(dump, "stores"))
	return lbi.Maps(TZ, CONFIG["base_url"], designers or {}, lark_users or {}, codes, TZ, names)


def task_rows(dump: dict, m: lbi.Maps) -> tuple[list[dict], list[lbi.Skip]]:
	rows, skips = [], []
	for kind in lbi.TASK_ROLES:
		for table_id, record in by_role(dump, kind):
			parsed = lbi.legacy_task(kind, table_id, record, m)
			(skips if isinstance(parsed, lbi.Skip) else rows).append(parsed)
	return rows, skips


@pytest.fixture(scope="module")
def dump() -> dict:
	return lbi.load_dump(DUMP)


@pytest.fixture(scope="module")
def rows(dump) -> list[dict]:
	return task_rows(dump, maps(dump, CONFIG["designers"], CONFIG["lark_users"]))[0]


def row(rows: list[dict], record_id: str) -> dict:
	return next(r for r in rows if r["legacy_key"].endswith(f":{record_id}"))


def test_the_dump_lists_tables_columns_and_when_it_was_taken(dump):
	assert len(dump["tables"]) == 13
	assert all(not t["id"].startswith("_") for t in dump["tables"])
	assert "Khoá STT" in dump["columns"][DESIGN_A]
	assert dump["dumped_at"] == "2026-07-15T10:00:00+07:00"
	assert lbi.load_dump(DUMP / "second")["dumped_at"] == "2026-07-20T10:00:00+07:00"


def test_a_table_given_the_wrong_role_misses_columns(dump):
	assert lbi.missing_columns("design", dump["columns"][DESIGN_A]) == []
	assert lbi.missing_columns("video", dump["columns"][DESIGN_A]) == ["Sản phẩm"]
	assert lbi.missing_columns("skip", []) == []


def test_meta_keys_are_not_data(tmp_path):
	(tmp_path / "records").mkdir()
	(tmp_path / "tables-0.json").write_text(
		json.dumps(
			{"_meta": {"tables": [{"id": "tblNo"}]}, "data": {"tables": [{"id": "tblYes", "name": "Y"}]}}
		),
		encoding="utf-8",
	)
	(tmp_path / "_meta.json").write_text(json.dumps({"_meta": {"dumped_at": "x"}}), encoding="utf-8")
	loaded = lbi.load_dump(tmp_path)
	assert [t["id"] for t in loaded["tables"]] == ["tblYes"]
	assert loaded["dumped_at"] is None
	assert list(lbi.records(loaded, "tblYes")) == []


def test_a_table_id_that_is_not_a_lark_id_is_refused(tmp_path):
	(tmp_path / "tables-0.json").write_text(
		json.dumps({"data": {"tables": [{"id": "../tblOut", "name": "X"}]}}), encoding="utf-8"
	)
	with pytest.raises(ValueError, match="not a Lark table id"):
		lbi.load_dump(tmp_path)


@pytest.mark.parametrize(
	("value", "text"),
	[
		(None, ""),
		(True, ""),
		(12.0, "12"),
		(1.5, "1.5"),
		("  ABC ", "ABC"),
		([{"text": "MUG-"}, {"text": "ABC61"}], "MUG-ABC61"),
		(["a", "", "b"], "a, b"),
		({"link": "https://example.test/x"}, "https://example.test/x"),
		({"id": "ou_fake", "name": "Test Person"}, ""),
	],
)
def test_the_text_of_a_cell(value, text):
	assert lbi.text_of(value) == text


def test_numbers_people_and_times_of_cells():
	assert lbi.number_of("1.5") == Decimal("1.5")
	assert lbi.number_of([{"text": "2"}]) == Decimal(2)
	assert lbi.number_of("n/a") is None
	assert lbi.number_of("NaN") is None
	assert lbi.user_keys_of([{"id": "ou_a"}, {"id": "ou_b"}]) == ["ou_a", "ou_b"]
	assert lbi.user_keys_of({"users": [{"id": "ou_a"}]}) == ["ou_a"]
	assert lbi.user_keys_of("ou_a") == []
	assert lbi.moment_of(1773291600000, TZ) == datetime(2026, 3, 12, 12, 0)
	assert lbi.day_of(None, TZ) is None


def test_the_emails_of_people_come_from_who_made_a_record_and_its_person_cells():
	record = {
		"created_by": {"id": "ou_a", "name": "A", "email": " A@Example.Test"},
		"fields": {
			"Designer": [{"id": "ou_b", "name": "B", "email": "b@example.test"}],
			"Formula": {"type": 11, "users": [{"id": "ou_c", "email": "c@example.test"}]},
			"Chat": [{"id": "oc_chat", "name": "Group"}],
			"Link": {"text": "x", "link": "https://example.test"},
			"No email": [{"id": "ou_d", "name": "D", "email": ""}],
		},
	}
	assert lbi.person_emails([record, {"fields": {}}]) == {
		"ou_a": "a@example.test",
		"ou_b": "b@example.test",
		"ou_c": "c@example.test",
	}


def test_a_locked_number_wins_over_the_moving_one():
	assert lbi.seq_of({"Khoá STT": 5, "STT": 7}) == 5
	assert lbi.seq_of({"STT": "7"}) == 7
	assert lbi.seq_of({"STT": 7.5}) == 0
	assert lbi.seq_of({"Khoá STT": 0}) == 0
	assert lbi.seq_of({}) == 0


def test_store_codes_are_kept_verbatim_and_a_failing_one_needs_a_live_code(dump):
	m = maps(dump)
	codes = [lbi.store_of(r, m)["code"] for _t, r in by_role(dump, "stores")]
	assert codes == ["ABC", "AB-C", "AB1", "XYZ", "LKQ", "PTN", "ABC"]
	assert core_sku.code_problem("AB-C", store=True) is None
	assert core_sku.code_problem("AB1", store=True)
	assert core_sku.code_problem(CONFIG["live_codes"]["AB1"], store=True) is None


def test_a_store_row_keeps_its_chats_and_no_name_of_a_person(dump):
	store = lbi.store_of(
		next(r for _t, r in by_role(dump, "stores")), maps(dump, {"DA": "lark-da@example.test"})
	)
	assert store["new_task_chat_id"] == "oc_fake_abc_new"
	assert store["return_chat_id"] == "oc_fake_abc_return"
	assert store["default_designer"] == "lark-da@example.test"
	assert lbi.store_of({"fields": {}}, maps(dump)) == lbi.Skip("no_code")


def test_categories_keep_their_supplier_refs(dump):
	categories = [lbi.category_of(r) for _t, r in by_role(dump, "categories")]
	assert categories[0]["supplier_refs"] == [{"supplier": "Hapix", "ref": "HPX-TEST-1"}]
	assert categories[0]["points"] == Decimal(2)
	assert categories[-1] == lbi.Skip("no_name")


def test_a_category_takes_the_new_product_code_then_the_old_then_the_column_before_the_rename(dump):
	categories = [lbi.category_of(r) for _t, r in by_role(dump, "categories")]
	assert [(c["product_code"], c["product_confirmed"]) for c in categories[:3]] == [
		("MUG", 0),
		("TSHIRT", 1),
		("VIDEO", 0),
	]
	for fields, code in (
		({"Mã sản phẩm mới": "  NEW-1 ", "Mã sản phẩm cũ": "OLD", "Mã sản phẩm": "OLDER"}, "NEW-1"),
		({"Mã sản phẩm mới": " ", "Mã sản phẩm cũ": "OLD", "Mã sản phẩm": "OLDER"}, "OLD"),
		({"Mã sản phẩm mới": [{"text": " NEW-2 ", "type": "text"}]}, "NEW-2"),
		({"Mã sản phẩm": " OLDER "}, "OLDER"),
		({}, ""),
	):
		assert lbi.category_of({"fields": {"Tên": "x", "Điểm": 1, **fields}})["product_code"] == code


def test_statuses_and_customer_confirmation_map(rows):
	assert row(rows, "recFakeA001")["status"] == "done"
	assert row(rows, "recFakeA002")["status"] == "in_progress"
	assert row(rows, "recFakeA003")["status"] == "todo"
	sales = row(rows, "recFakeA008")
	assert (sales["status"], sales["has_sales"]) == ("done", 1)
	assert row(rows, "recFakeO001")["customer_confirmation"] == "confirmed"
	assert row(rows, "recFakeO002")["customer_confirmation"] == "not_needed"
	assert row(rows, "recFakeO003")["customer_confirmation"] == ""


def test_a_store_row_becomes_a_legacy_task(rows):
	task = row(rows, "recFakeA004")
	assert task["legacy_key"] == f"{DESIGN_A}:recFakeA004"
	assert task["legacy_url"] == f"{CONFIG['base_url']}?table={DESIGN_A}&record=recFakeA004"
	assert (task["store_code"], task["seq"], task["sku"]) == ("ABC", 64, "MUG-ABC64-DA")
	assert (task["is_legacy"], task["points_status"], task["points"]) == (1, "open", Decimal(2))
	assert task["done_day"] == date(2026, 3, 12)
	assert task["done_at"] == datetime(2026, 3, 12, 15, 0)
	assert (task["amazon_listing"], task["creative_ratio"]) == ("allowed", "original")
	assert task["designer"] == "lark-da@example.test"
	assert task["requested_by"] == "lark-seller@example.test"
	assert json.loads(task["legacy_data"]) == {"level": "Dễ"}
	assert (task["request_text"], task["reference_links"], task["note"]) == (
		"Test brief A004\nsecond line",
		"https://example.test/ref-a004",
		"Test note A004",
	)
	assert row(rows, "recFakeA003")["seq"] == 62  # unlocked: the moving number
	assert row(rows, "recFakeA003")["done_day"] is None
	assert (row(rows, "recFakeA003")["request_text"], row(rows, "recFakeA003")["note"]) == (None, None)
	video = row(rows, "recFakeV001")
	assert (video["work_type"], video["product"], video["video_review"]) == ("video", "MUG", "not_run")
	# A video table names its brief and note columns its own way.
	assert (video["request_text"], video["note"]) == ("Test video brief", "Test video note")


def test_free_text_keeps_its_spaces_and_a_link_its_target():
	cell = [
		{"text": " Mẫu ", "type": "text"},
		{"text": "ref", "type": "url", "link": "https://example.test/ref"},
	]
	assert lbi.prose_of(cell) == "Mẫu ref"
	assert lbi.prose_of(cell, links=True) == "Mẫu https://example.test/ref"
	assert lbi.prose_of(" https://example.test/a ", links=True) == "https://example.test/a"


def test_the_brief_of_a_row_is_cut_to_what_its_field_holds(dump):
	record = next(r for _t, r in by_role(dump, "design") if r["record_id"] == "recFakeA004")
	long = {**record, "fields": {**record["fields"], "Ghi chú dữ liệu": "x" * (lbi.TEXT_LENGTH + 5)}}
	assert len(lbi.legacy_task("design", DESIGN_A, long, maps(dump))["note"]) == lbi.TEXT_LENGTH


def test_a_lark_date_is_a_day_of_the_base_and_a_time_is_site_time(dump):
	m = lbi.Maps("Asia/Kolkata", "", {}, {}, maps(dump).codes, "Asia/Bangkok", maps(dump).store_names)
	record = next(r for _t, r in by_role(dump, "design") if r["record_id"] == "recFakeA004")
	task = lbi.legacy_task("design", DESIGN_A, record, m)
	assert task["done_day"] == date(2026, 3, 12)  # midnight in the Base, the evening before in Kolkata
	assert task["done_at"] == datetime(2026, 3, 12, 13, 30)


def test_empty_and_unknown_rows_are_skipped(dump):
	skips = task_rows(dump, maps(dump))[1]
	assert sorted(s.reason for s in skips) == ["empty", "unknown_status"]


def test_a_skipped_row_still_gives_its_number(dump):
	record = next(r for _t, r in by_role(dump, "design") if r["record_id"] == "recFakeA016")
	assert isinstance(lbi.legacy_task("design", DESIGN_A, record, maps(dump)), lbi.Skip)
	assert lbi.record_number("design", DESIGN_A, record, maps(dump)) == {
		"work_type": "design",
		"legacy_key": f"{DESIGN_A}:recFakeA016",
		"store_code": "ABC",
		"seq": 99,
		"sku": "MUG-ABC99-DA",
	}


def test_a_store_name_given_two_codes_is_ambiguous():
	stores = [
		{"fields": {"ID Store": "ABC", "Store": "Shared"}},
		{"fields": {"ID Store": "ABD", "Store": "Shared"}},
		{"fields": {"ID Store": "XYZ", "Store": "Alone"}},
		{"fields": {"ID Store": "XYZ", "Store": "Alone"}},
	]
	assert lbi.ambiguous_store_names(stores) == {"Shared": ["ABC", "ABD"]}


def test_an_order_row_keeps_only_its_fixed_fields(rows):
	order = row(rows, "recFakeO001")
	assert set(order) <= lbi.ORDER_FIELDS | lbi.META
	assert (order["work_type"], order["store_code"], order["seq"]) == ("order", "", 0)
	assert (order["legacy_order_code"], order["legacy_sku_fulfillment"]) == ("#FAKE1001", "FF-TEST-1001")
	assert "never imported" not in json.dumps(order, default=str)
	assert row(rows, "recFakeO002")["points"] == Decimal("1.5")


def test_skus_group_by_key_whatever_their_case_and_spaces(rows):
	groups, duplicates = lbi.sku_groups(r for r in rows if r["work_type"] in lbi.STORE_ROLES)
	assert lbi.sku_key(" mug-abc61-da ") == "MUG-ABC61-DA"
	assert duplicates == [
		{"sku": "MUG-ABC61-DA", "records": [f"{DESIGN_A}:recFakeA001", f"{DESIGN_A}:recFakeA009"]}
	]
	assert len(groups["MUG-ABC61-DA"]) == 2


def test_floors_span_store_video_and_sleeping_tables(rows):
	assert lbi.floors(rows) == {"ABC": 74, "AB-C": 12, "AB1": 5, "XYZ": 105, "LKQ": 3, "PTN": 4}
	sleeping = [r for r in rows if r["legacy_key"].startswith(DESIGN_B)]
	assert lbi.floors(sleeping) == {"ABC": 73}


def test_a_task_row_takes_its_store_code_from_the_store_table(dump, rows):
	m = maps(dump)
	assert m.store_names["Test Store ABC renamed"] == "ABC"
	assert lbi.task_store_code({"ID Store": ["optFakeABC"], "Store": "Test Store ABC"}, m) == "ABC"
	assert lbi.task_store_code({"ID Store": [{"text": "AB-C"}], "Store": "Test Store ABC"}, m) == "AB-C"
	assert lbi.task_store_code({"ID Store": ["optFakeQRS"], "Store": "Test Store QRS"}, m) == ""
	assert lbi.task_store_code({"ID Store": "QRS"}, m) == ""
	assert (row(rows, "recFakeA001")["store_code"], row(rows, "recFakeA010")["store_code"]) == ("ABC", "AB-C")
	gone = row(rows, "recFakeB002")
	assert (gone["store_code"], gone["seq"], gone["sku"]) == ("", 0, "MUG-QRS9-DB")


def test_a_task_row_takes_its_designer_code_from_the_designers_table(dump, rows):
	m = maps(dump)
	assert lbi.task_designer_code({"ID Desnginer": ["optFakeDA"], "Designer": "Test Designer A"}, m) == "DA"
	assert lbi.task_designer_code({"ID Desnginer": "DB", "Designer": "Test Designer A"}, m) == "DB"
	assert lbi.task_designer_code({"ID Desnginer": "XX"}, m) == "XX"
	assert lbi.task_designer_code({"Designer": "Nobody"}, m) == ""
	assert (
		row(rows, "recFakeA001")["legacy_designer_code"],
		row(rows, "recFakeA010")["legacy_designer_code"],
	) == (
		"DA",
		"DB",
	)


def test_floors_from_design_names():
	names = ["MUG-ABC70#", "T-SHIRT-ABC71-DA", "MUG-ABCD99", "MUG-AB-C12-DB", "VIDEO-MUG-ABC"]
	assert lbi.floors_from_names(names, ["ABC", "AB-C", ""]) == {"ABC": 71, "AB-C": 12}


def test_conflicts_name_each_row_the_import_may_not_write(rows):
	stores = {
		"XYZ": {"status": "live", "floor_at_live": 101},
		"ABC": {"status": "legacy", "floor_at_live": 0},
	}
	months = {
		"2026-06": {"status": "closed", "source": "erp"},
		"2026-03": {"status": "closed", "source": "lark"},
	}
	found = lbi.conflicts(rows, {("ABC", 61), ("PTN", 9)}, stores, months, "2026-04")
	kinds = {(c["kind"], c["legacy_key"].split(":")[1]) for c in found}
	assert kinds == {
		("minted_pair", "recFakeA001"),
		("above_live_floor", "recFakeA013"),
		("closed_month", "recFakeA006"),
		("order_after_fence", "recFakeO002"),
	}
	after = next(c for c in found if c["kind"] == "order_after_fence")
	assert (after["month"], after["points"], after["store_code"]) == ("2026-07", "1.5", "")
	assert lbi.conflicts(rows, set(), {}, {}, None) == []


def test_a_closed_month_after_the_fence_is_the_erps(rows):
	months = {"2026-06": {"status": "closed", "source": "lark"}}
	assert [c["kind"] for c in lbi.conflicts(rows, set(), {}, months, "2026-04")] == [
		"closed_month",
		"order_after_fence",
	]
	assert [c["kind"] for c in lbi.conflicts(rows, set(), {}, months, "2026-06")] == ["order_after_fence"]


def test_the_month_tables_by_legacy_code(dump):
	codes = maps(dump).codes
	months, left_out = lbi.lark_months(
		(r for _t, r in by_role(dump, "month_team")), (r for _t, r in by_role(dump, "month_leader")), codes
	)
	assert left_out == 1
	march = months["2026-03"]
	assert sorted(r["code"] for r in march["rows"]) == ["DA", "DB"]
	assert march["leader_code"] == "DB"
	da = next(r for r in march["rows"] if r["code"] == "DA")
	assert da["points"] == Decimal(15)  # done rows of March, the order-return row included
	assert (da["tier"], da["required_points"], da["override_required"]) == (dp.NONE, Decimal(100), 0)


def test_a_tier_label_or_its_numbers_give_the_tier():
	assert lbi.tier_of("Bậc 2 - x", Decimal(0), Decimal(100)) == dp.TIER2
	assert lbi.tier_of("optFake", Decimal(500), Decimal(0)) == dp.NONE
	assert lbi.tier_of("optFake", Decimal(500), Decimal(100)) == dp.bonus(dp.Params(), 500, 100).tier


def test_the_dump_reconciles_with_its_daily_and_month_tables(dump, rows):
	codes = maps(dump).codes
	daily = lbi.lark_daily((r for _t, r in by_role(dump, "daily")), codes, TZ)
	ours = lbi.points_by_code(rows)
	assert ours[("DA", date(2026, 3, 11))] == Decimal("1.00")
	result = lbi.reconcile(daily, {k: v for k, v in ours.items() if k[0] in ("DA", "DB")})
	assert (result["different"], result["only_lark"], result["only_ours"]) == ([], [], [])
	assert result["equal"] == len(daily)
	months, _left = lbi.lark_months((r for _t, r in by_role(dump, "month_team")), (), codes)
	lark = {(r["code"], ym): r["points"] for ym, m in months.items() for r in m["rows"]}
	assert lbi.reconcile(lark, {k: v for k, v in lbi.by_month(ours).items() if k[0] != "OUTS"})[
		"equal"
	] == len(lark)


def test_reconcile_reports_differences_to_the_cent():
	result = lbi.reconcile(
		{
			("DA", "2026-03"): Decimal("2.004"),
			("DA", "2026-04"): Decimal(1),
			("DB", "2026-03"): Decimal(3),
			("DB", "2026-04"): Decimal(0),
		},
		{
			("DA", "2026-03"): Decimal("2.001"),
			("DA", "2026-04"): Decimal("1.5"),
			("DC", "2026-03"): Decimal(1),
		},
	)
	assert result == {
		"equal": 2,
		"different": [{"key": "DA 2026-04", "lark": "1.00", "ours": "1.50"}],
		"abs_diff": "0.50",
		"only_lark": ["DB 2026-03"],
		"only_ours": ["DC 2026-03"],
	}


def test_no_output_carries_a_name_or_an_email(dump):
	m = maps(dump)
	rows, _skips = task_rows(dump, m)
	stores = [lbi.store_of(r, m) for _t, r in by_role(dump, "stores")]
	months = lbi.lark_months((r for _t, r in by_role(dump, "month_team")), (), m.codes)
	daily = lbi.lark_daily((r for _t, r in by_role(dump, "daily")), m.codes, TZ)
	text = json.dumps([rows, stores, months, list(daily)], default=str, ensure_ascii=False)
	assert "@" not in text
	assert "Test Designer" not in text
	assert "Test Seller" not in text


def test_the_second_dump_moves_numbers_and_skus():
	second = lbi.load_dump(DUMP / "second")
	rows = task_rows(second, maps(second))[0]
	assert (row(rows, "recFakeA003")["sku"], row(rows, "recFakeA003")["legacy_designer_code"]) == (
		"MUG-ABC62-DB",
		"DB",
	)
	assert row(rows, "recFakeA007")["seq"] == 70
	assert lbi.floors(rows)["ABC"] == 74
