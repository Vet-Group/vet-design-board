import json
from datetime import datetime, timedelta

import pytest

from vet_design_board.core import design_lark_card as lc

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
	assert card["header"]["title"]["content"] == "Đã gửi thiết kế, chờ Seller duyệt"
	assert fields(card)[-1] == "Lần: 2"
	assert card["body"]["elements"][-1]["text"]["content"] == "Duyệt trên ERP"


def test_a_video_task_and_a_task_without_deadline_or_category():
	card = lc.card("created", **{**INPUTS, "work_type": "video", "deadline": "", "category": ""}, link=LINK)
	assert card["header"]["title"]["content"] == "Task video mới"
	assert "Hạn: Không có hạn" in fields(card) and "Loại thiết kế: -" in fields(card)
	assert "Loại việc: Video" in fields(card)
	assert not [field for field in fields(card) if field.startswith("Lần")]


def test_an_order_task_card_has_its_title_and_the_same_plain_fields_and_no_submission_card():
	card = lc.card("created", **{**INPUTS, "work_type": "order", "category": ""}, link=LINK)
	assert card["header"]["title"]["content"] == "Task trả đơn mới"
	assert fields(card) == [
		"SKU: MUG-ABC61",
		"Store: ABC",
		"Loại việc: Trả đơn",
		"Loại thiết kế: -",
		"Hạn: 09/12/2026",
	]
	assert {element["text"]["tag"] for element in card["body"]["elements"]} == {"plain_text"}
	# Nobody decides an order task, so no submission card exists for it.
	with pytest.raises(ValueError):
		lc.card("submitted", **{**INPUTS, "work_type": "order"}, link=LINK + "&decide=1")
	# A fix asked of it sends the designer the card of a task sent back.
	fix = lc.for_designer(lc.FIX, **{**INPUTS, "work_type": "order"}, designer="An", trial=False, link=LINK)
	assert "Loại việc: Trả đơn" in fields(fix) and "Trả sửa lần: 2" in fields(fix)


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


STORE_LINK = "https://erp.example.test/workspace/design/board?store=ABC&legacy=0"
OVERDUE_LINK = STORE_LINK + "&due=overdue"


def late(n: int, **values) -> dict:
	return {
		"sku": f"MUG-ABC{n}",
		"work_type": "design",
		"category": "Cốc in",
		"status": "in_progress",
		"deadline": "01/12/2026",
		"days_late": 4,
		"round_no": 2,
		**values,
	}


def still(n: int, **values) -> dict:
	return {**late(n), "status": "todo", "days_idle": 5, **values}


def often(n: int, **values) -> dict:
	return {**late(n), "status": "returned", "returns": 3, **values}


def digest(sections: dict, store_link: str = STORE_LINK, overdue_link: str = OVERDUE_LINK) -> dict:
	"""`sections` hold the rows of a section, or (rows, how many it has in all)."""
	counted = {
		name: rows if isinstance(rows, tuple) else (rows, len(rows)) for name, rows in sections.items()
	}
	return lc.digest(store_code="ABC", sections=counted, store_link=store_link, overdue_link=overdue_link)


def buttons(card: dict) -> list[tuple[str, str]]:
	return [
		(element["text"]["content"], element["behaviors"][0]["default_url"])
		for element in card["body"]["elements"]
		if element["tag"] == "button"
	]


def test_a_digest_lists_each_section_with_its_own_fields_and_one_card_for_all():
	card = digest(
		{
			lc.OVERDUE: [late(1), late(2, work_type="video", category="", days_late=1, round_no=0)],
			lc.STILL: [still(3)],
			lc.RETURNED: [often(4)],
		}
	)
	assert card["header"]["title"]["content"] == lc.DIGEST_TITLE
	assert fields(card) == [
		"Store ABC",
		"Quá hạn: 2 task",
		"MUG-ABC1 · Thiết kế · Cốc in · Hạn 01/12/2026 (trễ 4 ngày) · Đã gửi 2 lần",
		"MUG-ABC2 · Video · - · Hạn 01/12/2026 (trễ 1 ngày) · Đã gửi 0 lần",
		"Task nằm im từ 3 ngày: 1 task",
		"MUG-ABC3 · Thiết kế · Cốc in · Chờ nhận · 5 ngày chưa có việc mới",
		"Trả nhiều lần (từ 3 lần): 1 task",
		"MUG-ABC4 · Thiết kế · Cốc in · Cần sửa · Đã trả 3 lần",
	]
	# The board filters late tasks only: the other sections open the board of the store.
	assert buttons(card) == [("Mở task quá hạn", OVERDUE_LINK), ("Mở bảng của store", STORE_LINK)]
	assert [set(element) for element in card["body"]["elements"][:-2]] == [{"tag", "text"}] * 8
	json.dumps(card)


