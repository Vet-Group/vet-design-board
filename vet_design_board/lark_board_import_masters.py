"""The master rows of the Lark import (`lark_board_import`): products, categories, design stores and the designers of
the board settings. Each is matched by its key (product code, category name, Lark store code, designer user) and
made only when missing: once made, a master is the ERP's and is edited in Desk, so a later import never changes it."""

import frappe
from vet_erp.contract.ops import require_disposable_site

from vet_design_board.core import design_sku as core_sku
from vet_design_board.core import lark_board_import as core
from vet_design_board.design_board_setup import CATEGORY, PRODUCT, SETTINGS, STORE

DEV_ROLE = "VET Designer"
REF_LENGTH = 140  # the Data field of a category's supplier reference


def products(ctx: frappe._dict) -> None:
	"""Category product codes and the products of video rows; a code the SKU grammar refuses (`VIDEO` included) is
	reported and left off its category."""
	wanted: dict[str, int] = {}
	for category in ctx.categories_in:
		if category["product_code"]:
			wanted.setdefault(category["product_code"], 0)
	for row in ctx.rows:
		if row["work_type"] == "video" and row.get("product"):
			wanted[row["product"]] = 1
	out = ctx.report["products"] = {"created": 0, "existing": 0, "refused": {}}
	for code in sorted(wanted):
		if problem := core_sku.code_problem(code):
			out["refused"][code] = problem
		elif frappe.db.exists(PRODUCT, code):
			out["existing"] += 1
		else:
			frappe.get_doc(
				{
					"doctype": PRODUCT,
					"product_code": code,
					"label": code,
					"for_video": wanted[code],
					"active": 1,
				}
			).insert(ignore_permissions=True)
			out["created"] += 1


def categories(ctx: frappe._dict) -> None:
	"""One category per Lark name (a second row of the same name is reported and skipped), matched without case as
	the unique index matches it; `ctx.categories` maps every name, in lower case, to its category. Images are not
	copied; a supplier cell longer than a reference field holds a note, not a reference, and is left off (counted)."""
	out = ctx.report["categories"] = {
		"created": 0,
		"existing": 0,
		"duplicates": [],
		"without_product": 0,
		"long_refs": 0,
	}
	known = ctx.categories = {
		name.casefold(): doc
		for doc, name in frappe.get_all(CATEGORY, fields=["name", "category_name"], as_list=True)
	}
	seen: set[str] = set()
	for category in ctx.categories_in:
		name = category["category_name"]
		if name.casefold() in seen:
			out["duplicates"].append(name)
			continue
		seen.add(name.casefold())
		if doc := known.get(name.casefold()):
			out["existing"] += 1
		else:
			code = category["product_code"]
			product = (
				code if code and not core_sku.code_problem(code) and frappe.db.exists(PRODUCT, code) else None
			)
			out["without_product"] += not product
			refs = [r for r in category["supplier_refs"] if len(r["ref"]) <= REF_LENGTH]
			out["long_refs"] += len(category["supplier_refs"]) - len(refs)
			frappe.db.savepoint("design_category")
			try:
				doc = (
					frappe.get_doc(
						{
							"doctype": CATEGORY,
							**{
								k: v
								for k, v in category.items()
								if k not in ("product_code", "product_confirmed", "points")
							},
							"supplier_refs": refs,
							"product": product,
							"product_confirmed": int(bool(product) and category["product_confirmed"]),
							"points": float(category["points"]),
							"active": 1,
						}
					)
					.insert(ignore_permissions=True)
					.name
				)
			except (frappe.DuplicateEntryError, frappe.UniqueValidationError):
				# The unique index ignores accents too: a name that differs from another only in them is that category.
				frappe.db.rollback(save_point="design_category")
				out["duplicates"].append(name)
				known[name.casefold()] = frappe.db.get_value(CATEGORY, {"category_name": name})
				continue
			out["created"] += 1
			known[name.casefold()] = doc


def _known_stores(ctx: frappe._dict) -> None:
	"""Every design store by its Lark code (`legacy_code`, else `store_code`)."""
	ctx.stores = {
		s.legacy_code or s.store_code: s
		for s in frappe.get_all(
			STORE, fields=["name", "store_code", "legacy_code", "status", "floor_at_live"]
		)
		if s.legacy_code or s.store_code
	}


def _overlaps(codes: list[str]) -> list[list[str]]:
	return [
		[a, b]
		for i, a in enumerate(codes)
		for b in codes[i + 1 :]
		if core_sku.overlap_problem(a, [b]) or core_sku.overlap_problem(b, [a])
	]


def held_by(ctx: frappe._dict) -> dict[str, set[str]]:
	"""The tables that hold each store code, from every design and video record, skipped ones included."""
	tables: dict[str, set[str]] = {}
	for row in ctx.numbers:
		if row["store_code"]:
			tables.setdefault(row["store_code"], set()).add(row["legacy_key"].split(":", 1)[0])
	return tables


def partner_codes(ctx: frappe._dict, tables: dict[str, set[str]]) -> tuple[set[str], list[str]]:
	"""(the codes of partner stores, the codes a partner table and a VET table both hold that the config leaves open).
	A code a partner table holds is a partner's store unless the owner gave it to VET (`mixed_stores`: `vet`)."""
	partner_tables = set(ctx.conf.get("partner_tables") or ())
	decided = ctx.conf.get("mixed_stores") or {}
	partner, unsettled = set(), []
	for code, held in tables.items():
		if not held & partner_tables:
			continue
		if held - partner_tables and decided.get(code) not in ("partner", "vet"):
			unsettled.append(code)
		if decided.get(code) != "vet":
			partner.add(code)
	return partner, sorted(unsettled)


