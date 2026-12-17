"""The reminder of due design work: at 09:00 and 14:00 on a weekday and at 09:00 on a Saturday (site time), every
designer with open tasks that are past their deadline or due today gets a notice in the bell of the ERP, and the
designers group of each store gets one card that lists them by designer (`design_lark.send_to_chat`, the group of
`new_task_chat_id` that new tasks already go to). Never on a Sunday; nobody with nothing due is named or notified.
- `slot_of` says whether a moment is one of the slots, and names it. The cron entries of hooks.py fire at the slots; the
  job asks again, so a mistaken entry or a late run sends nothing off the slots.
- `due_tasks` reads the tasks the designer can act on: to do, in progress or returned, or an order task done with a
  fix asked of it (a task handed in waits on the requester, and a paused, done or voided one on nobody), not taken over from Lark, given to a designer, with a deadline
  before the end of today; late as the board says (`flow.is_overdue`).
- Each notice is sent once per slot: `_claim` takes the slot of a designer (the bell) or of a group (the card) in the
  cache before anything is sent, so a retry or a second run of the same slot sends nothing more. shortcut: a flushed
  cache within the day can repeat a reminder; move the claim to a table if that ever matters.
- The same slots nudge the Creative Leads: a task handed in more than `REVIEW_AFTER` ago and still waiting for the
  seller's decision is counted, and each lead who may read it gets one bell notice a slot with the count (`review_waiting`,
  `_notify_lead`), claimed like the designers'. No card, and no name or task in the words.
- The morning slot also counts the general design tasks to do that nobody was given (`lead_queue`): each lead who may
  read some of them gets one bell notice a slot with the count, opening the oldest (`_notify_queue`), claimed like the
  others; tasks made before general design work went through the Creative Lead count too.
- Every 15 minutes (`unclaimed_orders`), Monday to Saturday from 08:00 to 18:00 (both included), an order task nobody
  has claimed `UNCLAIMED_AFTER` after it last came to "Chờ làm" (asked for, given back or resumed) is counted once: each
  Creative Lead who may read some of the tasks counted in that run gets one bell notice with their count, opening the
  oldest. A task is counted by a claim in the cache that lasts `UNCLAIMED_SECONDS`, taken only for a task some lead
  reads (shortcut: a flushed cache counts a task again; move the claim to a table if that matters); one that turns old
  outside the hours is counted at the next run inside them. A cache that cannot be reached stops the run, logged once.
- The card holds designers' names, counts, SKUs, deadlines and a link to the board, nothing a person typed
  (`design_lark_card.reminder`). The kill switch and the egress rules are those of every Lark card (`design_lark`); the
  bell is the ERP's own. A designer or a group that fails is logged by the slot and the class of the error and never
  stops the next one.
"""

from datetime import time, timedelta

import frappe
from frappe.utils import get_datetime, get_url, now_datetime
from redis.exceptions import RedisError
from rq.timeouts import JobTimeoutException
from vet_erp.contract import notices
from vet_erp.contract.ops import log_error_without_locals, traceback_without_message

from vet_design_board import design_lark
from vet_design_board.core import board_free_filter as free_filter
from vet_design_board.core import design_lark_card
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import CREATIVE_LEAD, EVENT, STORE, TASK
from vet_design_board.design_lark import name_of

# Weekday (Monday 0) -> the hours of the day it reminds at.
# The statuses in which the designer is the one to move the task.
ACTIONABLE = [flow.TODO, flow.IN_PROGRESS, flow.RETURNED]
SLOT_HOURS = {0: (9, 14), 1: (9, 14), 2: (9, 14), 3: (9, 14), 4: (9, 14), 5: (9,)}
CLAIM_PREFIX = "design_reminder:"
CLAIM_SECONDS = 24 * 60 * 60
# How long a handed-in task waits for a decision before the Creative Leads are told.
REVIEW_AFTER = timedelta(hours=24)
# The morning slot also tells each Creative Lead how many general design tasks wait for them to give out.
QUEUE_HOUR = 9
QUEUE_BELL = "Task thiết kế chờ giao việc"
# How long an order task waits for a designer to claim it before the Creative Leads are told, and in which hours of
# which days (Monday 0) they are.
UNCLAIMED_AFTER = timedelta(hours=4)
UNCLAIMED_DAYS, UNCLAIMED_FROM, UNCLAIMED_UNTIL = range(6), time(8), time(18)
# The events that bring an order task back to "Chờ làm", from which its wait counts again.
BACK_TO_TODO = ("unclaimed", "resumed")
UNCLAIMED_SECONDS = 7 * 24 * 60 * 60
# The reminder counts the board's own tasks only, so its links name that source (the board shows both by default).
BOARD = "/workspace/design/board?legacy=0&due="


