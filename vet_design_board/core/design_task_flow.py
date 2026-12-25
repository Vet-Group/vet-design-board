"""The states of a design task on the design board and the moves between them.

A store brief starts `todo`; a designer claims it (`in_progress`) and submits it (`submitted`); the seller approves it
(`done`) or returns it with a reason (`returned`, to be submitted again); before that, its designer may recall it
(`in_progress` again). A task can be paused with a reason and resumed
to the state it was paused from, or voided with a reason before it is done. The category changes in every status but
`void`. A done task only takes the moves that keep it done: voiding its SKU, changing its category (it is scored
again), locking its points, a note; or `withdraw_approval`, which takes the approval back with a reason and returns the task to its designer. A task of work type `order` goes from
`in_progress` to `done` at its designer's submit, with no `submitted` state.

Pure functions, no Frappe.
"""

import re
from datetime import datetime, timedelta

TODO, IN_PROGRESS, SUBMITTED, RETURNED, DONE, PAUSED, VOID = (
	"todo",
	"in_progress",
	"submitted",
	"returned",
	"done",
	"paused",
	"void",
)
STATUSES = (TODO, IN_PROGRESS, SUBMITTED, RETURNED, DONE, PAUSED, VOID)

# action -> (statuses it starts from, status it ends in; None keeps the status)
MOVES: dict[str, tuple[frozenset[str], str | None]] = {
	# A done task is given to another designer only for a pending fix of an order task (`design_task.assign` checks it).
	"assign": (frozenset({TODO, IN_PROGRESS, RETURNED, PAUSED, DONE}), None),
	"update": (frozenset({TODO, PAUSED}), None),
	"claim": (frozenset({TODO}), IN_PROGRESS),
	# The designer gives a task back before any round is handed in.
	"unclaim": (frozenset({IN_PROGRESS}), TODO),
	"submit": (frozenset({IN_PROGRESS, RETURNED}), SUBMITTED),
	"approve": (frozenset({SUBMITTED}), DONE),
	"return": (frozenset({SUBMITTED}), RETURNED),
	# The designer takes the round waiting for a decision back to keep working on it; the next submit is a new round.
	"recall_submission": (frozenset({SUBMITTED}), IN_PROGRESS),
	"pause": (frozenset({TODO, IN_PROGRESS, RETURNED}), PAUSED),
	"resume": (frozenset({PAUSED}), None),
	"void": (frozenset({TODO, IN_PROGRESS, SUBMITTED, RETURNED, PAUSED}), VOID),
	# The requester takes a brief back before any round is handed in; a returned task has had one.
	"withdraw": (frozenset({TODO, IN_PROGRESS, PAUSED}), VOID),
	"void_sku": (frozenset({DONE}), None),
	# The approver takes an approval back (the wrong file was approved): the task goes back to its designer.
	"withdraw_approval": (frozenset({DONE}), RETURNED),
	# Before the approval only the category is written; a done task is scored again (`design_points.change_category`).
	"change_category": (frozenset({TODO, IN_PROGRESS, SUBMITTED, RETURNED, DONE, PAUSED}), None),
	"lock_points": (frozenset({DONE}), None),
	"annotate": (frozenset({DONE}), None),
	"priority": (frozenset({TODO, IN_PROGRESS, SUBMITTED, RETURNED, PAUSED}), None),
	# An order task (`design_order`) has no seller to decide: the designer's file is taken in by the submit, which makes
	# the task done; Fulfillment may ask for a fix of a done one, and the designer's next submit is a move from done to done.
	"submit_order": (frozenset({IN_PROGRESS, RETURNED, DONE}), DONE),
	"request_fix": (frozenset({DONE}), None),
	# Fulfillment (or a manager) takes the fix back: the task stays done as it was.
	"cancel_fix": (frozenset({DONE}), None),
}
REASON_REQUIRED = frozenset(
	{"return", "pause", "void", "withdraw", "void_sku", "change_category", "withdraw_approval"}
)
MAX_REASON = 1000
NOT_ACTIVE = frozenset({DONE, VOID, PAUSED})
# How close to its deadline an order task is marked urgent ("Gấp").
URGENT_WITHIN = timedelta(hours=6)
# How long the designer has to fix a file Fulfillment sent back, from the ask (the 24 h a new order task has).
FIX_WITHIN = timedelta(hours=24)
# How soon a task is wanted, stored as a number so that a sort by it puts the urgent ones first.
NORMAL, HIGH, URGENT = 0, 1, 2
PRIORITIES = (NORMAL, HIGH, URGENT)

REASON_MISSING = "Cần ghi lý do."
REASON_TOO_LONG = f"Lý do dài quá {MAX_REASON} ký tự."
LINKS_NOT_WEB = "Link tham khảo phải bắt đầu bằng http:// hoặc https://, mỗi dòng một link."
# The work types any designer may claim while nobody holds them; a general design task is given out by the Creative Lead.
OPEN_QUEUE = frozenset({"order", "video"})
GIVEN_TO_OTHER = "Task đã giao cho người khác."
WAITS_FOR_LEAD = "Task thiết kế chờ Creative Lead giao việc."


