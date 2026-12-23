"""The Lark card a design task sends to a store's group (`vet_design/design_lark.py`): a header, one line per field and
one button to the task on the ERP. `digest` is the daily card of one store: up to three sections of tasks that need a
look (late, still, returned often), a line per task and a button to the board. `reminder` is the card of the designers
group: for each designer who has work due, their name, how many tasks are late and how many are due today, and a few
of them. `commented` is the card of a comment on a task: its SKU, store and who wrote, never what they wrote.
`for_designer` is the card of a task given or sent back to a designer: the task's fields and the designer's name, and
while the site is not live for designers a line saying it is a trial. Only the inputs below reach a card, as plain
text: no free text of the task, no customer data."""

import math
import re
from datetime import datetime

CREATED, SUBMITTED = "created", "submitted"
# What a designer is told: the task was given to them, or sent back for fixes.
ASSIGNED, FIX = "assigned", "fix"
DESIGNER_TITLES = {ASSIGNED: "Bạn được giao task thiết kế", FIX: "Task thiết kế cần sửa"}
DESIGNER_BUTTON = "Mở task"
TRIAL_LINE = "Bản gửi thử, chưa gửi cho designer."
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
	(CREATED, "order"): "Task trả đơn mới",
	(SUBMITTED, "design"): "Đã gửi thiết kế, chờ Seller duyệt",
	(SUBMITTED, "video"): "Đã gửi thiết kế, chờ Seller duyệt",
}
WORK_TYPES = {"design": "Thiết kế", "video": "Video", "order": "Trả đơn"}
BUTTONS = {CREATED: "Mở trên ERP", SUBMITTED: "Duyệt trên ERP"}
NO_DEADLINE = "Không có hạn"
# A link opens the task's sheet on the board of this site; a submission opens its decision box too.
LINK = re.compile(r"https://[a-z0-9.-]+(:\d+)?/workspace/design/board\?task=[A-Za-z0-9]+")
# The digest opens the board's own tasks (not the Lark rows) of one store, and with `&due=overdue` on its late tasks.
STORE_LINK = re.compile(
	r"https://[a-z0-9.-]+(:\d+)?/workspace/design/board\?store=[A-Za-z0-9%._~-]+&legacy=0"
)
OVERDUE_SUFFIX = "&due=overdue"
# The reminder: the board filtered on the tasks that are late, or due today.
TODAY = "today"
REMINDER_TITLE = "Nhắc việc thiết kế"
REMINDER_LABELS = {OVERDUE: "quá hạn", TODAY: "đến hạn hôm nay"}
REMINDER_BUTTONS = {OVERDUE: "Mở task quá hạn", TODAY: "Mở task đến hạn hôm nay"}
REMINDER_LINK = re.compile(r"https://[a-z0-9.-]+(:\d+)?/workspace/design/board\?legacy=0&due=(overdue|today)")
# The comment card: the task's sheet opens from its button.
COMMENT_TITLE, COMMENT_BUTTON = "Bình luận mới trên task thiết kế", "Mở task"
# At most this many designers on a card, and this many of the tasks of each.
REMINDER_DESIGNERS, REMINDER_TASKS = 15, 3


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


