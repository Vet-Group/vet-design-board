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


DIGEST_LINK = "https://erp.example.test/workspace/design/board?store=ABC&due=overdue"


def late(n: int, **values) -> dict:
	return {
		"sku": f"MUG-ABC{n}",
		"work_type": "design",
		"category": "Cốc in",
		"deadline": "01/12/2026",
		"days_late": 4,
		"round_no": 2,
		**values,
	}


def test_a_digest_lists_each_late_task_with_its_fields_and_a_link_to_the_store_board():
	card = lc.overdue_digest(
		store_code="ABC",
		tasks=[late(1), late(2, work_type="video", category="", days_late=0, round_no=0)],
		link=DIGEST_LINK,
	)
	assert card["header"]["title"]["content"] == lc.DIGEST_TITLE
	assert fields(card) == [
		"Store ABC: 2 task quá hạn",
		"MUG-ABC1 · Thiết kế · Cốc in · Hạn 01/12/2026 (trễ 4 ngày) · Đã nộp 2 lần",
		"MUG-ABC2 · Video · - · Hạn 01/12/2026 (hết hạn hôm nay) · Đã nộp 0 lần",
	]
	button = card["body"]["elements"][-1]
	assert button["behaviors"] == [{"type": "open_url", "default_url": DIGEST_LINK}]
	assert [set(element) for element in card["body"]["elements"][:-1]] == [{"tag", "text"}] * 3
	json.dumps(card)


def test_a_digest_lists_at_most_the_limit_and_counts_the_rest():
	tasks = [late(n) for n in range(lc.DIGEST_ROWS + 3)]
	listed = fields(lc.overdue_digest(store_code="ABC", tasks=tasks, link=DIGEST_LINK))
	assert listed[0] == f"Store ABC: {lc.DIGEST_ROWS + 3} task quá hạn"
	assert len(listed) == 1 + lc.DIGEST_ROWS + 1
	assert listed[-2].startswith(f"MUG-ABC{lc.DIGEST_ROWS - 1} ")
	assert listed[-1] == "và 3 task khác"
	exact = fields(lc.overdue_digest(store_code="ABC", tasks=tasks[: lc.DIGEST_ROWS], link=DIGEST_LINK))
	assert not [line for line in exact if line.startswith("và ")]


@pytest.mark.parametrize(
	"tasks, link",
	[
		([], DIGEST_LINK),
		([late(1)], "http://erp.example.test/workspace/design/board?store=ABC&due=overdue"),
		([late(1)], "https://erp.example.test/workspace/design/board?store=ABC&due=today"),
		(
			[late(1)],
			"https://erp.example.test/workspace/design/board?store=ABC&due=overdue&next=https://x.test",
		),
		([late(1)], "https://erp.example.test/workspace/design/board?task=a1b2c3d4e5"),
	],
)
def test_a_digest_needs_a_late_task_and_a_link_to_the_late_tasks_of_a_store(tasks, link):
	with pytest.raises(ValueError):
		lc.overdue_digest(store_code="ABC", tasks=tasks, link=link)
