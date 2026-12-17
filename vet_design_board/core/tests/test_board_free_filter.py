"""The free filter of the board: what it lets in (the allow-list of fields, operators and values), what it refuses, and
the conditions its rows stand for, for staff and for a design partner."""

import json
from datetime import date, datetime

import pytest

from vet_design_board.core import board_free_filter as free


def rows(*items, match="all"):
	return {
		"match": match,
		"rows": [dict(zip(("field", "op", "value"), item, strict=False)) for item in items],
	}


def build(raw, partner=False, person_of=lambda key: f"{key}@example.com"):
	match, parsed = free.parse(raw)
	return free.conditions(match, parsed, partner=partner, person_of=person_of)


def test_the_rows_of_each_kind_become_the_filters_of_the_list():
	assert build(rows(("theme", "contains", " 50%_ "))) == [["theme", "like", "%50\\%\\_%"]]
	assert build(rows(("theme", "not_contains", "tết"))) == [["theme", "not like", "%tết%"]]
	assert build(rows(("sku", "starts_with", "MUG-"))) == [["sku", "like", "MUG-%"]]
	assert build(rows(("theme", "is_empty"))) == [["theme", "is", "not set"]]
	assert build(rows(("designer", "is_not_empty"))) == [["designer", "is", "set"]]
	assert build(rows(("category", "is", "C1"), ("status", "is_not", "todo"))) == [
		["category", "=", "C1"],
		["status", "!=", "todo"],
	]
	assert build(rows(("quantity", "gt", "5"), ("rounds_count", "eq", "0"), ("quantity", "lt", "9"))) == [
		["quantity", ">", 5],
		["rounds_count", "=", 0],
		["quantity", "<", 9],
	]
	assert build(rows(("has_sales", "yes"), ("is_legacy", "no"))) == [
		["has_sales", "=", 1],
		["is_legacy", "=", 0],
	]
	assert build(rows(("priority", "is", "2"))) == [["priority", "=", 2]]


def test_a_day_is_a_day_in_the_servers_time_from_its_first_moment_to_the_next_days_first():
	day, next_day = datetime(2026, 12, 9), datetime(2026, 12, 10)
	assert build(rows(("deadline", "before", "2026-12-09"))) == [
		["deadline", "is", "set"],
		["deadline", "<", day],
	]
	assert build(rows(("deadline", "after", "2026-12-09"))) == [["deadline", ">=", next_day]]
	assert build(rows(("requested_at", "on", "2026-12-09"))) == [
		["requested_at", ">=", day],
		["requested_at", "<", next_day],
	]
	assert build(rows(("deadline", "is_empty"))) == [["deadline", "is", "not set"]]


def test_the_status_rows_follow_the_column_a_task_stands_in():
	pending = [["status", "=", "done"], "and", ["fix_requested", "=", 1]]
	assert build(rows(("status", "is", "returned"))) == [[["status", "=", "returned"], "or", pending]]
	assert build(rows(("status", "is", "done"))) == [["status", "=", "done"], ["fix_requested", "=", 0]]
	assert build(rows(("status", "is_not", "returned"))) == [
		["status", "!=", "returned"],
		["fix_requested", "=", 0],
	]
	assert build(rows(("status", "is_not", "done"))) == [
		[["status", "!=", "done"], "or", ["fix_requested", "=", 1]]
	]
	# Two filters of one row are one member of an "any" group, joined by "and".
	assert build(rows(("theme", "contains", "a"), ("status", "is", "done"), match="any")) == [
		[["theme", "like", "%a%"], "or", [["status", "=", "done"], "and", ["fix_requested", "=", 0]]]
	]


def test_the_rows_joined_by_any_are_one_group_and_a_day_in_it_is_a_group_of_its_own():
	one, two = ["theme", "like", "%a%"], ["status", "=", "todo"]
	assert build(rows(("theme", "contains", "a"), ("status", "is", "todo"), match="any")) == [
		[one, "or", two]
	]
	assert build(rows(("theme", "contains", "a"), match="any")) == [one]
	assert build(rows(("theme", "contains", "a"), ("requested_at", "on", "2026-12-09"), match="any")) == [
		[
			one,
			"or",
			[
				["requested_at", ">=", datetime(2026, 12, 9)],
				"and",
				["requested_at", "<", datetime(2026, 12, 10)],
			],
		]
	]
	assert build(rows(match="any")) == []


def test_the_group_of_a_list_stands_in_a_plain_list_joined_by_and():
	assert free.joined([], "and") == []
	assert free.joined([1], "and") == [1]
	assert free.joined([1, 2, 3], "or") == [1, "or", 2, "or", 3]