def slot_of(now) -> str | None:
	"""The name of the slot `now` falls in (its day and hour), or None off the slots."""
	return now.strftime("%Y-%m-%d-%H") if now.hour in SLOT_HOURS.get(now.weekday(), ()) else None


def due_tasks(now) -> dict[str, dict[str, list]]:
	"""Per designer, their open tasks `OVERDUE` (past the deadline now) and `TODAY` (the deadline is later today), the
	earliest deadline first."""
	end_of_today = get_datetime(now.date()) + timedelta(days=1)
	rows = frappe.get_all(
		TASK,
		# A group of filters cannot stand in a plain list: each is joined to the next with "and".
		filters=free_filter.joined(
			[
				["is_legacy", "=", 0],
				["designer", "is", "set"],
				["deadline", "is", "set"],
				["deadline", "<", end_of_today],
				flow.or_fix_pending(["status", "in", ACTIONABLE]),
			],
			"and",
		),
		fields=["name", "sku", "designer", "deadline", "status", "design_store", "fix_requested"],
		order_by="deadline asc, name asc",
	)
	found: dict[str, dict[str, list]] = {}
	for row in rows:
		kind = (
			design_lark_card.OVERDUE
			if flow.is_overdue(row.deadline, flow.column_of(row.status, row.fix_requested), now)
			else design_lark_card.TODAY
		)
		found.setdefault(row.designer, {design_lark_card.OVERDUE: [], design_lark_card.TODAY: []})[
			kind
		].append(row)
	return found


def review_waiting(now) -> list:
	"""Tasks handed in more than `REVIEW_AFTER` before `now` that still wait for a decision, the longest waiting first."""
	return frappe.get_all(
		TASK,
		filters=[
			["is_legacy", "=", 0],
			["status", "=", flow.SUBMITTED],
			["last_submitted_at", "<", now - REVIEW_AFTER],
		],
		fields=["name", "design_store"],
		order_by="last_submitted_at asc, name asc",
	)


def lead_queue() -> list:
	"""The general design tasks to do that nobody was given: they wait for the Creative Lead to give them out
	(`flow.claim_problem`), the oldest first."""
	return frappe.get_all(
		TASK,
		filters=[
			["is_legacy", "=", 0],
			["work_type", "=", "design"],
			["status", "=", flow.TODO],
			["designer", "is", "not set"],
		],
		fields=["name", "design_store"],
		order_by="requested_at asc, name asc",
	)


def _leads() -> list[str]:
	"""The enabled people who hold the Creative Lead role."""
	holders = frappe.get_all(
		"Has Role", filters={"parenttype": "User", "role": CREATIVE_LEAD}, pluck="parent"
	)
	return frappe.get_all(
		"User", filters={"name": ["in", holders], "enabled": 1}, pluck="name", order_by="name"
	)


def run(now=None) -> None:
	"""The job: on a slot, notify each designer who has work due and send each designers group its card. A failure is
	logged and never stops the next; the bot's token is asked once for the run."""
	now = now or now_datetime()
	slot = slot_of(now)
	if not slot:
		frappe.logger("vet_design").info("design reminder: run outside a reminder slot, nothing sent")
		return
	found = due_tasks(now)
	users = {
		user.name: user
		for user in frappe.get_all(
			"User", filters={"name": ["in", list(found)], "enabled": 1}, fields=["name", "full_name", "email"]
		)
	}
	found = {designer: tasks for designer, tasks in found.items() if designer in users}
	tokens: dict = {}
	for designer, tasks in found.items():
		_guarded(slot, _notify, designer, tasks, slot)
	for chat_id, designers in _by_chat(found, users).items():
		_guarded(slot, _send_card, chat_id, designers, now, slot, tokens)
	if waiting := review_waiting(now):
		for lead in _leads():
			_guarded(slot, _notify_lead, lead, waiting, slot)
	if now.hour == QUEUE_HOUR and (queued := lead_queue()):
		for lead in _leads():
			_guarded(slot, _notify_queue, lead, queued, slot)


