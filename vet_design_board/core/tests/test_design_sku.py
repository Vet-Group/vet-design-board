"""The SKU of a design task: the Lark template, the codes it accepts, the codes that would collide, the store number."""

import pytest

from vet_design_board.core.design_sku import (
	build_sku,
	code_problem,
	design_code,
	legacy_floor,
	next_seq,
	overlap_problem,
)


def test_the_lark_template():
	assert build_sku("MUG", design_code("ABC", 1), personalized=False, video=False) == "MUG-ABC1"
	assert build_sku("MUG", design_code("ABC", 1), personalized=True, video=False) == "MUG-ABC1#"
	assert build_sku("MUG", design_code("ABC", 12), personalized=False, video=True) == "VIDEO-MUG-ABC12"
	assert build_sku("MUG", design_code("AB-C", 7), personalized=False, video=False) == "MUG-AB-C7"


def test_a_design_code_has_no_padding_and_starts_at_one():
	assert design_code("ABC", 61) == "ABC61"
	with pytest.raises(ValueError):
		design_code("ABC", 0)


@pytest.mark.parametrize("code", ["ABC", "AB-C", "A1B", "X-ABC"])
def test_valid_store_codes(code):
	assert code_problem(code, store=True) is None


@pytest.mark.parametrize("code", ["AB1", "ab", "A--B", "-AB", "AB-", "", "A B", "AB#"])
def test_refused_store_codes(code):
	assert code_problem(code, store=True)


@pytest.mark.parametrize("code", ["MUG", "TEE-2", "MUG1", "VIDEOS", "MY-VIDEO"])
def test_valid_product_codes(code):
	assert code_problem(code) is None


@pytest.mark.parametrize("code", ["VIDEO", "VIDEO-MUG", "mug", "MUG-", ""])
def test_refused_product_codes(code):
	assert code_problem(code)


@pytest.mark.parametrize(
	("code", "others"),
	[
		("X-ABC", ["ABC"]),  # suffix: MUG-X + ABC1 and MUG + X-ABC1
		("ABC", ["X-ABC"]),
		("ABC", ["ABC12"]),  # prefix and digits: ABC + 123 and ABC12 + 3
		("ABC", ["X-ABC1"]),  # suffix of a legacy code with digits: MUG-X + ABC12 and MUG + X-ABC12
		("X-ABC", ["ABC1"]),  # MUG + X-ABC12 and MUG-X + ABC12
		("ABC", ["ABC"]),
	],
)
def test_overlapping_codes_are_refused(code, others):
	assert overlap_problem(code, others)


@pytest.mark.parametrize("others", [["XABC"], ["ABCD"], ["", "XYZ"], []])
def test_codes_that_cannot_collide_are_accepted(others):
	assert overlap_problem("ABC", others) is None


def test_the_next_number_passes_both_the_erp_and_lark():
	assert next_seq(3, 61) == 62
	assert next_seq(70, 61) == 71
	assert next_seq(0, 0) == 1


def test_legacy_floor_is_the_highest_number_per_store():
	assert legacy_floor([("ABC", 5), ("ABC", 61), ("XYZ", 0), ("", 9)]) == {"ABC": 61}