def test_a_section_without_tasks_is_left_out_and_the_buttons_follow_the_sections():
	only_late = digest({lc.OVERDUE: [late(1)], lc.STILL: [], lc.RETURNED: []})
	assert fields(only_late) == ["Store ABC", "Quá hạn: 1 task", fields(only_late)[2]]
	assert buttons(only_late) == [("Mở task quá hạn", OVERDUE_LINK)]
	only_returned = digest({lc.OVERDUE: [], lc.RETURNED: [often(1)]})
	assert fields(only_returned)[:2] == ["Store ABC", "Trả nhiều lần (từ 3 lần): 1 task"]
	assert buttons(only_returned) == [("Mở bảng của store", STORE_LINK)]


def test_a_section_lists_at_most_the_limit_and_counts_the_rest():
	tasks = [late(n) for n in range(lc.DIGEST_ROWS + 3)]
	listed = fields(digest({lc.OVERDUE: tasks, lc.STILL: [still(99)]}))
	assert listed[:2] == ["Store ABC", f"Quá hạn: {lc.DIGEST_ROWS + 3} task"]
	assert listed[2 + lc.DIGEST_ROWS - 1].startswith(f"MUG-ABC{lc.DIGEST_ROWS - 1} ")
	assert listed[2 + lc.DIGEST_ROWS] == "và 3 task khác"
	assert listed[-2:] == ["Task nằm im từ 3 ngày: 1 task", listed[-1]]
	exact = fields(digest({lc.OVERDUE: tasks[: lc.DIGEST_ROWS]}))
	assert not [line for line in exact if line.startswith("và ")]


def test_a_section_read_with_a_limit_still_says_how_many_it_has():
	listed = fields(digest({lc.OVERDUE: ([late(n) for n in range(lc.DIGEST_ROWS)], 40)}))
	assert listed[1] == "Quá hạn: 40 task"
	assert listed[-1] == "và 25 task khác"


@pytest.mark.parametrize(
	"hours, days",
	[(-5, 1), (0, 1), (0.5, 1), (23, 1), (24, 1), (24.01, 2), (47, 2), (48, 2), (48.5, 3), (24 * 30, 30)],
)
def test_the_days_late_follow_the_board_at_least_one_and_a_part_of_a_day_counts_whole(hours, days):
	now = datetime(2026, 12, 6, 9, 0)
	assert lc.late_days(now - timedelta(hours=hours), now) == days


@pytest.mark.parametrize(
	"sections, store_link, overdue_link",
	[
		({}, STORE_LINK, OVERDUE_LINK),
		({lc.OVERDUE: ([], 3)}, STORE_LINK, OVERDUE_LINK),
		({lc.OVERDUE: ([late(1), late(2)], 1)}, STORE_LINK, OVERDUE_LINK),
		({lc.OVERDUE: [], lc.STILL: []}, STORE_LINK, OVERDUE_LINK),
		({"unknown": [late(1)]}, STORE_LINK, OVERDUE_LINK),
		({lc.OVERDUE: [late(1)]}, STORE_LINK.replace("https", "http"), OVERDUE_LINK.replace("https", "http")),
		({lc.OVERDUE: [late(1)]}, STORE_LINK, STORE_LINK + "&due=today"),
		(
			{lc.OVERDUE: [late(1)]},
			STORE_LINK + "&next=https://x.test",
			STORE_LINK + "&next=https://x.test&due=overdue",
		),
		(
			{lc.OVERDUE: [late(1)]},
			"https://erp.example.test/workspace/design/board?task=a1b2c3d4e5",
			OVERDUE_LINK,
		),
	],
)
def test_a_digest_needs_a_task_to_show_and_links_to_the_board_of_a_store(sections, store_link, overdue_link):
	with pytest.raises(ValueError):
		digest(sections, store_link, overdue_link)


