"""The throughput of a month: dense days, ISO weeks cut by the month, and the average per elapsed day."""

from datetime import date

from vet_design_board.core import design_lead_stats as stats

DEC = (date(2026, 12, 1), date(2026, 12, 31))  # 2026-12-01 is a Tuesday


def test_the_days_run_to_today_and_a_day_without_a_task_counts_zero():
	out = stats.throughput({date(2026, 12, 1): 2, date(2026, 12, 3): 1}, *DEC, today=date(2026, 12, 4))
	assert [(d["day"], d["n"]) for d in out["days"]] == [
		("2026-12-01", 2),
		("2026-12-02", 0),
		("2026-12-03", 1),
		("2026-12-04", 0),
	]
	assert out["per_day"] == 0.8


def test_a_past_month_shows_every_day_and_a_task_after_today_is_ignored():
	out = stats.throughput({date(2026, 12, 31): 5}, *DEC, today=date(2027, 2, 1))
	assert len(out["days"]) == 31
	assert out["per_day"] == round(5 / 31, 1)
	early = stats.throughput({date(2026, 12, 10): 5}, *DEC, today=date(2026, 12, 4))
	assert sum(d["n"] for d in early["days"]) == 0
	assert early["per_day"] == 0.0


def test_the_weeks_start_on_monday_and_the_month_cuts_the_first_and_last():
	counts = {date(2026, 12, 1): 1, date(2026, 12, 7): 2, date(2026, 12, 8): 4, date(2026, 12, 31): 8}
	weeks = stats.throughput(counts, *DEC, today=date(2027, 1, 5))["weeks"]
	assert [(w["week_start"], w["n"], w["partial"]) for w in weeks] == [
		("2026-11-30", 1, True),
		("2026-12-07", 6, False),
		("2026-12-14", 0, False),
		("2026-12-21", 0, False),
		("2026-12-28", 8, True),
	]


def test_the_running_week_of_the_current_month_is_partial():
	weeks = stats.throughput({}, *DEC, today=date(2026, 12, 10))["weeks"]  # a Thursday
	assert [(w["week_start"], w["partial"]) for w in weeks] == [
		("2026-11-30", True),
		("2026-12-07", True),
	]
	# Today is the Sunday that ends the week: the week is whole.
	weeks = stats.throughput({}, *DEC, today=date(2026, 12, 13))["weeks"]
	assert weeks[-1]["partial"] is False


def test_a_month_that_has_not_begun_has_no_days_and_no_average():
	assert stats.throughput({}, *DEC, today=date(2026, 11, 30)) == {"days": [], "weeks": [], "per_day": None}
