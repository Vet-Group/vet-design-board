"""The board's fields on VET Design Request are the ones vet_erp ships at the erp release the board is tested against,
so the Custom Fields that replace them keep their columns as they are."""

import importlib.util
import json
from pathlib import Path

import pytest

from vet_design_board.core.request_fields import FIELDNAMES, FIELDS

VET_ERP = Path(importlib.util.find_spec("vet_erp").submodule_search_locations[0])
REQUEST_JSON = VET_ERP / "vet_design" / "doctype" / "vet_design_request" / "vet_design_request.json"


def test_the_fields_match_vet_erps_while_it_ships_them():
	doctype = json.loads(REQUEST_JSON.read_text(encoding="utf-8"))
	shipped = {field["fieldname"]: field for field in doctype["fields"] if field["fieldname"] in FIELDNAMES}
	if not shipped:
		pytest.skip("vet_erp no longer ships the fields: the Custom Fields are their only definition")
	assert set(shipped) == set(FIELDNAMES)
	for field in FIELDS:
		ours = {key: value for key, value in field.items() if key not in ("description", "insert_after")}
		theirs = {key: value for key, value in shipped[field["fieldname"]].items() if key != "description"}
		assert ours == theirs
	order = doctype["field_order"]
	assert [field["insert_after"] for field in FIELDS] == [
		order[order.index(name) - 1] for name in FIELDNAMES
	]
