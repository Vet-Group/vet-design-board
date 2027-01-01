"""The points and monthly bonus of designers, the formulas of the Lark design Base.

A done task is worth its category's points times its quantity (at least 1), counted on the day it was approved; a
day's points are rounded to 0.01. A designer owes `points_per_workday` for each workday of the month (days that are not
Sundays, a Saturday counting half from November 2026) less their leave, at most `max_leave_days` of it; a half Saturday
owes `points_per_saturday` instead of half a workday's points. Either number can be set by hand for one designer; workdays
set by hand all owe `points_per_workday`, since nobody said which of them are Saturdays. The points
above that are the excess; its ratio to the required points picks a tier, and a tier's rate times its multiplier pays
each excess point, rounded to the dong. The team leader is paid on the excess of the team.

The formulas are Lark's unchanged; only the arithmetic differs: everything is `Decimal`, and a float is refused, so a
ratio of exactly 0.10 is tier 1 here where Lark's doubles saw 0.0999...

Pure functions, no Frappe.
"""

import calendar
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

NONE, TIER1, TIER2, TIER3 = "none", "tier1", "tier2", "tier3"
CENT = Decimal("0.01")
DONG = Decimal("1")

Number = int | str | Decimal


@dataclass(frozen=True)
class Params:
	points_per_workday: Number = Decimal("7.5")
	points_per_saturday: Number = 4  # a Saturday that counts half a workday
	max_leave_days: Number = 2
	tier_min: Number = Decimal("0.10")
	tier1_max: Number = Decimal("0.15")
	tier2_max: Number = Decimal("0.25")
	rates: tuple[tuple[Number, Number], ...] = (
		(45000, Decimal("1.10")),
		(46000, Decimal("1.15")),
		(47000, Decimal("1.20")),
	)  # (rate, multiplier) of tier 1, 2, 3
	leader_threshold: Number = 100
	leader_rates: tuple[Number, Number] = (15000, 17000)  # below the threshold, from it


@dataclass(frozen=True)
class Bonus:
	excess: Decimal
	ratio: Decimal
	tier: str
	bonus_points: Decimal
	amount: int


def dec(value: Number) -> Decimal:
	"""`value` as a Decimal; a float is refused, since it already lost the number it was meant to be."""
	if isinstance(value, Decimal):
		return value
	if isinstance(value, int | str) and not isinstance(value, bool):
		return Decimal(value.strip() if isinstance(value, str) else value)
	raise TypeError(f"expected int, str or Decimal, got {type(value).__name__}")


def task_points(category_points: Number, quantity: Number) -> Decimal:
	return dec(category_points) * max(dec(quantity), DONG)


def day_points(values: Iterable[Number]) -> Decimal:
	"""One day's points: the sum of its task points, rounded to 0.01."""
	return sum((dec(v) for v in values), Decimal(0)).quantize(CENT, ROUND_HALF_UP)


def sundays(year: int, month: int) -> int:
	"""Lark: floor((days in the month + weekday of its first day, Monday 0 to Sunday 6) / 7)."""
	return (calendar.monthrange(year, month)[1] + date(year, month, 1).weekday()) // 7


def saturdays(year: int, month: int) -> int:
	"""floor((days in the month + days from the Sunday before its first day) / 7)."""
	return (calendar.monthrange(year, month)[1] + (date(year, month, 1).weekday() + 1) % 7) // 7


# From November 2026 only Saturday mornings are worked: the HR Base's standard workdays count a Saturday as half a day.
HALF_SATURDAYS_FROM = (2026, 11)


def half_saturdays(year: int, month: int) -> int:
	return saturdays(year, month) if (year, month) >= HALF_SATURDAYS_FROM else 0


def workdays(year: int, month: int) -> Decimal:
	days = Decimal(calendar.monthrange(year, month)[1] - sundays(year, month))
	return days - Decimal(half_saturdays(year, month)) / 2


def required(
	params: Params,
	workdays: Number,
	leave_days: Number,
	*,
	half_saturdays: int = 0,
	override_workdays: Number | None = None,
	override_required: Number | None = None,
) -> Decimal:
	"""The points a designer owes in a month; a hand-set number of required points or workdays wins. `half_saturdays` are
	the Saturdays that `workdays` counts as half a day.

	`override_*` are the hand-set values themselves, None when nobody set one: 0 is a real override. A caller that keeps
	a check box beside the value passes the value when the box is ticked and None otherwise, never the box."""
	if override_required is not None:
		return dec(override_required)
	per_day = dec(params.points_per_workday)
	days = dec(override_workdays if override_workdays is not None else workdays)
	owed = (days - min(dec(leave_days), dec(params.max_leave_days))) * per_day
	if override_workdays is None:
		owed += (dec(params.points_per_saturday) - per_day / 2) * half_saturdays
	return owed


def bonus(params: Params, month_points: Number, required: Number) -> Bonus:
	points, owed = dec(month_points), dec(required)
	excess = max(points - owed, Decimal(0))
	ratio = excess / owed if owed > 0 else Decimal(0)
	if ratio < dec(params.tier_min):
		return Bonus(excess, ratio, NONE, Decimal(0), 0)
	tier = 1 if ratio <= dec(params.tier1_max) else 2 if ratio <= dec(params.tier2_max) else 3
	rate, multiplier = params.rates[tier - 1]
	amount = (excess * dec(rate) * dec(multiplier)).quantize(DONG, ROUND_HALF_UP)
	return Bonus(excess, ratio, f"tier{tier}", excess, int(amount))


def points_owner(work_type: str, designer: str | None, first_designer: str | None) -> str | None:
	"""Who a done task's points belong to: its designer, except for an order task, whose points are written by the first
	hand-in and stay with the designer who made it, whoever answers a later fix (`design_task.assign` of a pending fix)."""
	return (first_designer or designer) if work_type == "order" else designer


def leader_bonus(params: Params, team_excess: Number) -> tuple[int, int]:
	"""(rate, amount) of the team leader for the summed excess of the team's own designers (outsourced ones excluded)."""
	excess = dec(team_excess)
	if excess <= 0:
		return 0, 0
	low, high = params.leader_rates
	rate = dec(low if excess < dec(params.leader_threshold) else high)
	return int(rate), int((excess * rate).quantize(DONG, ROUND_HALF_UP))