def shared_channel_stores(ctx: frappe._dict, partner: set[str]) -> list[str]:
	"""The codes outside `partner` given a channel store (`channel_stores`) that a partner code has: their tasks would
	open to that partner."""
	channels = ctx.conf.get("channel_stores") or {}
	theirs = {channels[code] for code in partner if channels.get(code)}
	return sorted(code for code, channel in channels.items() if code not in partner and channel in theirs)


def stores(ctx: frappe._dict) -> None:
	"""One design store per Lark store code, `legacy` (label: the first store name Lark gave the code). The code is
	kept verbatim; a code the store grammar refuses takes its live code from the config, with the Lark code as
	`legacy_code`. Task rows take their codes from the store table, so every code a row holds is here. A store whose
	code a partner table holds is made a partner store (`partner`); a code that a VET table holds too is reported
	(`partner_and_internal`) for the owner to settle."""
	by_code: dict[str, list[dict]] = {}
	for store in sorted(ctx.stores_in, key=lambda s: s["created_ms"]):
		by_code.setdefault(store["code"], []).append(store)
	tables = held_by(ctx)
	partner_tables = set(ctx.conf.get("partner_tables") or ())
	partner, _unsettled = partner_codes(ctx, tables)
	channels = ctx.conf.get("channel_stores") or {}
	out = ctx.report["stores"] = {
		"created": [],
		"existing": [],
		"live_codes": {},
		"needs_live_code": sorted(ctx.needs_live_code),
		"failing_grammar": [],
		"unmapped": [],
		"unknown_channel_store": [],
		"overlaps": [],
		"names": {code: sorted({s["name"] for s in rows}) for code, rows in by_code.items() if len(rows) > 1},
		"tables": {code: sorted(held) for code, held in sorted(tables.items())},
		"partner": sorted(partner),
		"partner_and_internal": sorted(
			code for code, held in tables.items() if held & partner_tables and held - partner_tables
		),
		"shared_channel_stores": shared_channel_stores(ctx, partner),
	}
	_known_stores(ctx)
	for code in sorted(by_code):
		live = ctx.live_codes.get(code, code)
		if live != code:
			out["failing_grammar"].append(code)
			out["live_codes"][code] = live
		if code in ctx.needs_live_code:
			continue
		channel = channels.get(code)
		if not channel:
			out["unmapped"].append(code)
		elif not frappe.db.exists("VET Channel Store", channel):
			out["unknown_channel_store"].append(code)
			channel = None
		if code in ctx.stores:
			out["existing"].append(code)
			continue
		first = by_code[code][0]
		frappe.get_doc(
			{
				"doctype": STORE,
				"store_code": live,
				"legacy_code": code if live != code else None,
				"label": first["name"],
				"status": "legacy",
				"channel_store": channel,
				"partner": 1 if code in partner else 0,
				"platform": first["platform"],
				"new_task_chat_id": first["new_task_chat_id"],
				"return_chat_id": first["return_chat_id"],
				"default_designer": first["default_designer"],
			}
		).insert(ignore_permissions=True)
		out["created"].append(code)
	_known_stores(ctx)
	out["overlaps"] = _overlaps(sorted({s.store_code for s in ctx.stores.values()} | set(ctx.stores)))


def dev_users(codes: list[str]) -> dict[str, str]:
	"""A made-up ERP user per legacy designer code, for a dev site that holds a Lark dump and no real person."""
	return {code: f"designer-{n:02d}@example.test" for n, code in enumerate(sorted(set(codes)), 1)}


def _make_dev_users(users: list[str]) -> int:
	require_disposable_site()
	made = 0
	for user in users:
		if not frappe.db.exists("User", user):
			frappe.get_doc(
				{
					"doctype": "User",
					"email": user,
					"first_name": user.split("@")[0],
					"send_welcome_email": 0,
					"user_type": "System User",
					"roles": [{"role": DEV_ROLE}],
				}
			).insert(ignore_permissions=True)
			made += 1
	return made


def designers(ctx: frappe._dict) -> None:
	"""The board settings' designer list: each legacy code of the config with its ERP user (outsourced from the
	config). A code without a user is reported with its row count and never made; a user or code the list already
	holds otherwise is reported and left alone."""
	outsourced = set(ctx.conf.get("outsourced") or ())
	out = ctx.report["designers"] = {
		"mapped": len(ctx.maps.designers),
		"added": 0,
		"conflicts": [],
		"unknown_users": ctx.unknown_users,
		"dev_users": _make_dev_users(sorted(set(ctx.maps.designers.values()))) if ctx.dev_users else 0,
	}
	counts: dict[str, int] = {}
	for row in ctx.rows:
		if (code := row.get("legacy_designer_code")) and code not in ctx.maps.designers:
			counts[code] = counts.get(code, 0) + 1
	out["unmapped"] = dict(sorted(counts.items()))
	settings = frappe.get_single(SETTINGS)
	by_user = {row.user: row for row in settings.designers}
	codes = {(row.legacy_code or "").strip() for row in settings.designers} - {""}
	added = False
	for code, user in sorted(ctx.maps.designers.items()):
		row = by_user.get(user)
		if row and (row.legacy_code or "").strip() == code:
			continue
		if row or code in codes:
			out["conflicts"].append(code)
			continue
		settings.append(
			"designers",
			{"user": user, "legacy_code": code, "outsourced": int(code in outsourced), "active": 1},
		)
		codes.add(code)
		added = True
		out["added"] += 1
	if added:
		settings.save(ignore_permissions=True)
	ctx.code_of_user = {
		row.user: (row.legacy_code or "").strip() for row in settings.designers if row.legacy_code
	}