def _guarded(slot: str, step, *args) -> None:
	try:
		step(*args)
	except JobTimeoutException:
		raise  # the job stops, it is not one more failed reminder
	except Exception as e:
		# The frames and the class, the message only when the app wrote it: a library error may quote a request.
		log_error_without_locals(
			f"design reminder {slot} not sent: {type(e).__name__}", trace=traceback_without_message(e)
		)


def _claim(slot: str, who: str, seconds: int = CLAIM_SECONDS) -> bool:
	"""True for the first call of a slot for `who` (a designer or a group), False for every later one; False too when
	the cache cannot say."""
	try:
		return _take(slot, who, seconds)
	except RedisError:
		log_error_without_locals("design reminder: claim not taken, cache unreachable")
		return False


def _take(slot: str, who: str, seconds: int) -> bool:
	"""`_claim` without its guard: a cache that cannot be reached raises `RedisError`."""
	key = frappe.cache.make_key(f"{CLAIM_PREFIX}{slot}:{who}")
	# `key` comes from `make_key`: the site's own; set_value has no NX option.
	return bool(frappe.cache.set(name=key, value=1, nx=True, ex=seconds))  # nosemgrep


def _notify(designer: str, found: dict, slot: str) -> None:
	if not _claim(slot, designer):
		return
	late, today = found[design_lark_card.OVERDUE], found[design_lark_card.TODAY]
	notices.notify_record(TASK, designer, (late or today)[0].name, _summary(len(late), len(today)))


def _notify_lead(lead: str, waiting: list, slot: str) -> None:
	"""One notice for `lead` with the count of the waiting tasks of the stores they may read, opening the oldest."""
	seen = _readable(lead, waiting)
	if not seen or not _claim(slot, f"review:{lead}"):
		return
	notices.notify_record(TASK, lead, seen[0].name, _review_summary(len(seen)))


def _notify_queue(lead: str, queued: list, slot: str) -> None:
	"""One notice for `lead` with the count of the design tasks waiting to be given out in the stores they may read."""
	seen = _readable(lead, queued)
	if not seen or not _claim(slot, f"queue:{lead}"):
		return
	notices.notify_record(TASK, lead, seen[0].name, f"{QUEUE_BELL}: {len(seen)}")


def _readable(lead: str, tasks: list) -> list:
	"""The `tasks` of the stores `lead` may read, in their order."""
	readable = {
		store
		for store in {task.design_store for task in tasks}
		if frappe.has_permission(STORE, "read", store, user=lead)
	}
	return [task for task in tasks if task.design_store in readable]


def _by_chat(found: dict, users: dict) -> dict[str, list[dict]]:
	"""The designers of `found` for the group of the store of each of their tasks: a live store with a group, as the
	daily card needs; the designers of a group in the order of their names, each with the tasks of its stores only."""
	stores = {
		store.name: store.new_task_chat_id
		for store in frappe.get_all(
			STORE,
			filters={"status": "live", "new_task_chat_id": ["is", "set"]},
			fields=["name", "new_task_chat_id"],
		)
	}
	chats: dict[str, dict[str, dict]] = {}
	for designer, kinds in found.items():
		for kind, tasks in kinds.items():
			for task in tasks:
				if chat_id := stores.get(task.design_store):
					chats.setdefault(chat_id, {}).setdefault(
						designer, {design_lark_card.OVERDUE: [], design_lark_card.TODAY: []}
					)[kind].append(task)
	return {
		chat_id: [
			{"name": name_of(users[designer]), **kinds}
			for designer, kinds in sorted(
				by_designer.items(), key=lambda item: (name_of(users[item[0]]), item[0])
			)
		]
		for chat_id, by_designer in chats.items()
	}


