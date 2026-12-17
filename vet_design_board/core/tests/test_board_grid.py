"""How the grid view sorts, groups and adds up its rows."""

from datetime import date, datetime

from vet_design_board.core import board_grid as grid


def task(name, **fields) -> dict:
	return {"name": name, "status": "todo", "work_type": "design", **fields}


def names(rows) -> list[str]:
	return [row["name"] for row in rows]


def test_a_sort_is_a_column_of_the_grid_and_a_direction():
	assert grid.parse_sort("points desc") == ("points", True)
	assert grid.parse_sort("sku asc") == ("sku", False)
	assert grid.parse_sort("  sku ") == ("sku", False)
	for bad in (None, "", "nowhere desc", "sku sideways", "name; drop table", "sku desc extra"):
		assert grid.parse_sort(bad) is None


def test_the_columns_to_sort_by_are_the_columns_of_the_grid():
	# The ids of `GRID_COLUMN_IDS` in board-grid.tsx.
	assert set(grid.SORTS) == {
		"sku",
		"theme",
		"status",
		"designer",
		"deadline",
		"priority",
		"design_store",
		"work_type",
		"category",
		"product",
		"quantity",
		"requested_by",
		"requested_at",
		"done_day",
		"status_since",
		"rounds_count",
		"sales",
		"points",
	}


def test_the_queue_is_a_sort_of_its_own_and_no_column_of_the_grid():
	assert grid.parse_sort("queue") == ("queue", False)
	assert "queue" not in grid.SORTS


def test_the_queue_puts_the_tasks_waiting_for_review_last_and_each_part_by_deadline_with_none_last():
	rows = [
		task("a", status="submitted", deadline=datetime(2026, 12, 1)),
		task("b", deadline=None),
		task("c", status="in_progress", deadline=datetime(2026, 12, 5)),
		task("d", deadline=datetime(2026, 12, 3)),
		task("e", status="submitted", deadline=None),
		task("f", status="returned", deadline=datetime(2026, 12, 3)),
	]
	assert names(grid.ordered(rows, ("queue", False))) == ["d", "f", "c", "b", "a", "e"]


def test_a_name_sorts_as_vietnamese_is_read():
	found = sorted(
		["Zebra", "\u0110\u00e8n l\u1ed3ng", "Dog", "an", "\u00e1n", "\u0103n", "\u00e2n", "a10", "a9"],
		key=grid.collate,
	)
	assert found == [
		"a9",
		"a10",
		"an",
		"\u00e1n",
		"\u0103n",
		"\u00e2n",
		"Dog",
		"\u0110\u00e8n l\u1ed3ng",
		"Zebra",
	]
	assert grid.collate("MUG-A1") == grid.collate("mug-a1")


def test_rows_sort_up_and_down_with_the_empty_ones_last_both_ways():
	rows = [task("a", theme="Zebra"), task("b", theme=None), task("c", theme="Dog"), task("d", theme="")]
	assert names(grid.ordered(rows, ("theme", False))) == ["c", "a", "b", "d"]
	assert names(grid.ordered(rows, ("theme", True))) == ["a", "c", "b", "d"]
	assert names(grid.ordered(rows, None)) == ["a", "b", "c", "d"]


def test_rows_with_the_same_value_keep_the_order_they_came_in():
	rows = [task("a", priority=1), task("b", priority=2), task("c", priority=1), task("d", priority=2)]
	assert names(grid.ordered(rows, ("priority", False))) == ["a", "c", "b", "d"]
	assert names(grid.ordered(rows, ("priority", True))) == ["b", "d", "a", "c"]


def test_a_status_sorts_by_its_place_on_the_board_and_a_work_type_by_its_words():
	rows = [
		task("a", status="done"),
		task("b", status="todo"),
		task("c", status="paused"),
		task("d", status="submitted"),
	]
	assert names(grid.ordered(rows, ("status", False))) == ["b", "d", "a", "c"]
	kinds = [task("a", work_type="video"), task("b", work_type="order"), task("c", work_type="design")]
	assert names(grid.ordered(kinds, ("work_type", False))) == ["c", "b", "a"]
	# A row with no work type (a read that left it out) sorts without an error.
	assert names(
		grid.ordered([task("b", work_type="video"), task("a", work_type=None)], ("work_type", False))
	) == ["a", "b"]


def test_a_person_sorts_by_the_name_beside_the_id_and_a_store_by_its_label():
	rows = [
		task("a", designer="z@x.test", designer_name="Anna"),
		task("b", designer="m@x.test", designer_name=None),
		task("c", designer=None),
		task("d", design_store="S2", store_label="Alpha"),
	]
	# A person with no name sorts by the id; nobody comes last.
	assert names(grid.ordered(rows, ("designer", False))) == ["a", "b", "c", "d"]
	assert names(grid.ordered(rows, ("design_store", False))) == ["d", "a", "b", "c"]


