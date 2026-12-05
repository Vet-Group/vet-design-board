"""The Lark card a design task sends to a store's group (`vet_design/design_lark.py`): a header, one line per field and
one button to the task on the ERP. Only the inputs below reach the card, as plain text: no free text of the task, no
person names, no customer data."""

import re

CREATED, SUBMITTED = "created", "submitted"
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
