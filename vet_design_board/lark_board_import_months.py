"""The months of the Lark import (`lark_board_import`): the months Lark paid written as closed months with Lark's
numbers, and the reconciliation of the dump's points against Lark's own tables and against the imported tasks."""

import json
from dataclasses import asdict
from decimal import Decimal

import frappe
from frappe.utils import cint, flt, getdate, now_datetime

from vet_erp.core import design_points as core_points
from vet_erp.core import lark_board_import as core
from vet_erp.vet_design import design_points
from vet_erp.vet_design.design_board_setup import MONTH, MONTH_WRITE, writing


def _month_rows(ctx: frappe._dict, month: dict) -> list[dict]:
	rows = []
	for row in month["rows"]:
		if user := ctx.maps.designers.get(row["code"]):
			values = {k: float(v) if isinstance(v, Decimal) else v for k, v in row.items() if k != "code"}
			rows.append({"designer": user, **values, "outsourced": int(row["code"] in ctx.outsourced)})
		else:
			ctx.report["months"]["rows_without_user"] += 1
	return rows


def _month_state(designers: list, values: dict) -> tuple:
	"""What a month holds, to tell a changed month from an unchanged one."""
	rows = sorted(
		(
			row.get("designer"),
			row.get("tier") or core_points.NONE,
			*(flt(row.get(f), 6) for f in design_points.DECIMALS),
			*(cint(row.get(f)) for f in design_points.INTS),
		)
		for row in designers
	)
	return (
		tuple(rows),
		flt(values.get("team_excess"), 6),
		values.get("leader") or None,
		cint(values.get("leader_rate")),
		cint(values.get("leader_bonus")),
	)


def months(ctx: frappe._dict) -> None:
	"""The months Lark paid (up to `last_lark_month`) as closed months with Lark's numbers as their snapshot. A month
	is made when missing and changed only while it is Lark's; an ERP month, or one past the fence, is never written."""
	out = ctx.report["months"]
	out.update(written=[], unchanged=[], skipped_erp=[])
	params = json.dumps(asdict(core_points.Params()), default=str)
	for year_month, month in sorted(ctx.lark_months.items()):
		held = frappe.db.get_value(MONTH, year_month, "source")
		if not ctx.last_lark_month or year_month > ctx.last_lark_month or (held and held != "lark"):
			out["skipped_erp"].append(year_month)
			continue
		designers = _month_rows(ctx, month)
		values = {
			"team_excess": float(month["team_excess"]),
			"leader": ctx.maps.designers.get(month["leader_code"] or ""),
			"leader_rate": month["leader_rate"],
			"leader_bonus": month["leader_bonus"],
		}
		doc = frappe.get_doc(MONTH, year_month) if held else None
		if doc and _month_state(doc.designers, doc.as_dict()) == _month_state(designers, values):
			out["unchanged"].append(year_month)
			continue
		closing = {
			"status": "closed",
			"closed_by": frappe.session.user,
			"closed_at": ctx.dumped_at or now_datetime(),
		}
		with writing(MONTH_WRITE):
			if doc:
				doc.update({**values, **closing})
				doc.set("designers", designers)
				doc.save(ignore_permissions=True)
			else:
				frappe.get_doc(
					{
						"doctype": MONTH,
						"year_month": year_month,
						"source": "lark",
						"params_json": params,
						**values,
						**closing,
						"designers": designers,
					}
				).insert(ignore_permissions=True)
		out["written"].append(year_month)


def _per_month(lark: dict, ours: dict, month_of_key) -> dict:
	months = sorted({month_of_key(key) for key in lark})
	return {
		month: core.reconcile(
			{k: v for k, v in lark.items() if month_of_key(k) == month},
			{k: v for k, v in ours.items() if month_of_key(k) == month},
		)
		for month in months
	}


def reconcile(ctx: frappe._dict) -> None:
	"""Legacy rows only: the dump's points by designer code against Lark's daily and month tables and its bonus (the
	partner tables included, as Lark counts them), and the imported tasks against the dump's other rows (through the
	settings' legacy codes)."""
	ours = core.points_by_code(ctx.rows)
	dump_points = core.points_by_code([*ctx.rows, *ctx.partner_rows])
	ours_months = core.by_month(dump_points)
	params = core_points.Params()
	lark_points = {(r["code"], ym): r["points"] for ym, m in ctx.lark_months.items() for r in m["rows"]}
	lark_bonus = {(r["code"], ym): r["bonus_amount"] for ym, m in ctx.lark_months.items() for r in m["rows"]}
	required = {(r["code"], ym): r["required_points"] for ym, m in ctx.lark_months.items() for r in m["rows"]}
	our_bonus = {
		key: core_points.bonus(params, ours_months.get(key, Decimal(0)), owed).amount
		for key, owed in required.items()
	}
	erp: dict = {}
	for designer, day, points in frappe.db.sql(
		"select designer, done_day, points from `tabVET Design Task` where is_legacy = 1 and status = 'done' "
		"and done_day is not null and ifnull(designer, '') != ''"
	):
		if code := ctx.code_of_user.get(designer):
			erp.setdefault((code, getdate(day)), []).append(Decimal(str(points or 0)))
	erp = {key: core_points.day_points(values) for key, values in erp.items()}
	by_day = lambda key: core.month_of(key[1])  # noqa: E731
	by_code_month = lambda key: key[1]  # noqa: E731
	ctx.report["reconciliation"] = {
		"lark_daily": _per_month(ctx.lark_daily, dump_points, by_day),
		"lark_month_points": _per_month(lark_points, ours_months, by_code_month),
		"lark_bonus": _per_month(lark_bonus, our_bonus, by_code_month),
		"imported": _per_month(ours, erp, by_day),
	}