REMINDER_OVERDUE = "https://erp.example.test/workspace/design/board?legacy=0&due=overdue"
REMINDER_TODAY = "https://erp.example.test/workspace/design/board?legacy=0&due=today"


def designer(name="Designer One", overdue=1, today=0, tasks=None):
	return {
		"name": name,
		"overdue": overdue,
		"today": today,
		"tasks": [{"sku": "MUG-ABC61", "deadline": "07/12/2026", "days_late": 2}] if tasks is None else tasks,
	}


def reminder(designers, **links):
	return lc.reminder(
		designers=designers, **{"overdue_link": REMINDER_OVERDUE, "today_link": REMINDER_TODAY, **links}
	)


def test_a_reminder_lists_each_designer_with_counts_and_a_few_tasks_and_a_button_each():
	card = reminder(
		[
			designer(
				overdue=1,
				today=1,
				tasks=[
					{"sku": "MUG-ABC61", "deadline": "07/12/2026", "days_late": 2},
					{"sku": "MUG-ABC62", "deadline": "hôm nay 17:30"},
				],
			),
			designer(
				"Designer Two", overdue=0, today=1, tasks=[{"sku": "MUG-ABC63", "deadline": "hôm nay 09:00"}]
			),
		]
	)
	assert card["header"]["title"]["content"] == "Nhắc việc thiết kế"
	assert fields(card) == [
		"Designer One: 1 quá hạn, 1 đến hạn hôm nay",
		"MUG-ABC61 · Hạn 07/12/2026 (trễ 2 ngày)",
		"MUG-ABC62 · Hạn hôm nay 17:30",
		"Designer Two: 1 đến hạn hôm nay",
		"MUG-ABC63 · Hạn hôm nay 09:00",
	]
	buttons = [e for e in card["body"]["elements"] if e["tag"] == "button"]
	assert [(b["text"]["content"], b["behaviors"][0]["default_url"]) for b in buttons] == [
		("Mở task quá hạn", REMINDER_OVERDUE),
		("Mở task đến hạn hôm nay", REMINDER_TODAY),
	]
	assert set(texts(card)) - STRUCTURE <= {
		*fields(card),
		lc.REMINDER_TITLE,
		*lc.REMINDER_BUTTONS.values(),
		REMINDER_OVERDUE,
		REMINDER_TODAY,
	}


def test_a_reminder_has_a_button_only_for_what_is_listed():
	card = reminder(
		[
			designer(
				"Designer Two", overdue=0, today=1, tasks=[{"sku": "MUG-ABC63", "deadline": "hôm nay 09:00"}]
			)
		]
	)
	assert [e["text"]["content"] for e in card["body"]["elements"] if e["tag"] == "button"] == [
		"Mở task đến hạn hôm nay"
	]


def test_a_reminder_shows_a_few_tasks_of_a_designer_and_counts_the_rest():
	tasks = [
		{"sku": f"MUG-ABC{n}", "deadline": "07/12/2026", "days_late": 1} for n in range(lc.REMINDER_TASKS + 4)
	]
	card = reminder([designer(overdue=len(tasks), tasks=tasks)])
	assert fields(card)[0] == f"Designer One: {len(tasks)} quá hạn"
	assert fields(card)[-1] == "và 4 task khác"
	assert len(fields(card)) == lc.REMINDER_TASKS + 2


def test_a_reminder_shows_a_page_of_designers_and_counts_the_rest():
	people = [designer(f"Designer {n:02d}", tasks=[]) for n in range(lc.REMINDER_DESIGNERS + 3)]
	card = reminder(people)
	assert fields(card)[-1] == "và 3 designer khác"
	assert sum(line.startswith("Designer ") for line in fields(card)) == lc.REMINDER_DESIGNERS


@pytest.mark.parametrize(
	"people",
	[
		[],
		[designer(overdue=0, today=0, tasks=[])],
		[designer(name="")],
		[designer(overdue=-1, today=2)],
		[designer(overdue=1, tasks=[{"sku": "A", "deadline": "x"}, {"sku": "B", "deadline": "x"}])],
	],
)
def test_a_reminder_with_nothing_to_show_is_refused(people):
	with pytest.raises(ValueError):
		reminder(people)


