"""The pure rules of the order tasks: one key a placement of a design, the design store of an item, the brief text."""

import pytest

from vet_design_board.core import design_order as rules


def store(name, **values):
	return {
		"name": name,
		"label": f"Store {name}",
		"status": "live",
		"partner": 0,
		"internal": 0,
		"channel_store": "CH-1",
		**values,
	}


def test_the_key_is_the_design_and_the_placement():
	assert rules.order_key("MUG-ABC61", "front") == "MUG-ABC61|front"


def test_one_live_store_of_the_channel_store_is_the_store():
	stores = [store("A"), store("B", channel_store="CH-2")]
	assert rules.pick_store(stores, "CH-1", None) == ("A", None)
	assert rules.pick_store(stores, "CH-1", "A") == ("A", None)


def test_no_store_says_which_channel_store_has_none():
	assert rules.pick_store([], "CH-1", None) == (None, {"no_store": "CH-1"})
	assert rules.pick_store([store("A", channel_store="CH-2")], "CH-1", "A") == (None, {"no_store": "CH-1"})


@pytest.mark.parametrize(
	"closed", [{"status": "closed"}, {"status": "legacy"}, {"partner": 1}, {"internal": 1}]
)
def test_a_store_that_is_not_live_or_is_a_partners_or_internal_is_no_candidate(closed):
	assert rules.pick_store([store("A", **closed)], "CH-1", None) == (None, {"no_store": "CH-1"})
	only = rules.pick_store([store("A", **closed), store("B")], "CH-1", "A")
	assert only == (None, {"stores": [{"name": "B", "label": "Store B"}]})


def test_several_stores_need_a_pick_that_is_one_of_them():
	stores = [store("B"), store("A"), store("C", internal=1)]
	asked = {"stores": [{"name": "A", "label": "Store A"}, {"name": "B", "label": "Store B"}]}
	assert rules.pick_store(stores, "CH-1", None) == (None, asked)
	assert rules.pick_store(stores, "CH-1", "C") == (None, asked)
	assert rules.pick_store(stores, "CH-1", "nothing") == (None, asked)
	assert rules.pick_store(stores, "CH-1", "B") == ("B", None)


def test_the_label_falls_back_to_the_name():
	assert (
		rules.pick_store([store("A", label=None), store("B")], "CH-1", None)[1]["stores"][0]["label"] == "A"
	)


def test_the_text_is_the_reason_then_the_note_and_is_cut():
	assert rules.request_text("Missing file", "Logo to hơn") == "Thiếu file\nLogo to hơn"
	assert rules.request_text("Missing file", None) == "Thiếu file"
	assert rules.request_text("Wrong file", None) == "File sai"
	assert rules.request_text("Needs changes", None) == "Cần chỉnh"
	assert rules.request_text("Something else", None) == "Something else"
	assert len(rules.request_text("x" * 2000, "y")) == rules.MAX_REQUEST


def test_the_shape_of_a_brief_keeps_the_names_of_the_fields_shown_and_no_value():
	brief = [
		{"name": "Name", "value": "Anna Nguyen", "hidden": False},
		{"name": "Photo", "value": "https://cdn.example.test/a/photo.JPG?v=2", "hidden": False},
		{"name": "Secret", "value": "x", "hidden": True},
		{"name": "  ", "value": "y", "hidden": False},
		{"name": "N" * 60, "value": "", "hidden": False},
	]
	shape = rules.brief_shape(brief)
	assert shape == {"fields": ["Name", "Photo", "N" * rules.SHAPE_NAME], "photos": 1, "personalized": True}
	assert "Anna" not in str(shape)
	assert rules.brief_shape([{"name": f"F{i}", "value": "", "hidden": False} for i in range(20)])[
		"fields"
	] == [f"F{i}" for i in range(rules.SHAPE_FIELDS)]
	assert rules.brief_shape([]) == {"fields": [], "photos": 0, "personalized": False}
	only_photo = rules.brief_shape([{"name": "Photo", "value": "https://x.test/p.heic", "hidden": False}])
	assert (only_photo["photos"], only_photo["personalized"]) == (1, False)