class FlowError(ValueError):
	"""An action this flow does not know, or one the task's status does not allow."""


def move(action: str, status: str, paused_from: str | None = None) -> str:
	"""The status a task in `status` ends in after `action`; `paused_from` is where `resume` returns to."""
	if action not in MOVES:
		raise FlowError(f"unknown action {action!r}")
	sources, target = MOVES[action]
	if status not in sources:
		raise FlowError(f"{action} is not allowed from {status!r}")
	if action == "resume":
		if paused_from not in MOVES["pause"][0]:
			raise FlowError(f"cannot resume to {paused_from!r}")
		return paused_from
	return status if target is None else target


def may_move(action: str, status: str, paused_from: str | None = None) -> bool:
	"""Whether `move` takes `action` from there."""
	try:
		move(action, status, paused_from)
	except FlowError:
		return False
	return True


def reason_problem(action: str, reason: str | None) -> str | None:
	"""None when the reason fits the action: required ones are not blank, and none is longer than MAX_REASON."""
	text = (reason or "").strip()
	if action in REASON_REQUIRED and not text:
		return REASON_MISSING
	if len(text) > MAX_REASON:
		return REASON_TOO_LONG
	return None


def links_problem(text: str | None) -> str | None:
	"""None when every line that is not blank is an http(s) link: a link opens from the board, where a `javascript:` or
	`data:` one would run."""
	lines = [line.strip().lower() for line in (text or "").splitlines() if line.strip()]
	return LINKS_NOT_WEB if any(not line.startswith(("http://", "https://")) for line in lines) else None


# Where a browser starts a tag: a `<` before a letter, `/`, `!` or `?`, whether a `>` closes it or not.
TAG_START = re.compile(r"<[a-zA-Z/!?]")


def has_tag(text: str) -> bool:
	"""Whether a browser would read a tag in `text`; a `<` or `>` among words (`< 5cm`) is no tag."""
	return bool(TAG_START.search(text))


def defused(text: str) -> str:
	"""`text` with a space after the `<` of each tag no `>` closes (`S<M` → `S< M`): a browser reads such a tag on to a
	`>` of the page around it, and the sanitizer drops it with the rest of the text."""
	end = text.rfind(">") + 1
	return text[:end] + TAG_START.sub(lambda tag: "< " + tag[0][1], text[end:])


def approval_bucket(rounds: int) -> str:
	"""How many submissions a task took to be approved: `first` (1), `few` (2 or 3), `many` (more)."""
	if rounds <= 1:
		return "first"
	return "few" if rounds <= 3 else "many"


def claim_problem(work_type: str, designer: str | None, user: str) -> str | None:
	"""None when `user` may claim a task of `work_type` that `designer` holds (None or "" for nobody): the one it was
	given to always may; a task nobody holds is an open queue for order and video work only, while a general design task
	waits for the Creative Lead to give it to a designer."""
	if designer == user:
		return None
	if designer:
		return GIVEN_TO_OTHER
	return None if work_type in OPEN_QUEUE else WAITS_FOR_LEAD


def column_of(status: str, fix_requested) -> str:
	"""The column of the board a task stands in: an order task that is done with a fix asked of it waits for its designer
	in "Cần sửa" (`RETURNED`), as open work, while its status stays done and its points stay."""
	return RETURNED if status == DONE and fix_requested else status


def or_fix_pending(cond: list) -> list:
	"""The filter `cond` or a pending fix (done, with a fix asked), as the nested group `frappe.get_list` reads among
	filters joined by "and"."""
	return [cond, "or", [["status", "=", DONE], "and", ["fix_requested", "=", 1]]]


def column_filters(status: str, negate: bool = False) -> list:
	"""The filters (all of them must hold) of the tasks that stand in column `status` of the board, or with `negate` of
	those that do not (`column_of`): a done task with a fix asked is in RETURNED and not in DONE."""
	if status == RETURNED:
		return (
			[["status", "!=", status], ["fix_requested", "=", 0]]
			if negate
			else [or_fix_pending(["status", "=", status])]
		)
	if status == DONE:
		return (
			[[["status", "!=", status], "or", ["fix_requested", "=", 1]]]
			if negate
			else [["status", "=", status], ["fix_requested", "=", 0]]
		)
	return [["status", "!=" if negate else "=", status]]


def is_overdue(deadline: datetime | None, status: str, now: datetime) -> bool:
	"""A task past its deadline that someone still has to work on."""
	return deadline is not None and now > deadline and status not in NOT_ACTIVE


def is_due_soon(deadline: datetime | None, status: str, now: datetime) -> bool:
	"""A task someone still has to work on whose deadline is within `URGENT_WITHIN` and not past yet (a late one is
	overdue, `is_overdue`)."""
	return deadline is not None and now <= deadline <= now + URGENT_WITHIN and status not in NOT_ACTIVE