def test_dates_numbers_and_the_points_of_done_tasks_sort_by_their_value():
	rows = [
		task("a", deadline=datetime(2026, 12, 3), rounds_count=1, done_day=date(2026, 12, 2), points=3),
		task("b", deadline=None, rounds_count=5, status="done", points=1.5),
		task("c", deadline=datetime(2026, 12, 1), rounds_count=0, status="done", points=4),
	]
	assert names(grid.ordered(rows, ("deadline", False))) == ["c", "a", "b"]
	assert names(grid.ordered(rows, ("deadline", True))) == ["a", "c", "b"]
	assert names(grid.ordered(rows, ("rounds_count", True))) == ["b", "a", "c"]
	# The points of a task that is not done are nobody's: "a" has none to sort by.
	assert names(grid.ordered(rows, ("points", True))) == ["c", "b", "a"]


def test_a_group_is_the_value_of_the_field_and_the_tasks_with_none_are_the_group_with_no_key():
	assert grid.group_key("designer", task("a", designer="x@x.test")) == "x@x.test"
	assert grid.group_key("designer", task("a", designer=None)) == ""
	assert grid.group_key("priority", task("a", priority=0)) == "0"
	assert grid.group_key("status", task("a", status="done")) == "done"


def test_the_totals_add_up_every_row_and_count_the_orders_of_a_shared_sku_once():
	rows = [
		task("a", sku="MUG-1", rounds_count=2, status="done", points=3),
		task("b", sku="MUG-1", rounds_count=1, points=9),
		task("c", sku="MUG-2", rounds_count=0, status="done", points=1.5),
		task("d", sku=None),
	]
	found = grid.totals(rows, None, {"MUG-1": 4, "MUG-2": 1})
	assert found == {"total": 4, "sums": {"rounds_count": 3, "points": 4.5, "sales": 5}, "groups": None}
	# Nobody who may not read the orders is given them.
	assert "sales" not in grid.totals(rows, None, None)["sums"]
	assert grid.totals([], None, {}) == {
		"total": 0,
		"sums": {"rounds_count": 0, "points": 0, "sales": 0},
		"groups": None,
	}


def test_each_group_counts_its_tasks_and_the_points_of_its_done_ones_and_takes_the_name_beside_its_key():
	rows = [
		task("a", designer="x@x.test", designer_name="Xuan", status="done", points=3),
		task("b", designer="x@x.test", designer_name="Xuan", points=2),
		task("c", designer=None),
	]
	groups = grid.totals(rows, "designer", None)["groups"]
	assert groups == [
		{"key": "x@x.test", "label": "Xuan", "count": 2, "points": 3},
		{"key": "", "label": None, "count": 1, "points": 0},
	]
	by_status = grid.totals(rows, "status", None)["groups"]
	assert {(g["key"], g["count"]) for g in by_status} == {("done", 1), ("todo", 2)}


def test_a_done_task_with_a_fix_asked_sorts_and_groups_in_the_returned_column_and_keeps_its_points():
	fix = task("fix", status="done", fix_requested=1, points=3)
	plain = task("plain", status="done", fix_requested=0, points=2)
	assert grid.group_key("status", fix) == "returned"
	assert grid.group_key("status", plain) == "done"
	assert names(grid.ordered([plain, fix], ("status", False))) == ["fix", "plain"]
	found = grid.totals([fix, plain], "status", None)
	assert {group["key"]: group["points"] for group in found["groups"]} == {"returned": 3, "done": 2}
	assert found["sums"]["points"] == 5


def test_a_fix_given_to_another_designer_is_listed_under_him_and_its_points_go_to_its_owner():
	given = task(
		"t", status="done", fix_requested=1, work_type="order", designer="b", first_designer="a", points=2
	)
	own = task("o", status="done", work_type="order", designer="b", first_designer="b", points=3)
	groups = {
		g["key"]: (g["count"], g["points"]) for g in grid.totals([given, own], "designer", None)["groups"]
	}
	assert groups == {"b": (2, 3), "a": (0, 2)}
	# Overall the points are the same; under a filter on a designer, the listed task adds none that are another's.
	assert grid.totals([given, own], None, None)["sums"]["points"] == 5
	assert grid.totals([given, own], None, None, narrowed=True)["sums"]["points"] == 3
	# Any other task is paid to its designer, whoever handed it in first.
	plain = task("p", status="done", designer="b", first_designer="a", points=4)
	assert grid.totals([plain], "designer", None)["groups"] == [
		{"key": "b", "label": None, "count": 1, "points": 4}
	]
