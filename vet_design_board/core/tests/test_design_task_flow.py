"""The moves of a design task: every action from every status, resume, reasons, approval buckets, overdue."""

from datetime import datetime, timedelta

import pytest

from vet_design_board.core import design_task_flow as flow

ALLOWED = {
	"assign": {"todo", "in_progress", "returned", "paused", "done"},
	"update": {"todo", "paused"},
	"claim": {"todo"},
	"unclaim": {"in_progress"},
	"submit": {"in_progress", "returned"},
	"approve": {"submitted"},
	"return": {"submitted"},
	"recall_submission": {"submitted"},
	"pause": {"todo", "in_progress", "returned"},
	"resume": {"paused"},
	"void": {"todo", "in_progress", "submitted", "returned", "paused"},
	"withdraw": {"todo", "in_progress", "paused"},
	"void_sku": {"done"},
	"withdraw_approval": {"done"},
	"change_category": {"todo", "in_progress", "submitted", "returned", "done", "paused"},
	"lock_points": {"done"},
	"annotate": {"done"},
	"priority": {"todo", "in_progress", "submitted", "returned", "paused"},
	"submit_order": {"in_progress", "returned", "done"},
	"request_fix": {"done"},
	"cancel_fix": {"done"},
}
TARGET = {
	"claim": "in_progress",
	"unclaim": "todo",
	"submit": "submitted",
	"approve": "done",
	"return": "returned",
	"recall_submission": "in_progress",
	"pause": "paused",
	"void": "void",
	"withdraw": "void",
	"submit_order": "done",
	"withdraw_approval": "returned",
}
CASES = [(a, s) for a in ALLOWED for s in flow.STATUSES]


def test_the_table_covers_every_action():
	assert set(ALLOWED) == set(flow.MOVES)


@pytest.mark.parametrize(("action", "status"), CASES)
def test_every_action_from_every_status(action, status):
	if status not in ALLOWED[action]:
		with pytest.raises(flow.FlowError):
			flow.move(action, status, paused_from="in_progress")
	elif action == "resume":
		assert flow.move(action, status, paused_from="returned") == "returned"
	else:
		assert flow.move(action, status) == TARGET.get(action, status)


def test_resume_needs_a_status_a_task_can_be_paused_from():
	with pytest.raises(flow.FlowError):
		flow.move("resume", "paused")
	with pytest.raises(flow.FlowError):
		flow.move("resume", "paused", paused_from="done")


def test_an_unknown_action_is_refused():
	with pytest.raises(flow.FlowError):
		flow.move("publish", "todo")
	assert issubclass(flow.FlowError, ValueError)


@pytest.mark.parametrize("action", sorted(flow.REASON_REQUIRED))
def test_a_required_reason_cannot_be_blank(action):
	assert flow.reason_problem(action, None) == flow.REASON_MISSING
	assert flow.reason_problem(action, "   ") == flow.REASON_MISSING
	assert flow.reason_problem(action, " sai màu ") is None


def test_reasons():
	assert flow.REASON_REQUIRED == {
		"return",
		"pause",
		"void",
		"withdraw",
		"void_sku",
		"change_category",
		"withdraw_approval",
	}
	assert flow.reason_problem("approve", "") is None
	assert flow.reason_problem("approve", "x" * 1001) == flow.REASON_TOO_LONG
	assert flow.reason_problem("return", "x" * 1000) is None


def test_links_problem():
	assert flow.links_problem(None) is None
	assert flow.links_problem(" https://a.test/x \n\nHTTP://b.test") is None
	for bad in ("javascript:alert(1)", "https://a.test\ndata:text/html,x", "a.test"):
		assert flow.links_problem(bad) == flow.LINKS_NOT_WEB


@pytest.mark.parametrize(
	("rounds", "bucket"), [(1, "first"), (2, "few"), (3, "few"), (4, "many"), (9, "many")]
)
def test_approval_bucket(rounds, bucket):
	assert flow.approval_bucket(rounds) == bucket


@pytest.mark.parametrize(
	"text",
	['["<img src=x onerror=alert(1)>"]', "<b>x</b>", "Mẫu <img src=x onerror=alert(1)", "</div", "<!-- x"],
)
def test_has_tag(text):
	assert flow.has_tag(text)


