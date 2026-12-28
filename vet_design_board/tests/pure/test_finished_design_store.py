"""Whose store a finished design is of (`core.finished_design.of_store`), by pytest."""

import pytest

from vet_design_board.core.finished_design import of_store

SHOP = {"channel_store": "Shop", "partner": 0, "internal": 0}
PARTNER = {"channel_store": "Shop", "partner": 1, "internal": 0}
OWN = {"channel_store": None, "partner": 0, "internal": 1}


@pytest.mark.parametrize(
	("owner", "store", "partners", "told"),
	[
		(SHOP, "shop", False, True),
		(SHOP, "other", False, False),
		(PARTNER, "shop", True, True),
		(PARTNER, "other", False, False),
		(PARTNER | {"internal": 1}, "other", False, False),
		(OWN, "shop", False, True),
		(OWN, "shop", True, False),
		# The task has no store, nobody entered its channel store, or the store is gone: nobody knows whose it is.
		(None, "shop", False, False),
		(None, "shop", True, False),
		(SHOP | {"channel_store": None}, "shop", False, False),
		({}, "shop", False, False),
	],
)
def test_whose_task_may_be_told(owner, store, partners, told):
	assert of_store(owner, store, partners) is told