@pytest.mark.parametrize(
	"link",
	[
		"http://erp.example.test/workspace/design/board?due=overdue",
		"https://erp.example.test/workspace/design/board?legacy=0&due=week",
		"https://erp.example.test/workspace/design/board?due=overdue",
		"https://erp.example.test/workspace/design/board?mine=1&due=overdue",
		"https://erp.example.test/workspace/design/board?due=overdue&x=1",
		"javascript:alert(1)",
	],
)
def test_a_reminder_links_only_to_the_board_of_the_site(link):
	with pytest.raises(ValueError):
		reminder([designer()], overdue_link=link)


def test_a_comment_card_names_the_task_and_who_wrote_and_has_a_link_to_the_task():
	card = lc.commented(sku="MUG-ABC61", store_code="ABC", commenter="Trần An", link=LINK)
	assert card["header"]["title"]["content"] == lc.COMMENT_TITLE
	assert fields(card) == ["SKU: MUG-ABC61", "Store: ABC", "Người bình luận: Trần An"]
	assert [set(element) for element in card["body"]["elements"][:-1]] == [{"tag", "text"}] * 3
	button = card["body"]["elements"][-1]
	assert button["text"]["content"] == lc.COMMENT_BUTTON
	assert button["behaviors"] == [{"type": "open_url", "default_url": LINK}]
	words = {lc.COMMENT_TITLE, lc.COMMENT_BUTTON, *fields(card), LINK}
	assert set(texts(card)) - STRUCTURE <= words


@pytest.mark.parametrize(
	("commenter", "link"),
	[
		("", LINK),
		("Trần An", "http://erp.example.test/workspace/design/board?task=a1b2c3d4e5"),
		("Trần An", "https://erp.example.test/workspace/design/board?task=a1b2c3d4e5&decide=1"),
		("Trần An", "javascript:alert(1)"),
	],
)
def test_a_comment_card_needs_a_name_and_a_link_to_a_task_of_the_board(commenter, link):
	with pytest.raises(ValueError):
		lc.commented(sku="MUG-ABC61", store_code="ABC", commenter=commenter, link=link)


DESIGNER_INPUTS = {**INPUTS, "designer": "Trần An", "trial": False, "link": LINK}


def test_a_designer_card_holds_the_task_fields_the_name_and_a_link_and_no_free_text():
	card = lc.for_designer("assigned", **DESIGNER_INPUTS)
	assert card["header"]["title"]["content"] == "Bạn được giao task thiết kế"
	assert fields(card) == [
		"Designer: Trần An",
		"SKU: MUG-ABC61",
		"Store: ABC",
		"Loại việc: Thiết kế",
		"Loại thiết kế: Cốc in",
		"Hạn: 09/12/2026",
	]
	assert [set(element) for element in card["body"]["elements"][:-1]] == [{"tag", "text"}] * 6
	button = card["body"]["elements"][-1]
	assert button["behaviors"] == [{"type": "open_url", "default_url": LINK}]
	words = {lc.DESIGNER_TITLES["assigned"], lc.DESIGNER_BUTTON, *fields(card), LINK}
	assert set(texts(card)) - STRUCTURE <= words


def test_a_designer_card_for_fixes_names_the_round_and_a_trial_card_says_so_first():
	card = lc.for_designer("fix", **{**DESIGNER_INPUTS, "trial": True})
	assert card["header"]["title"]["content"] == "Task thiết kế cần sửa"
	assert card["header"]["template"] == "orange"
	assert fields(card)[0] == lc.TRIAL_LINE
	assert "Trả sửa lần: 2" in fields(card)
	assert "Trả sửa lần: 2" not in fields(lc.for_designer("assigned", **DESIGNER_INPUTS))


def test_a_designer_card_without_a_deadline_says_so():
	card = lc.for_designer("assigned", **{**DESIGNER_INPUTS, "deadline": ""})
	assert f"Hạn: {lc.NO_DEADLINE}" in fields(card)


@pytest.mark.parametrize(
	("change"),
	[
		{"event": "created"},
		{"designer": ""},
		{"work_type": "other"},
		{"link": "http://erp.example.test/workspace/design/board?task=a1b2c3d4e5"},
		{"link": LINK + "&decide=1"},
	],
)
def test_a_designer_card_needs_a_known_event_a_name_and_a_link_to_a_task(change):
	inputs = {"event": "assigned", **DESIGNER_INPUTS, **change}
	with pytest.raises(ValueError):
		lc.for_designer(inputs.pop("event"), **inputs)