def _send_card(chat_id: str, designers: list[dict], now, slot: str, tokens: dict) -> None:
	if not _claim(slot, chat_id):
		return
	content = design_lark_card.reminder(
		designers=[_block(designer, now) for designer in designers],
		overdue_link=get_url(BOARD + design_lark_card.OVERDUE),
		today_link=get_url(BOARD + design_lark_card.TODAY),
	)
	design_lark.send_to_chat(f"design lark reminder {slot}", chat_id, content, tokens)


def _block(designer: dict, now) -> dict:
	"""One designer on the card: counts of all their due tasks and the first few, the late ones first."""
	late, today = designer[design_lark_card.OVERDUE], designer[design_lark_card.TODAY]
	tasks = [
		{
			"sku": task.sku,
			"deadline": get_datetime(task.deadline).strftime("%d/%m/%Y"),
			"days_late": design_lark_card.late_days(task.deadline, now),
		}
		for task in late[: design_lark_card.REMINDER_TASKS]
	]
	tasks += [
		{"sku": task.sku, "deadline": f"hôm nay {get_datetime(task.deadline).strftime('%H:%M')}"}
		for task in today[: design_lark_card.REMINDER_TASKS - len(tasks)]
	]
	return {
		"name": designer["name"],
		design_lark_card.OVERDUE: len(late),
		design_lark_card.TODAY: len(today),
		"tasks": tasks,
	}


def unclaimed_orders(now=None) -> None:
	"""The job of every 15 minutes: tell the Creative Leads of the order tasks nobody claimed in `UNCLAIMED_AFTER`,
	each task once."""
	now = now or now_datetime()
	if now.weekday() not in UNCLAIMED_DAYS or not UNCLAIMED_FROM <= now.time() <= UNCLAIMED_UNTIL:
		return
	# The wait counts from the last time the task came to "Chờ làm": asked for, or back from a designer or a pause.
	waiting = frappe.db.sql(
		f"""select t.name, t.design_store from `tab{TASK}` t
		where t.is_legacy = 0 and t.work_type = 'order' and t.status = %(todo)s and coalesce(t.designer, '') = ''
		and greatest(coalesce(t.requested_at, t.creation), coalesce((select max(e.at) from `tab{EVENT}` e
			where e.parent = t.name and e.parenttype = %(task)s and e.event in %(back)s),
			coalesce(t.requested_at, t.creation))) < %(cutoff)s
		order by t.requested_at asc, t.name asc""",
		{"todo": flow.TODO, "task": TASK, "back": BACK_TO_TODO, "cutoff": now - UNCLAIMED_AFTER},
		as_dict=True,
	)
	leads = {lead: _readable(lead, waiting) for lead in _leads()}
	# A task no lead reads is not claimed: it is told once a lead may read it.
	heard = {task.name for seen in leads.values() for task in seen}
	fresh = set()
	for task in waiting:
		if task.name not in heard:
			continue
		try:
			if _take("unclaimed", task.name, UNCLAIMED_SECONDS):
				fresh.add(task.name)
		except RedisError:
			log_error_without_locals("design reminder: unclaimed orders not counted, cache unreachable")
			return
	for lead, seen in leads.items():
		if mine := [task for task in seen if task.name in fresh]:
			_guarded("unclaimed", _notify_unclaimed, lead, mine)


def _notify_unclaimed(lead: str, mine: list) -> None:
	"""One notice for `lead` with the count of the tasks of the stores they may read, opening the oldest."""
	hours = int(UNCLAIMED_AFTER.total_seconds() // 3600)
	notices.notify_record(TASK, lead, mine[0].name, f"Task trả đơn chưa ai nhận quá {hours} giờ: {len(mine)}")


def _summary(late: int, today: int) -> str:
	"""The words of the bell: counts only."""
	parts = [f"{count} {label}" for count, label in ((late, "quá hạn"), (today, "đến hạn hôm nay")) if count]
	return "Task thiết kế cần làm: " + ", ".join(parts)


def _review_summary(count: int) -> str:
	"""The words of the bell for a lead: a count only."""
	return f"Task thiết kế chờ duyệt quá 24 giờ: {count}"
