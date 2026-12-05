"""The Lark card a design task sends to a store's group (`vet_design/design_lark.py`): a header, one line per field and
one button to the task on the ERP. `overdue_digest` is the daily card of one store's late tasks, a line per task and one
button to the board filtered to them. Only the inputs below reach a card, as plain text: no free text of the task, no
person names, no customer data."""

import re

CREATED, SUBMITTED = "created", "submitted"
DIGEST_TITLE = "Task thiết kế quá hạn"
DIGEST_BUTTON = "Mở bảng thiết kế"
DIGEST_ROWS = 15
TITLES = {
	(CREATED, "design"): "Task thiết kế mới",
	(CREATED, "video"): "Task video mới",
	(SUBMITTED, "design"): "Đã trả bài, chờ Seller duyệt",
	(SUBMITTED, "video"): "Đã trả bài, chờ Seller duyệt",
}
WORK_TYPES = {"design": "Thiết kế", "video": "Video"}
BUTTONS = {CREATED: "Mở trên ERP", SUBMITTED: "Duyệt trên ERP"}
NO_DEADLINE = "Không có hạn"
# A link opens the task's sheet on the board of this site; a submission opens its decision box too.
LINK = re.compile(r"https://[a-z0-9.-]+(:\d+)?/workspace/design/board\?task=[A-Za-z0-9]+")
# The digest opens the board of one store, on its late tasks.
DIGEST_LINK = re.compile(
	r"https://[a-z0-9.-]+(:\d+)?/workspace/design/board\?store=[A-Za-z0-9%._~-]+&due=overdue"
)


def card(
	event: str,
	*,
	sku: str,
	store_code: str,
	work_type: str,
	category: str,
	deadline: str,
	round_no: int,
	link: str,
) -> dict:
	if (event, work_type) not in TITLES:
		raise ValueError(f"no card for {event} of {work_type}")
	if not LINK.fullmatch(link.removesuffix("&decide=1")) or link.endswith("&decide=1") != (
		event == SUBMITTED
	):
		raise ValueError("not a link to a task of the design board")
	fields = [
		("SKU", sku),
		("Store", store_code),
		("Loại việc", WORK_TYPES[work_type]),
		("Loại thiết kế", category),
		("Hạn", deadline or NO_DEADLINE),
	]
	if event == SUBMITTED:
		fields.append(("Lần", str(round_no)))
	return {
		"schema": "2.0",
		"header": {
			"title": {"tag": "plain_text", "content": TITLES[event, work_type]},
			"template": "orange" if event == SUBMITTED else "blue",
		},
		"body": {
			"elements": [
				# One `div` a line: card JSON 2.0 documents `text` for a `div`, not the `fields` of 1.0, and refuses a
				# property it does not know.
				*(
					{"tag": "div", "text": {"tag": "plain_text", "content": f"{label}: {value or '-'}"}}
					for label, value in fields
				),
				{
					"tag": "button",
					"text": {"tag": "plain_text", "content": BUTTONS[event]},
					"type": "primary_filled",
					"width": "fill",
					"behaviors": [{"type": "open_url", "default_url": link}],
				},
			]
		},
	}


def overdue_digest(*, store_code: str, tasks: list[dict], link: str) -> dict:
	"""The card of a store's late tasks, the most late first. Each task holds `sku`, `work_type`, `category`, `deadline`
	(text), `days_late` and `round_no`; the first `DIGEST_ROWS` are listed and the rest only counted."""
	if not tasks or not DIGEST_LINK.fullmatch(link):
		raise ValueError("no late task, or not a link to the late tasks of a store")
	lines = [f"Store {store_code}: {len(tasks)} task quá hạn"]
	for task in tasks[:DIGEST_ROWS]:
		late = f"trễ {task['days_late']} ngày" if task["days_late"] > 0 else "hết hạn hôm nay"
		lines.append(
			f"{task['sku']} · {WORK_TYPES[task['work_type']]} · {task['category'] or '-'}"
			f" · Hạn {task['deadline']} ({late}) · Đã nộp {task['round_no']} lần"
		)
	if len(tasks) > DIGEST_ROWS:
		lines.append(f"và {len(tasks) - DIGEST_ROWS} task khác")
	return {
		"schema": "2.0",
		"header": {"title": {"tag": "plain_text", "content": DIGEST_TITLE}, "template": "red"},
		"body": {
			"elements": [
				*({"tag": "div", "text": {"tag": "plain_text", "content": line}} for line in lines),
				{
					"tag": "button",
					"text": {"tag": "plain_text", "content": DIGEST_BUTTON},
					"type": "primary_filled",
					"width": "fill",
					"behaviors": [{"type": "open_url", "default_url": link}],
				},
			]
		},
	}