def test_a_partner_reads_no_requester_and_names_a_designer_by_the_key_they_read():
	assert build(rows(("requested_by", "is", "boss@example.com")), partner=True) == [
		["requested_by", "=", "-"]
	]
	assert build(rows(("requested_by", "is_not", "boss@example.com")), partner=True) == [
		["requested_by", "=", "-"]
	]
	assert build(rows(("requested_by", "is", "boss@example.com"))) == [
		["requested_by", "=", "boss@example.com"]
	]
	assert build(rows(("designer", "is", "key1")), partner=True) == [["designer", "=", "key1@example.com"]]
	assert build(rows(("designer", "is", "key1")), partner=True, person_of=lambda key: None) == [
		["designer", "=", "-"]
	]
	assert build(rows(("designer", "is_not", "key1")), partner=True, person_of=lambda key: None) == [
		["designer", "=", "-"]
	]
	assert build(rows(("designer", "is_empty")), partner=True, person_of=lambda key: pytest.fail(key)) == [
		["designer", "is", "not set"]
	]


def test_a_partner_row_that_is_not_allowed_is_refused_as_it_is_for_staff():
	with pytest.raises(ValueError):
		build(rows(("requested_by", "contains", "x")), partner=True)


@pytest.mark.parametrize(
	"raw",
	[
		None,
		"",
		"{",
		"[]",
		[],
		{},
		{"match": "all"},
		{"match": "all", "rows": "x"},
		{"match": "some", "rows": []},
		{"match": ["all"], "rows": []},
		{"match": "all", "rows": [], "extra": 1},
		{"match": "all", "rows": ["theme"]},
		{"match": "all", "rows": [{"field": "theme", "op": "contains", "value": "a", "x": 1}]},
		# A field the client names that is not in the allow-list, hidden fields and a permission-level one among them.
		rows(("name", "is", "x")),
		rows(("legacy_data", "contains", "x")),
		rows(("events_count", "gt", "1")),
		rows(("paused_from", "is", "x")),
		rows(("cover_source", "contains", "x")),
		rows(("sku; drop table", "is", "x")),
		rows(("rounds.round_no", "eq", "1")),
		rows((["theme"], "contains", "x")),
		rows((None, "contains", "x")),
		# An operator the field's kind does not have.
		rows(("theme", "is", "x")),
		rows(("sku", "is_empty")),
		rows(("status", "contains", "x")),
		rows(("status", "is_empty")),
		rows(("quantity", "contains", "1")),
		rows(("deadline", "contains", "x")),
		rows(("requested_at", "is_empty")),
		rows(("has_sales", "is", "1")),
		rows(("theme", "like", "x")),
		rows(("theme", "= 1 or 1", "x")),
		rows(("theme", ["contains"], "x")),
		# A value of another shape.
		rows(("theme", "contains", "")),
		rows(("theme", "contains", "   ")),
		rows(("theme", "contains", None)),
		rows(("theme", "contains", 5)),
		rows(("theme", "contains", "x" * 101)),
		rows(("status", "is", "finished")),
		rows(("status", "is", "")),
		rows(("work_type", "is", "paint")),
		rows(("priority", "is", "3")),
		rows(("priority", "is", 1)),
		rows(("design_store", "is", "x" * 141)),
		rows(("quantity", "eq", "-1")),
		rows(("quantity", "eq", "1.5")),
		rows(("quantity", "eq", "1e3")),
		rows(("quantity", "eq", "1234567890")),
		rows(("quantity", "eq", "")),
		rows(("quantity", "eq", 3)),
		rows(("deadline", "before", "2026-13-01")),
		rows(("deadline", "before", "9999-12-31")),
		rows(("deadline", "before", "20261209")),
		rows(("deadline", "before", "2026-12-09 10:00")),
		rows(("deadline", "before", None)),
		rows(("deadline", "before", 20261209)),
		rows(*[("theme", "contains", "x")] * (free.MAX_ROWS + 1)),
	],
)
def test_anything_outside_the_allow_list_is_refused(raw):
	with pytest.raises(ValueError, match=free.BAD):
		free.parse(raw)


def test_the_most_rows_that_may_come_are_allowed_and_a_json_text_is_read_as_its_object():
	raw = rows(*[("theme", "contains", "x")] * free.MAX_ROWS, match="any")
	assert len(free.parse(raw)[1]) == free.MAX_ROWS
	assert free.parse(json.dumps(raw)) == free.parse(raw)
	assert free.parse(rows(("deadline", "on", "2026-12-09"))) == (
		"all",
		[("deadline", "on", date(2026, 12, 9))],
	)


def test_a_value_an_operator_does_not_take_is_dropped():
	assert free.parse(rows(("theme", "is_empty", "ignored"), ("has_sales", "yes", {"a": 1})))[1] == [
		("theme", "is_empty", None),
		("has_sales", "yes", None),
	]


def test_every_field_has_operators_and_every_emptiable_field_is_one_of_them():
	assert set(free.KINDS.values()) == set(free.OPS)
	assert free.EMPTIABLE <= set(free.KINDS)
	assert not {"legacy_data", "events_count", "paused_from", "request_key", "cover_thumb"} & set(free.KINDS)


def test_a_deeply_nested_text_is_refused_as_any_bad_filter():
	with pytest.raises(ValueError, match=free.BAD):
		free.parse("[" * 5000 + "]" * 5000)
