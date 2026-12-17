"""What the grid view of the board asks of the server: how its rows sort, which group a row falls in, and what the
bar at the bottom and a group's header add up over every row the filters match.

A row is what the board reads for the grid, with the names `design_board` put beside it for the column that needs them
(`designer_name`, `requested_by_name`, `category_name`, `store_label`, `sales`, `status_since`). The columns, their
words and the order of a name are those the grid shows (`board-grid.tsx`: `GRID_COLUMN_IDS`, `groupOf`).

Pure functions, no Frappe.
"""

import unicodedata
from datetime import datetime

from vet_design_board.core import design_points
from vet_design_board.core import design_task_flow as flow

# The columns the grid sorts by: the ids of its columns.
SORTS = (
	"sku",
	"theme",
	"status",
	"designer",
	"deadline",
	"priority",
	"design_store",
	"work_type",
	"category",
	"product",
	"quantity",
	"requested_by",
	"requested_at",
	"done_day",
	"status_since",
	"rounds_count",
	"sales",
	"points",
)
# The order of a designer's queue, which is no column: the tasks waiting for review after the rest, each part by deadline, a
# task with no deadline last in it. `design_board.rows` and the grid take it as a sort; the grid's `SORTS` stay its columns.
QUEUE = "queue"
GROUPS = ("status", "designer", "design_store", "category", "priority", "work_type")
# Where each status stands: the order of the board's columns, then the void tasks.
STATUS_RANK = ("todo", "in_progress", "submitted", "returned", "done", "paused", "void")
# The words of a work type, as the grid shows them (`DESIGN_WORK_TYPE_LABEL`).
WORK_TYPE_WORD = {"design": "Thiết kế", "video": "Video", "order": "Trả đơn"}
DONE = "done"

# The marks that make another letter of the Vietnamese alphabet (breve, circumflex, horn) and those that only give the tone.
_LETTER_MARKS = {"\N{COMBINING BREVE}": 1, "\N{COMBINING CIRCUMFLEX ACCENT}": 2, "\N{COMBINING HORN}": 3}
_STROKE = "\N{LATIN SMALL LETTER D WITH STROKE}"


def collate(text: str) -> tuple:
	"""How a name sorts as Vietnamese is read: a letter with a breve, circumflex, horn or stroke after the plain one (D with
	a stroke after D, not after Z), the tone marks only between names that are otherwise the same, and a number by its
	size. Close to the browser's `localeCompare("vi", { numeric: true })`, which the grid used before its rows were
	sorted here."""
	units: list[list] = []  # [kind, value, variant]: marks and spaces, then numbers, then letters
	tones = []
	for char in unicodedata.normalize("NFD", text.casefold()):
		if char in _LETTER_MARKS and units and units[-1][0] == 2:
			units[-1][2] = _LETTER_MARKS[char]
		elif unicodedata.combining(char):
			tones.append((len(units), char))
		elif char.isdigit():
			if units and units[-1][0] == 1:
				units[-1][1] = units[-1][1] * 10 + int(char)
			else:
				units.append([1, int(char), 0])
		elif char.isalpha():
			units.append([2, "d" if char == _STROKE else char, 1 if char == _STROKE else 0])
		else:
			units.append([0, char, 0])
	return tuple(map(tuple, units)), tuple(tones)


def _text(value) -> tuple | None:
	return collate(str(value)) if value not in (None, "") else None


def _name(row: dict, field: str) -> tuple | None:
	return _text(row.get(f"{field}_name") or row.get(field))


# What a row sorts by in each column; None where the row has nothing in it, and it then comes last whichever way the
# column is sorted.
_KEYS = {
	"sku": lambda row: _text(row.get("sku")),
	"theme": lambda row: _text(row.get("theme")),
	"status": lambda row: (
		STATUS_RANK.index(column_of(row)) if column_of(row) in STATUS_RANK else len(STATUS_RANK)
	),
	"designer": lambda row: _name(row, "designer"),
	"deadline": lambda row: row.get("deadline"),
	"priority": lambda row: row.get("priority") or 0,
	"design_store": lambda row: _text(row.get("store_label") or row.get("design_store")),
	"work_type": lambda row: collate(WORK_TYPE_WORD.get(kind := row.get("work_type") or "", kind)),
	"category": lambda row: _text(row.get("category_name")),
	"product": lambda row: _text(row.get("product")),
	"quantity": lambda row: row.get("quantity"),
	"requested_by": lambda row: _name(row, "requested_by"),
	"requested_at": lambda row: row.get("requested_at"),
	"done_day": lambda row: row.get("done_day"),
	"status_since": lambda row: row.get("status_since"),
	"rounds_count": lambda row: row.get("rounds_count") or 0,
	"sales": lambda row: row.get("sales") or 0,
	# The points count once the task is done.
	"points": lambda row: row.get("points") if row["status"] == DONE else None,
	QUEUE: lambda row: (
		row["status"] == "submitted",
		row.get("deadline") is None,
		row.get("deadline") or datetime.min,
	),
}


