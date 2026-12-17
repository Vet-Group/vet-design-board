"""What the points screen of the design board reads: a month of the designers' points and bonus
(`vet_design.design_points`), one designer's days and work in it, and the month as a file for HR.

A designer reads their own row and days; a person with `design.points.read` (Creative Lead, HR, System Manager) reads
every row and the leader's bonus, and exports. Nothing here writes but the export's Sensitive Action Log row: bonus
amounts are pay data.

- `month(year_month)`: status, who closed it and when, the rows, the leader block, the number of accepted requests
  nobody scored yet and those requests (`design.points.manage`), and what the person may do now;
- `designer_month(year_month, designer)`: the designer's points per day, the tasks and requests they come from, and
  how many submissions their tasks took (`core.design_task_flow.approval_bucket`);
- `export_month(year_month)`: the table and the leader block as CSV.
"""

import csv
import io
from collections import Counter
from decimal import Decimal

import frappe
from frappe import _
from frappe.utils import getdate
from vet_erp.contract import access
from vet_erp.contract.access import UNSCOPED, log_sensitive_action, store_scope
from vet_erp.contract.screens import csv_text

from vet_design_board import design_points
from vet_design_board.core import design_points as core_points
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import CATEGORY, MONTH, REQUEST, TASK

READ, MANAGE, WORK = "design.points.read", "design.points.manage", "design.task.work"
# The columns of the table, and of the file, with their labels.
COLUMNS = (
	("designer", "Designer"),
	("workdays", "Ngày công"),
	("leave_days", "Ngày nghỉ"),
	("required_points", "Điểm phải đạt"),
	("points", "Điểm"),
	("excess", "Điểm vượt"),
	("ratio", "Tỉ lệ vượt"),
	("tier", "Bậc"),
	("bonus_points", "Điểm thưởng"),
	("bonus_amount", "Tiền thưởng"),
	("outsourced", "Thuê ngoài"),
	("override_workdays", "Ngày công đặt tay"),
	("override_required", "Điểm phải đạt đặt tay"),
)
RATIO = Decimal("0.0001")
BUCKETS = ("first", "few", "many")


def _require_reader() -> bool:
	"""True for a person who reads every designer; False for a designer, who reads their own; anyone else is refused.
	A month holds the work of every store, so a reader limited to some stores reads it no more than anyone else."""
	if access.allows(READ) and store_scope() is UNSCOPED:
		return True
	if access.allows(WORK):
		return False
	raise frappe.PermissionError


def _plain(value):
	return float(value) if isinstance(value, Decimal) else value


@frappe.whitelist()
def month(year_month: str) -> dict:
	everyone = _require_reader()
	data = design_points.compute_month(year_month)
	user = frappe.session.user
	closed = data["status"] == "closed"
	writable = (
		everyone and access.allows(MANAGE) and data["source"] == "erp" and not design_points.fence(year_month)
	)
	out = {
		"year_month": year_month,
		"status": data["status"],
		"source": data["source"],
		"closed_by": data["closed_by"],
		"closed_at": data["closed_at"],
		"rows": [
			{key: _plain(value) for key, value in row.items()}
			for row in data["rows"]
			if everyone or row["designer"] == user
		],
		"can": {
			"set_inputs": writable and not closed,
			"close": writable and not closed and design_points.bounds(year_month)[1] < getdate(),
			"reopen": writable and closed and "System Manager" in frappe.get_roles(),
			"export": everyone,
		},
	}
	if everyone:
		out["leader"] = {
			"leader": data["leader"],
			"team_excess": _plain(data["team_excess"]),
			"rate": data["leader_rate"],
			"bonus": data["leader_bonus"],
		}
	manage = everyone and access.allows(MANAGE)
	unscored = []
	if manage:
		start, end = design_points.times(year_month)
		filters = [
			["status", "=", "Accepted"],
			["decided_at", ">=", start],
			["decided_at", "<", end],
			["category", "is", "not set"],
		]
		out["unscored_requests"] = frappe.db.count(REQUEST, filters)
		# The limit holds the rows to the count whatever is accepted in between; 0 would lift it.
		if out["unscored_requests"]:
			unscored = frappe.get_all(
				REQUEST,
				filters=filters,
				fields=["name", "order", "design", "decided_at", "designer"],
				order_by="decided_at asc, name asc",
				limit=out["unscored_requests"],
			)
	people = {row["designer"] for row in out["rows"]} | {data["closed_by"]} | {r.designer for r in unscored}
	if everyone:
		people.add(data["leader"])
	people.discard(None)
	out["names"] = dict(
		frappe.get_all(
			"User",
			filters={"name": ["in", sorted(people) or [""]]},
			fields=["name", "full_name"],
			as_list=True,
		)
	)
	if manage:
		out["unscored_rows"] = [
			{
				"name": r.name,
				"order": r.order,
				"design": r.design,
				"day": getdate(r.decided_at),
				"designer": r.designer,
				"designer_name": out["names"].get(r.designer),
			}
			for r in unscored
		]
	return out


