"""The Lark card a design task sends to a store's group (`vet_design/design_lark.py`): a header, one line per field and
one button to the task on the ERP. `digest` is the daily card of one store: up to three sections of tasks that need a
look (late, still, returned often), a line per task and a button to the board. Only the inputs below reach a card, as
plain text: no free text of the task, no person names, no customer data."""

import re

CREATED, SUBMITTED = "created", "submitted"
OVERDUE, STILL, RETURNED = "overdue", "still", "returned"
DIGEST_TITLE = "Task thiết kế cần chú ý"
DIGEST_BUTTONS = {OVERDUE: "Mở task quá hạn", STILL: "Mở bảng của store"}
DIGEST_ROWS = 15
# A task that has had no work for this many days is "still"; one sent back this many times is "returned" often.
STALE_DAYS, RETURNED_ROUNDS = 3, 3
SECTION_TITLES = {
	OVERDUE: "Quá hạn",
	STILL: f"Task nằm im từ {STALE_DAYS} ngày",
	RETURNED: f"Trả nhiều lần (từ {RETURNED_ROUNDS} lần)",
}
STATUS_LABELS = {
	"todo": "Chờ nhận",
	"in_progress": "Đang làm",
	"submitted": "Chờ duyệt",
	"returned": "Cần sửa",
}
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
# The digest opens the board of one store, and with `&due=overdue` on its late tasks.
STORE_LINK = re.compile(r"https://[a-z0-9.-]+(:\d+)?/workspace/design/board\?store=[A-Za-z0-9%._~-]+")
OVERDUE_SUFFIX = "&due=overdue"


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


def _digest_line(section: str, task: dict) -> str:
	head = f"{task['sku']} · {WORK_TYPES[task['work_type']]} · {task['category'] or '-'}"
	if section == OVERDUE:
		late = f"trễ {task['days_late']} ngày" if task["days_late"] > 0 else "hết hạn hôm nay"
		return f"{head} · Hạn {task['deadline']} ({late}) · Đã nộp {task['round_no']} lần"
	status = STATUS_LABELS[task["status"]]
	if section == STILL:
		return f"{head} · {status} · {task['days_idle']} ngày chưa có việc mới"
	return f"{head} · {status} · Đã trả {task['returns']} lần"


def digest(*, store_code: str, sections: dict[str, list[dict]], store_link: str, overdue_link: str) -> dict:
	"""The daily card of a store: a block for each of `sections` (section -> its tasks, in the order to show them) that
	has tasks, and a button to the board for the late ones (`overdue_link`) and one for the others (`store_link`). The
	first `DIGEST_ROWS` of a section are listed and the rest only counted. A task holds `sku`, `work_type` and `category`,
	and by section: `deadline` (text), `days_late`, `round_no` for late ones; `status`, `days_idle` for still ones;
	`status`, `returns` for returned ones."""
	shown = {section: tasks for section, tasks in sections.items() if tasks}
	if (
		not shown
		or not set(shown) <= set(SECTION_TITLES)
		or not STORE_LINK.fullmatch(store_link)
		or overdue_link != store_link + OVERDUE_SUFFIX
	):
		raise ValueError("no task to show, or not a link to the board of a store")
	lines = [f"Store {store_code}"]
	for section in SECTION_TITLES:
		tasks = shown.get(section)
		if not tasks:
			continue
		lines.append(f"{SECTION_TITLES[section]}: {len(tasks)} task")
		lines.extend(_digest_line(section, task) for task in tasks[:DIGEST_ROWS])
		if len(tasks) > DIGEST_ROWS:
			lines.append(f"và {len(tasks) - DIGEST_ROWS} task khác")
	buttons = []
	if OVERDUE in shown:
		buttons.append((DIGEST_BUTTONS[OVERDUE], overdue_link))
	if shown.keys() - {OVERDUE}:
		buttons.append((DIGEST_BUTTONS[STILL], store_link))
	return {
		"schema": "2.0",
		"header": {"title": {"tag": "plain_text", "content": DIGEST_TITLE}, "template": "red"},
		"body": {
			"elements": [
				*({"tag": "div", "text": {"tag": "plain_text", "content": line}} for line in lines),
				*(
					{
						"tag": "button",
						"text": {"tag": "plain_text", "content": label},
						"type": "primary_filled",
						"width": "fill",
						"behaviors": [{"type": "open_url", "default_url": link}],
					}
					for label, link in buttons
				),
			]
		},
	}