def reminder(*, designers: list[dict], overdue_link: str, today_link: str) -> dict:
	"""The reminder card of a designers group: a block for each of `designers`, who hold their `name`, how many tasks
	are `overdue` and how many `today`, and the first of them as `tasks` (`sku`, `deadline` as text and for late ones
	`days_late`), in the order to show them. At most `REMINDER_DESIGNERS` designers and `REMINDER_TASKS` of each one's
	tasks are listed and the rest only counted, and a button opens the board on the late tasks and one on those due
	today when any is listed. No free text of a task, no customer data."""
	if (
		not designers
		or any(
			not d["name"]
			or d["overdue"] < 0
			or d["today"] < 0
			or not d["overdue"] + d["today"]
			or len(d["tasks"]) > d["overdue"] + d["today"]
			for d in designers
		)
		or not REMINDER_LINK.fullmatch(overdue_link)
		or not REMINDER_LINK.fullmatch(today_link)
	):
		raise ValueError("no designer to remind, or not a link to the board")
	lines = []
	for designer in designers[:REMINDER_DESIGNERS]:
		counts = ", ".join(
			f"{designer[kind]} {REMINDER_LABELS[kind]}" for kind in REMINDER_LABELS if designer[kind]
		)
		lines.append(f"{designer['name']}: {counts}")
		listed = designer["tasks"][:REMINDER_TASKS]
		for task in listed:
			late = f" (trễ {task['days_late']} ngày)" if task.get("days_late") else ""
			lines.append(f"{task['sku']} · Hạn {task['deadline']}{late}")
		more = designer["overdue"] + designer["today"] - len(listed)
		if more:
			lines.append(f"và {more} task khác")
	if len(designers) > REMINDER_DESIGNERS:
		lines.append(f"và {len(designers) - REMINDER_DESIGNERS} designer khác")
	buttons = [
		(REMINDER_BUTTONS[kind], link)
		for kind, link in ((OVERDUE, overdue_link), (TODAY, today_link))
		if any(d[kind] for d in designers)
	]
	return {
		"schema": "2.0",
		"header": {"title": {"tag": "plain_text", "content": REMINDER_TITLE}, "template": "orange"},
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


def commented(*, sku: str, store_code: str, commenter: str, link: str) -> dict:
	"""The card of a comment on a task: its SKU and store, who wrote (`commenter`, a name and never an address) and a
	button to the task. The comment itself never reaches the card, so it holds nothing a person typed but that name."""
	if not commenter or not LINK.fullmatch(link):
		raise ValueError("no one who commented, or not a link to a task of the design board")
	lines = [f"SKU: {sku or '-'}", f"Store: {store_code or '-'}", f"Người bình luận: {commenter}"]
	return {
		"schema": "2.0",
		"header": {"title": {"tag": "plain_text", "content": COMMENT_TITLE}, "template": "blue"},
		"body": {
			"elements": [
				*({"tag": "div", "text": {"tag": "plain_text", "content": line}} for line in lines),
				{
					"tag": "button",
					"text": {"tag": "plain_text", "content": COMMENT_BUTTON},
					"type": "primary_filled",
					"width": "fill",
					"behaviors": [{"type": "open_url", "default_url": link}],
				},
			]
		},
	}


def for_designer(
	event: str,
	*,
	sku: str,
	store_code: str,
	work_type: str,
	category: str,
	deadline: str,
	round_no: int,
	designer: str,
	trial: bool,
	link: str,
) -> dict:
	"""The card of a task given (`ASSIGNED`) or sent back (`FIX`) to `designer`, a name and never an address. A `trial`
	card says so and names the person it is meant for; the task's free text never reaches it."""
	if event not in DESIGNER_TITLES or work_type not in WORK_TYPES:
		raise ValueError(f"no designer card for {event} of {work_type}")
	if not designer or not LINK.fullmatch(link):
		raise ValueError("no designer, or not a link to a task of the design board")
	lines = [
		f"Designer: {designer}",
		f"SKU: {sku or '-'}",
		f"Store: {store_code or '-'}",
		f"Loại việc: {WORK_TYPES[work_type]}",
		f"Loại thiết kế: {category or '-'}",
		f"Hạn: {deadline or NO_DEADLINE}",
	]
	if event == FIX:
		lines.append(f"Trả sửa lần: {round_no}")
	if trial:
		lines.insert(0, TRIAL_LINE)
	return {
		"schema": "2.0",
		"header": {
			"title": {"tag": "plain_text", "content": DESIGNER_TITLES[event]},
			"template": "orange" if event == FIX else "blue",
		},
		"body": {
			"elements": [
				*({"tag": "div", "text": {"tag": "plain_text", "content": line}} for line in lines),
				{
					"tag": "button",
					"text": {"tag": "plain_text", "content": DESIGNER_BUTTON},
					"type": "primary_filled",
					"width": "fill",
					"behaviors": [{"type": "open_url", "default_url": link}],
				},
			]
		},
	}


def late_days(deadline: datetime, now: datetime) -> int:
	"""Whole days a task is late, at least one: the rule of the board (`lateDays` in design-task-sheet.tsx), so a
	deadline passed this morning reads one day there and on the card."""
	return max(1, math.ceil((now - deadline).total_seconds() / 86400))


def _digest_line(section: str, task: dict) -> str:
	head = f"{task['sku']} · {WORK_TYPES[task['work_type']]} · {task['category'] or '-'}"
	if section == OVERDUE:
		return (
			f"{head} · Hạn {task['deadline']} (trễ {task['days_late']} ngày) · Đã gửi {task['round_no']} lần"
		)
	status = STATUS_LABELS[task["status"]]
	if section == STILL:
		return f"{head} · {status} · {task['days_idle']} ngày chưa có việc mới"
	return f"{head} · {status} · Đã trả {task['returns']} lần"


def digest(
	*, store_code: str, sections: dict[str, tuple[list[dict], int]], store_link: str, overdue_link: str
) -> dict:
	"""The daily card of a store: a block for each of `sections` (section -> its first tasks in the order to show them,
	and how many it has in all) that has tasks, and a button to the board for the late ones (`overdue_link`) and one
	for the others (`store_link`). At most `DIGEST_ROWS` of a section are listed and the rest only counted. A task holds
	`sku`, `work_type` and `category`, and by section: `deadline` (text), `days_late`, `round_no` for late ones;
	`status`, `days_idle` for still ones; `status`, `returns` for returned ones."""
	shown = {section: (tasks, total) for section, (tasks, total) in sections.items() if total > 0}
	if (
		not shown
		or not set(shown) <= set(SECTION_TITLES)
		or any(not tasks or len(tasks) > total for tasks, total in shown.values())
		or not STORE_LINK.fullmatch(store_link)
		or overdue_link != store_link + OVERDUE_SUFFIX
	):
		raise ValueError("no task to show, or not a link to the board of a store")
	lines = [f"Store {store_code}"]
	for section in SECTION_TITLES:
		if section not in shown:
			continue
		tasks, total = shown[section]
		listed = tasks[:DIGEST_ROWS]
		lines.append(f"{SECTION_TITLES[section]}: {total} task")
		lines.extend(_digest_line(section, task) for task in listed)
		if total > len(listed):
			lines.append(f"và {total - len(listed)} task khác")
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
