"""The reminder of a designer's due work: at 09:00 and 14:00 on a weekday and at 09:00 on a Saturday (site time), each
designer with open tasks that are past their deadline or due today gets one notice in the bell of the ERP and one card
in their own Lark (`design_lark.send_to_user`). Never on a Sunday; a designer with nothing due gets nothing.

- `slot_of` says whether a moment is one of the slots, and names it. The cron entries of hooks.py fire at the slots; the
  job asks again, so a mistaken entry or a late run sends nothing off the slots.
- `due_tasks` reads the tasks: not done, voided or paused (the board's own definition of late, `flow.is_overdue`), not
  taken over from Lark, given to a designer, with a deadline before the end of today.
- A designer is reminded once per slot: `_claim` takes the slot of the designer in the cache before anything is sent,
  so a retry or a second run of the same slot sends nothing more. shortcut: a flushed cache within the day can repeat a
  reminder; move the claim to a table if that ever matters.
- The card holds the SKU, the deadline and a link to the board, nothing a person typed (`design_lark_card.reminder`).
  The kill switch and the egress rules are those of every Lark card (`design_lark`); the bell is the ERP's own.
  A designer who fails is logged by the slot and the class of the error and never stops the next one.
"""

from datetime import timedelta

import frappe
from frappe.utils import get_datetime, get_url, now_datetime
from redis.exceptions import RedisError
from rq.timeouts import JobTimeoutException

from vet_erp.core import design_lark_card
from vet_erp.core import design_task_flow as flow
from vet_erp.error_log import log_error_without_locals, traceback_without_message
from vet_erp.vet_design import design_lark
from vet_erp.vet_design.design_board_setup import TASK
from vet_erp.vet_workspace import notifications

# Weekday (Monday 0) -> the hours of the day it reminds at.
SLOT_HOURS = {0: (9, 14), 1: (9, 14), 2: (9, 14), 3: (9, 14), 4: (9, 14), 5: (9,)}
CLAIM_PREFIX = "design_reminder:"
CLAIM_SECONDS = 24 * 60 * 60
BOARD = "/workspace/design/board?mine=1&due="


def slot_of(now) -> str | None:
	"""The name of the slot `now` falls in (its day and hour), or None off the slots."""
	return now.strftime("%Y-%m-%d-%H") if now.hour in SLOT_HOURS.get(now.weekday(), ()) else None


def due_tasks(now) -> dict[str, dict[str, list]]:
	"""Per designer, their open tasks `OVERDUE` (past the deadline now) and `TODAY` (the deadline is later today), the
	earliest deadline first."""
	end_of_today = get_datetime(now.date()) + timedelta(days=1)
	rows = frappe.get_all(
		TASK,
		filters=[
			["is_legacy", "=", 0],
			["designer", "is", "set"],
			["deadline", "is", "set"],
			["deadline", "<", end_of_today],
			["status", "not in", list(flow.NOT_ACTIVE)],
		],
		fields=["name", "sku", "designer", "deadline", "status"],
		order_by="deadline asc, name asc",
	)
	found: dict[str, dict[str, list]] = {}
	for row in rows:
		kind = (
			design_lark_card.OVERDUE
			if flow.is_overdue(row.deadline, row.status, now)
			else design_lark_card.TODAY
		)
		found.setdefault(row.designer, {design_lark_card.OVERDUE: [], design_lark_card.TODAY: []})[
			kind
		].append(row)
	return found


def run(now=None) -> None:
	"""The job: on a slot, remind each designer who has work due. A designer who fails is logged and never stops the
	next one; the bot's token is asked once for the run."""
	now = now or now_datetime()
	slot = slot_of(now)
	if not slot:
		return
	tokens: dict = {}
	for designer, found in due_tasks(now).items():
		try:
			_remind(designer, found, now, slot, tokens)
		except JobTimeoutException:
			raise  # the job stops, it is not one more failed designer
		except Exception as e:
			# The frames and the class, the message only when the app wrote it: a library error may quote a request.
			log_error_without_locals(
				f"design reminder {slot} not sent: {type(e).__name__}", trace=traceback_without_message(e)
			)


def _claim(slot: str, designer: str) -> bool:
	"""True for the first call of a slot for a designer, False for every later one; False too when the cache cannot say."""
	key = frappe.cache.make_key(f"{CLAIM_PREFIX}{slot}:{designer}")
	try:
		# `key` comes from `make_key`: the site's own; set_value has no NX option.
		return bool(frappe.cache.set(name=key, value=1, nx=True, ex=CLAIM_SECONDS))  # nosemgrep
	except RedisError:
		log_error_without_locals("design reminder: claim not taken, cache unreachable")
		return False


def _remind(designer: str, found: dict, now, slot: str, tokens: dict) -> None:
	user = frappe.db.get_value("User", designer, ["enabled", "email"], as_dict=True)
	if not user or not user.enabled or not _claim(slot, designer):
		return
	late, today = found[design_lark_card.OVERDUE], found[design_lark_card.TODAY]
	notifications.notify_design_task(designer, (late or today)[0].name, _summary(len(late), len(today)))
	if not user.email:
		return
	rows = design_lark_card.DIGEST_ROWS
	content = design_lark_card.reminder(
		sections={
			design_lark_card.OVERDUE: (
				[
					{
						"sku": task.sku,
						"deadline": get_datetime(task.deadline).strftime("%d/%m/%Y"),
						"days_late": design_lark_card.late_days(task.deadline, now),
					}
					for task in late[:rows]
				],
				len(late),
			),
			design_lark_card.TODAY: (
				[
					{"sku": task.sku, "deadline": f"hôm nay {get_datetime(task.deadline).strftime('%H:%M')}"}
					for task in today[:rows]
				],
				len(today),
			),
		},
		overdue_link=get_url(BOARD + "overdue"),
		today_link=get_url(BOARD + "today"),
	)
	design_lark.send_to_user(f"design lark reminder {slot}", user.email, content, tokens)


def _summary(late: int, today: int) -> str:
	"""The words of the bell: counts only."""
	parts = [f"{count} {label}" for count, label in ((late, "quá hạn"), (today, "đến hạn hôm nay")) if count]
	return "Task thiết kế cần làm: " + ", ".join(parts)
