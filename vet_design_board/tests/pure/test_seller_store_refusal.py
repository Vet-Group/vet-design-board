"""A person who sees every store but is a Seller of some acts in those alone, and an open role changes the internal
tasks of others only while vet_erp lets the person use the feature in every store."""

from vet_design_board.core.design_refusal import refusal

# Design store (casefolded) -> (internal, channel store). `INT` is the company's own store.
STORES = {"abc": (False, "CH-A"), "xyz": (False, "CH-B"), "int": (True, "CH-INT"), "bare": (False, None)}
ME, OTHER = "me@example.test", "other@example.test"


def refused(store, requested_by=ME, *, limited=None, opens=False, staff=False):
	return refusal(
		limited=limited,
		opens=opens,
		staff=staff,
		stores=STORES,
		store=store,
		requested_by=requested_by,
		user=ME,
	)


def test_a_limited_person_is_refused_every_other_store():
	assert not refused("ABC", limited={"CH-A"})
	assert refused("XYZ", limited={"CH-A"})
	assert refused("ABC", limited=set())


def test_a_store_without_a_channel_store_is_refused_to_a_limited_person_only():
	assert refused("BARE", limited={"CH-A"})
	assert not refused("BARE", limited=None)


def test_a_limited_open_role_never_changes_the_internal_task_of_another():
	assert refused("INT", OTHER, limited={"CH-A", "CH-INT"}, opens=True)
	assert not refused("INT", ME, limited={"CH-A", "CH-INT"}, opens=True)


def test_an_open_role_for_every_store_changes_the_internal_task_of_another():
	assert not refused("INT", OTHER, limited=None, opens=True)
	assert refused("INT", OTHER, limited=None, opens=False)


def test_a_task_of_another_in_an_ordinary_store_is_not_made_internal_by_the_limit():
	assert not refused("ABC", OTHER, limited={"CH-A"})
	assert not refused("ABC", OTHER, limited=None)


def test_an_internal_store_outside_the_limit_is_refused_even_to_its_requester():
	assert refused("INT", ME, limited={"CH-A"})


def test_a_right_held_only_as_staff_is_used_on_the_internal_tasks_of_the_person_alone():
	# The staff check comes first: an open role that sees every store gains nothing over it.
	assert not refused("INT", ME, staff=True, opens=True, limited=None)
	assert refused("INT", OTHER, staff=True, opens=True, limited=None)
	assert refused("ABC", ME, staff=True, opens=True, limited=None)
	assert refused("INT", OTHER, staff=True, opens=True, limited={"CH-INT"})


def test_a_store_that_does_not_exist_is_no_internal_store():
	assert not refused("GONE", OTHER, limited=None)
	assert refused("GONE", ME, staff=True)
	assert refused("GONE", ME, limited={"CH-A"})
