"""Frappe 16.68 sanitizes a text value that holds `<` or `>` even when it is JSON, which breaks the JSON or drops
`<name@example.com>` from it. A text field that keeps JSON must turn the filter off: only the server writes these, and
the texts from Lark are cleaned one by one before they become JSON (`lark_board_import._cleaned`)."""

import json
from pathlib import Path

DOCTYPES = Path(__file__).resolve().parents[2] / "vet_design_board" / "doctype"

JSON_IN_TEXT = {
	"vet_design_month": ("params_json",),
	"vet_design_task": ("brief_shape", "legacy_data"),
	"vet_design_task_round": ("file_check",),
}


def test_text_fields_that_keep_json_are_not_sanitized():
	missing = []
	for doctype, names in JSON_IN_TEXT.items():
		meta = json.loads((DOCTYPES / doctype / f"{doctype}.json").read_text(encoding="utf-8"))
		flags = {field["fieldname"]: field.get("ignore_xss_filter") for field in meta["fields"]}
		missing += [f"{doctype}.{name}" for name in names if flags.get(name) != 1]
	assert missing == []


def test_no_one_writes_these_fields_through_a_role():
	writers = []
	for doctype in JSON_IN_TEXT:
		meta = json.loads((DOCTYPES / doctype / f"{doctype}.json").read_text(encoding="utf-8"))
		writers += [(doctype, p["role"]) for p in meta["permissions"] if p.get("write") or p.get("create")]
	assert writers == []
