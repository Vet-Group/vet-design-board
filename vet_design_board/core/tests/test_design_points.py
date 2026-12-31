"""Designers' points and bonus, the Lark formulas in Decimal: workdays, required points, tiers at their boundaries."""

from decimal import Decimal

import pytest

from vet_design_board.core import design_points as dp

P = dp.Params(points_per_workday=7)  # what a workday owed when Lark paid these examples


def test_task_points_count_a_quantity_below_one_as_one():
	assert dp.task_points("1.5", 2) == Decimal("3.0")
	assert dp.task_points(Decimal("1.5"), 0) == Decimal("1.5")
	assert dp.task_points(2, "0.5") == Decimal("2")


def test_a_days_points_are_rounded_to_the_cent_half_up():
	assert dp.day_points(["0.333", "0.333"]) == Decimal("0.67")
	assert dp.day_points(["0.125"]) == Decimal("0.13")
	assert dp.day_points([]) == Decimal("0.00")


def test_a_float_is_refused():
	with pytest.raises(TypeError):
		dp.task_points(1.5, 1)
	with pytest.raises(TypeError):
		dp.day_points([0.1])
	with pytest.raises(TypeError):
		dp.bonus(P, 180.0, 154)


def test_sundays_and_workdays():
	assert dp.sundays(2026, 2) == 4  # 1 February 2026 is a Sunday
	assert dp.workdays(2026, 2) == 24
	assert dp.sundays(2026, 11) == 5  # November 2026: 30 days from a Sunday
	assert dp.sundays(2026, 6) == 4  # June 2026: 30 days from a Monday
	assert dp.sundays(2026, 8) == 5  # August 2026: 31 days from a Saturday


def test_a_saturday_counts_half_a_workday_from_november_2026():
	# The standard workdays of the HR Base for November 2026 to February 2027: 23, 25, 23.5 and 22.
	assert [dp.saturdays(y, m) for y, m in ((2026, 11), (2026, 12), (2027, 1), (2027, 2))] == [4, 4, 5, 4]
	assert dp.saturdays(2026, 8) == 5  # 31 days from a Saturday
	assert dp.workdays(2026, 10) == 27  # before the change a Saturday is a full day
	assert dp.workdays(2026, 11) == 23
	assert dp.workdays(2026, 12) == 25
	assert dp.workdays(2027, 1) == Decimal("23.5")
	assert dp.workdays(2027, 2) == 22
	assert dp.required(P, dp.workdays(2026, 11), 1) == Decimal("154.0")


def test_required_points():
	assert dp.required(P, 24, 3) == 154  # leave counts up to two days
	assert dp.required(P, 24, 1) == 161
	assert dp.required(P, 24, 3, override_workdays=20) == 126
	assert dp.required(P, 24, 3, override_workdays=20, override_required="100") == 100
	assert dp.required(P, 24, 3, override_required=0) == 0  # a hand-set 0 is kept, not read as "not set"
	assert dp.required(P, 24, 0, override_workdays=0) == 0


def test_a_half_saturday_owes_its_own_points():
	now = dp.Params()
	assert (dp.workdays(2026, 12), dp.half_saturdays(2026, 12)) == (25, 4)
	# 23 days from Monday to Friday at 7.5 and 4 Saturdays at 4; a leave day takes 7.5 off.
	assert dp.required(now, 25, 0, half_saturdays=4) == Decimal("188.5")
	assert dp.required(now, 25, 1, half_saturdays=4) == Decimal("181")
	assert dp.required(now, dp.workdays(2027, 1), 0, half_saturdays=dp.half_saturdays(2027, 1)) == Decimal(
		"177.5"
	)
	assert dp.half_saturdays(2026, 10) == 0  # a Saturday was a full day
	# Workdays set by hand all owe the points of a workday.
	assert dp.required(now, 25, 0, half_saturdays=4, override_workdays=10) == 75
	assert dp.required(now, 25, 0, half_saturdays=4, override_workdays=0) == 0


def test_amounts_round_half_up_to_the_dong():
	odd = dp.Params(rates=((45001, 1), (46000, 1), (47000, 1)), leader_rates=(15001, 17000))
	assert dp.bonus(odd, "5.5", 5).amount == 22501  # 0.5 x 45001 = 22500.5
	assert dp.leader_bonus(odd, "0.5") == (15001, 7501)  # 0.5 x 15001 = 7500.5


@pytest.mark.parametrize(
	("points", "owed", "tier", "amount"),
	[
		("180", 154, "tier2", 1375400),
		("170", 154, "tier1", 792000),
		("161.7", 147, "tier1", 727650),  # ratio exactly 0.10
		("161.69", 147, "none", 0),
		("177.1", 154, "tier1", 1143450),  # ratio exactly 0.15
		("177.11", 154, "tier2", 1222519),
		("175", 140, "tier2", 1851500),  # ratio exactly 0.25
		("175.01", 140, "tier3", 1974564),
	],
)
def test_bonus_tiers_and_amounts(points, owed, tier, amount):
	result = dp.bonus(P, points, owed)
	assert (result.tier, result.amount) == (tier, amount)


def test_bonus_parts():
	result = dp.bonus(P, "180", 154)
	assert result.excess == result.bonus_points == Decimal("26")
	assert result.ratio.quantize(Decimal("0.0001")) == Decimal("0.1688")
	below = dp.bonus(P, "161.69", 147)
	assert below.excess == Decimal("14.69") and below.bonus_points == 0


def test_no_excess_and_no_requirement_mean_no_bonus():
	assert dp.bonus(P, "100", 154) == dp.Bonus(Decimal(0), Decimal(0), "none", Decimal(0), 0)
	assert dp.bonus(P, "50", 0).tier == "none"


def test_leader_bonus():
	assert dp.leader_bonus(P, "120") == (17000, 2040000)
	assert dp.leader_bonus(P, "100") == (17000, 1700000)
	assert dp.leader_bonus(P, "99.5") == (15000, 1492500)
	assert dp.leader_bonus(P, 0) == (0, 0)
	assert dp.leader_bonus(P, "-3") == (0, 0)


def test_the_points_of_an_order_task_stay_with_the_designer_who_first_handed_it_in():
	assert dp.points_owner("order", "b", "a") == "a"
	assert dp.points_owner("order", "b", None) == "b"
	assert dp.points_owner("order", "b", "") == "b"
	# Any other task is paid to its last designer, as after a reassignment before its approval.
	assert dp.points_owner("design", "b", "a") == "b"
	assert dp.points_owner("video", "b", "a") == "b"