@frappe.whitelist()
def designer_month(year_month: str, designer: str) -> dict:
	everyone = _require_reader()
	if not everyone and designer != frappe.session.user:
		raise frappe.PermissionError
	first, last = design_points.bounds(year_month)
	start, end = design_points.times(year_month)
	tasks = frappe.get_all(
		TASK,
		filters={"status": flow.DONE, "done_day": ["between", [first, last]]},
		or_filters={"designer": designer, "first_designer": designer},
		fields=[
			"name",
			"sku",
			"category",
			"points",
			"done_day",
			"rounds_count",
			"is_legacy",
			"work_type",
			"designer",
			"first_designer",
		],
		order_by="done_day asc, sku asc",
	)
	# The points of an order task stay with the designer who first handed it in (`core.points_owner`).
	tasks = [
		t for t in tasks if core_points.points_owner(t.work_type, t.designer, t.first_designer) == designer
	]
	requests = frappe.get_all(
		REQUEST,
		filters=[
			["status", "=", "Accepted"],
			["designer", "=", designer],
			["decided_at", ">=", start],
			["decided_at", "<", end],
			["points", ">", 0],
		],
		fields=["name", "design", "category", "points", "decided_at"],
		order_by="decided_at asc",
	)
	used = {row.category for row in (*tasks, *requests) if row.category}
	names = dict(
		frappe.get_all(
			CATEGORY, filters={"name": ["in", sorted(used)]}, fields=["name", "category_name"], as_list=True
		)
	)
	# Rows taken over from Lark kept no rounds. A recalled round counts like a withdrawn one, on purpose: recalling a
	# round to dodge a return must not pay.
	quality = Counter(
		flow.approval_bucket(t.rounds_count) for t in tasks if not t.is_legacy and t.rounds_count
	)
	return {
		"days": [
			{"day": day, "points": float(points)}
			for _who, day, points in design_points.points_by_day(year_month, designer)
		],
		"tasks": [
			{
				"name": t.name,
				"sku": t.sku,
				"work_type": t.work_type,
				"category": t.category,
				"category_name": names.get(t.category),
				"points": t.points,
				"day": t.done_day,
				"rounds": t.rounds_count,
				"is_legacy": t.is_legacy,
			}
			for t in tasks
		],
		"requests": [
			{
				"name": r.name,
				"design": r.design,
				"category": r.category,
				"category_name": names.get(r.category),
				"points": r.points,
				"day": getdate(r.decided_at),
			}
			for r in requests
		],
		"quality": {bucket: quality.get(bucket, 0) for bucket in BUCKETS},
	}


def _cell(field: str, value):
	if isinstance(value, Decimal):
		return str(value.quantize(RATIO) if field == "ratio" else value)
	return value if isinstance(value, int) else csv_text(value)


@frappe.whitelist(methods=["GET"])
def export_month(year_month: str) -> None:
	"""The month's table and leader block as a CSV file (UTF-8 with a byte order mark, so a spreadsheet reads the
	Vietnamese); a cell a spreadsheet would run as a formula is quoted."""
	access.require(READ)
	# A GET that writes the log row of the export: a page of another site that opens this URL is refused, so the log
	# records only exports the person asked for. A browser says where the request came from; one that does not passes.
	if frappe.request and frappe.get_request_header("Sec-Fetch-Site") not in (None, "same-origin", "none"):
		raise frappe.PermissionError
	design_points.require_every_store()
	data = design_points.compute_month(year_month)
	out = io.StringIO()
	writer = csv.writer(out)
	writer.writerow([_(label) for _field, label in COLUMNS])
	for row in data["rows"]:
		writer.writerow([_cell(field, row[field]) for field, _label in COLUMNS])
	writer.writerow([])
	for label, field, value in (
		("Trưởng nhóm", "leader", data["leader"] or ""),
		("Điểm vượt của nhóm", "team_excess", data["team_excess"]),
		("Đơn giá trưởng nhóm", "leader_rate", data["leader_rate"]),
		("Thưởng trưởng nhóm", "leader_bonus", data["leader_bonus"]),
	):
		writer.writerow([_(label), _cell(field, value)])
	log_sensitive_action("design_points_exported", f"{MONTH}/{year_month}", f"{len(data['rows'])} rows")
	frappe.local.flags.commit = True  # Frappe rolls a GET back, and the log row of the export with it
	frappe.local.response.update(
		{
			"type": "download",
			"filename": f"diem-thiet-ke-{year_month}.csv",
			"filecontent": out.getvalue().encode("utf-8-sig"),
			"content_type": "text/csv",
		}
	)
