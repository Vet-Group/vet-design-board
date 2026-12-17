"""The free filter of the design board ("Lọc nâng cao"): conditions "field, operator, value" a person adds on top of the
fixed filters, joined by all or any of them. No Frappe here, so a pytest checks it without a site.

`parse` checks what the client sent against an allow-list: a field of `KINDS` (never a hidden one, never one of a higher
permission level), an operator of its kind, and a value of the shape the field takes. Nothing else reaches a query: no
field name, operator or text of the client is ever put in SQL by this module. `conditions` turns the rows into the
conditions `frappe.get_list` reads. A group (`on`, or the rows joined by "any") is a nested list `[a, "or", b]`, which
a plain list of filters cannot hold: `joined` makes it one.
"""

import json
import re
from collections.abc import Callable
from datetime import date, datetime, time, timedelta

from vet_design_board.core import design_task_flow as flow

BAD = "Bộ lọc không hợp lệ."
MAX_ROWS = 8
MAX_TEXT = 100
MAX_LINK = 140
KINDS = {
	"theme": "text",
	"sku": "text",
	"design_store": "pick",
	"designer": "pick",
	"requested_by": "pick",
	"category": "pick",
	"product": "pick",
	"work_type": "pick",
	"status": "pick",
	"priority": "pick",
	"deadline": "date",
	"requested_at": "date",
	"quantity": "number",
	"rounds_count": "number",
	"has_sales": "bool",
	"is_legacy": "bool",
}
OPS = {
	"text": ("contains", "not_contains", "starts_with"),
	"pick": ("is", "is_not"),
	"date": ("before", "after", "on"),
	"number": ("eq", "gt", "lt"),
	"bool": ("yes", "no"),
}
# Fields that may be unset, so that "is empty" and "is not empty" mean something.
EMPTIABLE = frozenset({"theme", "designer", "product", "deadline"})
EMPTY_OPS = ("is_empty", "is_not_empty")
NO_VALUE = frozenset({*EMPTY_OPS, *OPS["bool"]})
CHOICES = {
	"work_type": ("design", "video", "order"),
	"status": flow.STATUSES,
	"priority": tuple(str(level) for level in flow.PRIORITIES),
}
NUMBER = re.compile(r"\d{1,9}")
SIMPLE = {"eq": "=", "gt": ">", "lt": "<"}


def like_escaped(text: str) -> str:
	return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def day_of(value) -> date | None:
	"""The day of a `YYYY-MM-DD` text; the last day there is has no next day to end on."""
	if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
		return None
	try:
		day = date.fromisoformat(value)
	except ValueError:
		return None
	return day if day < date.max else None


def joined(items: list, op: str) -> list:
	"""`[a, op, b, op, c]`: the nested form `frappe.get_list` reads for a group of conditions."""
	out: list = []
	for item in items:
		out += [item] if not out else [op, item]
	return out


def parse(raw) -> tuple[str, list[tuple[str, str, object]]]:
	"""(match, rows) of `{"match": "all" | "any", "rows": [{"field", "op", "value"}]}` (a dict, or a JSON text of it),
	each row `(field, op, value)` with the value in the type its field takes (`None` when the operator takes none).
	`ValueError` (`BAD`) for anything else: an unknown field or operator, a value of another shape, too many rows."""
	if isinstance(raw, str):
		try:
			raw = json.loads(raw)
		except (ValueError, RecursionError):
			raise ValueError(BAD) from None
	if not isinstance(raw, dict) or set(raw) - {"match", "rows"}:
		raise ValueError(BAD)
	match, rows = raw.get("match"), raw.get("rows")
	if match not in ("all", "any") or not isinstance(rows, list) or len(rows) > MAX_ROWS:
		raise ValueError(BAD)
	return match, [_row(row) for row in rows]


def _row(row) -> tuple[str, str, object]:
	if not isinstance(row, dict) or set(row) - {"field", "op", "value"}:
		raise ValueError(BAD)
	field, op = row.get("field"), row.get("op")
	kind = KINDS.get(field) if isinstance(field, str) else None
	if kind is None or not isinstance(op, str):
		raise ValueError(BAD)
	if op not in OPS[kind] and not (op in EMPTY_OPS and field in EMPTIABLE):
		raise ValueError(BAD)
	return field, op, None if op in NO_VALUE else _value(field, kind, row.get("value"))


def _value(field: str, kind: str, value):
	if kind == "date":
		day = day_of(value)
		if day is None:
			raise ValueError(BAD)
		return day
	if not isinstance(value, str):
		raise ValueError(BAD)
	text = value.strip()
	if kind == "number":
		if not NUMBER.fullmatch(text):
			raise ValueError(BAD)
		return int(text)
	if field in CHOICES and text not in CHOICES[field]:
		raise ValueError(BAD)
	if not text or len(text) > (MAX_TEXT if kind == "text" else MAX_LINK):
		raise ValueError(BAD)
	return int(text) if field == "priority" else text


def _start(day: date) -> datetime:
	return datetime.combine(day, time.min)


def _condition(
	field: str, op: str, value, partner: bool, person_of: Callable[[str], str | None]
) -> list[list]:
	"""The filters (all of them must hold) one row stands for."""
	if partner and field == "requested_by":
		# A partner reads no requester: the row matches no task (as the fixed filter does), whatever it says.
		return [[field, "=", "-"]]
	if partner and field == "designer" and value is not None:
		# A partner filters by the key they read; a key that names no designer matches no task, "is not" included.
		value = person_of(value)
		if value is None:
			return [[field, "=", "-"]]
	match op:
		case "contains":
			return [[field, "like", f"%{like_escaped(value)}%"]]
		case "not_contains":
			return [[field, "not like", f"%{like_escaped(value)}%"]]
		case "starts_with":
			return [[field, "like", like_escaped(value) + "%"]]
		case "is" | "eq":
			return flow.column_filters(value) if field == "status" else [[field, "=", value]]
		case "is_not":
			return flow.column_filters(value, True) if field == "status" else [[field, "!=", value]]
		case "gt" | "lt":
			return [[field, SIMPLE[op], value]]
		case "is_empty":
			return [[field, "is", "not set"]]
		case "is_not_empty":
			return [[field, "is", "set"]]
		case "before":
			# A Datetime that is not set reads as the first day there is, so it must be left out by name.
			return [[field, "is", "set"], [field, "<", _start(value)]]
		case "after":
			return [[field, ">=", _start(value + timedelta(days=1))]]
		case "on":
			return [[field, ">=", _start(value)], [field, "<", _start(value + timedelta(days=1))]]
		case "yes":
			return [[field, "=", 1]]
		case _:  # "no": `parse` lets no other operator in
			return [[field, "=", 0]]


def conditions(match: str, rows: list, *, partner: bool, person_of: Callable[[str], str | None]) -> list:
	"""The conditions to add to the other filters of the board (all of them must hold): each a filter
	`[field, operator, value]`, or when the rows are joined by "any" one group `[a, "or", b]`, whose member may be
	`[c, "and", d]`. `person_of` turns the key of a designer a partner reads into the user id (`None`: no designer)."""
	built = [_condition(*row, partner, person_of) for row in rows]
	if match == "any" and len(built) > 1:
		return [joined([part[0] if len(part) == 1 else joined(part, "and") for part in built], "or")]
	return [one for part in built for one in part]