@pytest.mark.parametrize("text", ["Chữ < 5cm, viền > 2mm", "a<3", "<", "x -> y", '["a", "b"]'])
def test_has_no_tag(text):
	assert not flow.has_tag(text)


@pytest.mark.parametrize(
	("text", "kept"),
	[
		("Size S<M", "Size S< M"),
		("A<B và C", "A< B và C"),
		("Mẫu <img src=x onerror=alert(1)", "Mẫu < img src=x onerror=alert(1)"),
		("<b>x</b> S<M </div", "<b>x</b> S< M < /div"),
		("<!-- x", "< !-- x"),
		("<b>x</b>", "<b>x</b>"),
		("Chữ < 5cm, viền > 2mm", "Chữ < 5cm, viền > 2mm"),
	],
)
def test_defused_keeps_the_words_of_a_tag_nothing_closes(text, kept):
	assert flow.defused(text) == kept
	assert not flow.has_tag(kept.rpartition(">")[2])


def test_overdue():
	now = datetime(2026, 12, 5, 10, 0)
	past, future = now - timedelta(minutes=1), now + timedelta(minutes=1)
	assert flow.is_overdue(past, "in_progress", now)
	assert flow.is_overdue(past, "submitted", now)
	assert not flow.is_overdue(future, "in_progress", now)
	assert not flow.is_overdue(now, "in_progress", now)
	assert not flow.is_overdue(None, "todo", now)
	for status in ("done", "void", "paused"):
		assert not flow.is_overdue(past, status, now)


@pytest.mark.parametrize(
	("work_type", "designer", "problem"),
	[
		("design", None, flow.WAITS_FOR_LEAD),
		("design", "", flow.WAITS_FOR_LEAD),
		("design", "me@x", None),
		("design", "other@x", flow.GIVEN_TO_OTHER),
		("order", None, None),
		("order", "me@x", None),
		("order", "other@x", flow.GIVEN_TO_OTHER),
		("video", None, None),
		("video", "me@x", None),
		("video", "other@x", flow.GIVEN_TO_OTHER),
	],
)
def test_claim_problem(work_type, designer, problem):
	assert flow.claim_problem(work_type, designer, "me@x") == problem


def test_due_soon():
	now = datetime(2026, 12, 5, 10, 0)
	assert flow.is_due_soon(now + timedelta(hours=5, minutes=59), "todo", now)
	assert flow.is_due_soon(now + timedelta(hours=6), "in_progress", now)
	assert not flow.is_due_soon(now + timedelta(hours=6, minutes=1), "todo", now)
	assert not flow.is_due_soon(now - timedelta(minutes=1), "todo", now)  # overdue, not urgent
	assert not flow.is_due_soon(None, "todo", now)
	for status in ("done", "void", "paused"):
		assert not flow.is_due_soon(now + timedelta(hours=1), status, now)


def test_a_done_task_with_a_fix_asked_stands_in_returned_and_is_late_or_urgent_like_one():
	now = datetime(2026, 12, 5, 10, 0)
	assert flow.column_of("done", 1) == flow.RETURNED
	for status, fix in (("done", 0), ("done", None), ("todo", 1), ("returned", 0), ("in_progress", 0)):
		assert flow.column_of(status, fix) == status
	column = flow.column_of("done", 1)
	assert flow.is_overdue(now - timedelta(minutes=1), column, now)
	assert flow.is_due_soon(now + timedelta(hours=1), column, now)
	assert flow.FIX_WITHIN == timedelta(hours=24)


def test_column_filters_say_which_tasks_stand_in_a_column():
	assert flow.column_filters("todo") == [["status", "=", "todo"]]
	assert flow.column_filters("todo", True) == [["status", "!=", "todo"]]
	assert flow.column_filters("done") == [["status", "=", "done"], ["fix_requested", "=", 0]]
	assert flow.column_filters("returned") == [flow.or_fix_pending(["status", "=", "returned"])]
	assert flow.column_filters("returned", True) == [["status", "!=", "returned"], ["fix_requested", "=", 0]]
	assert flow.column_filters("done", True) == [[["status", "!=", "done"], "or", ["fix_requested", "=", 1]]]


def test_the_pending_fix_group_is_the_filter_or_a_done_task_with_a_fix():
	cond = ["status", "=", "returned"]
	assert flow.or_fix_pending(cond) == [
		cond,
		"or",
		[["status", "=", "done"], "and", ["fix_requested", "=", 1]],
	]
