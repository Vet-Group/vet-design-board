import json

import pytest

from vet_erp.core import design_lark_card as lc

LINK = "https://erp.example.test/workspace/design/board?task=a1b2c3d4e5"
INPUTS = {
	"sku": "MUG-ABC61",
	"store_code": "ABC",
	"work_type": "design",
	"category": "Cốc in",
	"deadline": "09/12/2026",
	"round_no": 2,
}
STRUCTURE = {"2.0", "plain_text", "div", "button", "primary_filled", "fill", "open_url", "blue", "orange"}


def texts(value) -> list[str]:
	if isinstance(value, dict):
		return [text for item in value.values() for text in texts(item)]
	if isinstance(value, list):
		return [text for item in value for text in texts(item)]
	return [value] if isinstance(value, str) else []


def fields(card: dict) -> list[str]:
	return [element["text"]["content"] for element in card["body"]["elements"] if element["tag"] == "div"]


def test_a_new_task_card_holds_its_fields_and_a_link_and_nothing_else():
	card = lc.card("created", **INPUTS, link=LINK)
	assert card["header"]["title"]["content"] == "Task thiết kế mới"
	assert fields(card) == [
		"SKU: MUG-ABC61",
		"Store: ABC",
		"Loại việc: Thiết kế",
		"Loại thiết kế: Cốc in",
		"Hạn: 09/12/2026",
	]
	# Card JSON 2.0 refuses a property it does not know: a line is a `div` with its text and nothing else.
	assert [set(element) for element in card["body"]["elements"][:-1]] == [{"tag", "text"}] * 5
	button = card["body"]["elements"][-1]
	assert button["text"]["content"] == "Mở trên ERP"
	assert button["behaviors"] == [{"type": "open_url", "default_url": LINK}]
	words = {*lc.TITLES.values(), *lc.BUTTONS.values(), *fields(card), LINK}
	assert set(texts(card)) - STRUCTURE <= words


def test_a_submission_card_names_its_round_and_opens_the_decision():
	card = lc.card("submitted", **INPUTS, link=LINK + "&decide=1")
	assert card["header"]["title"]["content"] == "Đã trả bài, chờ Seller duyệt"
	assert fields(card)[-1] == "Lần: 2"
	assert card["body"]["elements"][-1]["text"]["content"] == "Duyệt trên ERP"


def test_a_video_task_and_a_task_without_deadline_or_category():
	card = lc.card("created", **{**INPUTS, "work_type": "video", "deadline": "", "category": ""}, link=LINK)
	assert card["header"]["title"]["content"] == "Task video mới"
	assert "Hạn: Không có hạn" in fields(card) and "Loại thiết kế: -" in fields(card)
	assert "Loại việc: Video" in fields(card)
	assert not [field for field in fields(card) if field.startswith("Lần")]


def test_the_card_serializes_and_keeps_the_inputs_as_plain_text():
	card = lc.card("created", **{**INPUTS, "sku": "MUG-*AB*[x](y)"}, link=LINK)
	assert "SKU: MUG-*AB*[x](y)" in fields(card)
	assert {element["text"]["tag"] for element in card["body"]["elements"]} == {"plain_text"}
	json.dumps(card)


@pytest.mark.parametrize("event, work_type", [("approved", "design"), ("created", "print")])
def test_an_unknown_event_or_work_type_raises(event, work_type):
	with pytest.raises(ValueError):
		lc.card(event, **{**INPUTS, "work_type": work_type}, link=LINK)


@pytest.mark.parametrize(
	"event, link",
	[
		("created", "http://erp.example.test/workspace/design/board?task=a1b2c3d4e5"),
		("created", "https://erp.example.test/desk/vet-design-task/a1b2c3d4e5"),
		("created", "https://erp.example.test/workspace/design/board?task=a1b2&next=https://x.test"),
		("created", LINK + "&decide=1"),
		("submitted", LINK),
		("created", "https://user@evil.test/workspace/design/board?task=a1b2c3d4e5"),
	],
)
def test_a_link_is_only_to_a_task_of_the_board(event, link):
	with pytest.raises(ValueError):
		lc.card(event, **INPUTS, link=link)