def parse_sort(text) -> tuple[str, bool] | None:
	"""(column, descending) of a sort as the address writes it ("points desc", "sku asc", "sku"), or None for none or a
	column the grid does not have."""
	column, _space, direction = str(text or "").strip().partition(" ")
	if column not in (*SORTS, QUEUE) or direction.strip().lower() not in ("", "asc", "desc"):
		return None
	return column, direction.strip().lower() == "desc"


def ordered(rows: list[dict], order: tuple[str, bool] | None) -> list[dict]:
	"""`rows` sorted by `order`; rows with the same value keep the order they came in, and rows with none come last."""
	if order is None:
		return list(rows)
	column, descending = order
	keys = [(_KEYS[column](row), row) for row in rows]
	found = sorted(
		(pair for pair in keys if pair[0] is not None), key=lambda pair: pair[0], reverse=descending
	)
	return [row for _key, row in found] + [row for key, row in keys if key is None]


def column_of(row: dict) -> str:
	"""The column of the board `row` stands in (`design_task_flow.column_of`): its status, but "returned" for a done task
	with a fix asked."""
	return flow.column_of(row["status"], row.get("fix_requested"))


def group_key(group: str, row: dict) -> str:
	"""The key of the group `row` falls in; a task with nobody, no store or no category falls in the group "" . A group
	by status is by column."""
	value = column_of(row) if group == "status" else row.get(group)
	return "" if value in (None, "") else str(value)


def owner_of(row: dict) -> str | None:
	"""Who the points of `row` are paid to (`design_points.points_owner`): the grid lists an order task whose fix was given
	to another designer under that one, and sums its points by its owner."""
	return design_points.points_owner(row.get("work_type"), row.get("designer"), row.get("first_designer"))


def credited(row: dict, narrowed: bool) -> bool:
	"""Whether the points of done `row` are summed. Under a filter on a designer (`narrowed`) a task listed under its current
	designer, who is not its owner, adds none: they are another designer's. The owner's own filter does not list the
	task, so the points screen is the book of pay."""
	return not narrowed or owner_of(row) == row.get("designer")


def totals(rows: list[dict], group: str | None, sold: dict[str, int] | None, narrowed: bool = False) -> dict:
	"""What the grid adds up over `rows`: the rounds, the points of the done tasks and, when `sold` (orders by SKU) is
	given, the orders, where a SKU that several tasks share counts once. With `group`, each group's tasks and points of
	done tasks, labelled with the name beside its key where the row has one."""
	points = lambda found: sum(  # noqa: E731
		(row.get("points") or 0) for row in found if row["status"] == DONE and credited(row, narrowed)
	)
	sums = {"rounds_count": sum(row.get("rounds_count") or 0 for row in rows), "points": points(rows)}
	if sold is not None:
		sums["sales"] = sum(sold.get(sku, 0) for sku in {row["sku"] for row in rows if row.get("sku")})
	groups = None
	if group:
		found: dict[str, list[dict]] = {}
		for row in rows:
			found.setdefault(group_key(group, row), []).append(row)
		# A group by designer lists a task under its current designer and adds its points to its owner's group, which
		# stands (with no task of its own) when the owner has no other task here.
		owned: dict[str, float] | None = None
		if group == "designer":
			owned = {}
			for row in rows:
				if row["status"] == DONE:
					owner = owner_of(row) or ""
					owned[owner] = owned.get(owner, 0) + (row.get("points") or 0)
			for owner in owned:
				found.setdefault(owner, [])
		label = {"designer": "designer_name", "category": "category_name"}.get(group)
		groups = [
			{
				"key": key,
				"label": next((row.get(label) for row in found_rows if label and row.get(label)), None),
				"count": len(found_rows),
				"points": points(found_rows) if owned is None else owned.get(key, 0),
			}
			for key, found_rows in found.items()
		]
	return {"total": len(rows), "sums": sums, "groups": groups}
