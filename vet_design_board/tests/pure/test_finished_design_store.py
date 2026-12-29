"""Whose store a finished design is of (`core.finished_design.of_store`), by pytest."""

import pytest

from vet_design_board.core.finished_design import of_store, our_channel_stores

SHOP = {"channel_store": "Shop", "partner": 0, "internal": 0}
PARTNER = {"channel_store": "Shop", "partner": 1, "internal": 0}
OWN = {"channel_store": None, "partner": 0, "internal": 1}


@pytest.mark.parametrize(
	("owner", "store", "ours", "told"),
	[
		(SHOP, "shop", True, True),
		(SHOP, "other", True, False),
		(PARTNER, "shop", False, True),
		(PARTNER, "other", True, False),
		(PARTNER | {"internal": 1}, "other", True, False),
		(OWN, "shop", True, True),
		# A partner's, or one no design store names: a partner's whose channel store nobody entered looks like that.
		(OWN, "shop", False, False),
		# A partner's design store names the channel store too: it is the partner's.
		(SHOP, "shop", False, False),
		# The task has no store, nobody entered its channel store, or the store is gone: nobody knows whose it is.
		(None, "shop", True, False),
		(None, "shop", False, False),
		(SHOP | {"channel_store": None}, "shop", True, False),
		(PARTNER | {"channel_store": None}, "shop", True, False),
		({}, "shop", True, False),
	],
)
def test_whose_task_may_be_told(owner, store, ours, told):
	assert of_store(owner, store, ours) is told


@pytest.mark.parametrize(
	("rows", "ours"),
	[
		([SHOP, OWN], {"shop"}),
		([PARTNER], set()),
		([PARTNER, SHOP], set()),
		([SHOP | {"channel_store": "SHOP"}, PARTNER], set()),
		([PARTNER | {"channel_store": None}, OWN | {"channel_store": ""}], set()),
		([OWN | {"channel_store": "Own"}, PARTNER], {"own"}),
	],
)
def test_our_channel_stores_are_those_a_design_store_of_ours_names_and_no_partners(rows, ours):
	assert our_channel_stores(rows) == ours
