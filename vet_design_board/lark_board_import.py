"""The Lark import of the design board: the history of the Lark design Base, read from a dump on disk (never from Lark),
written as read-only legacy rows, with a JSON report.

    bench --site <site> execute vet_design_board.lark_board_import.run --kwargs '{"dump_dir": ..., "config": ...,
        "report_path": ...}'

- A dry-run is the default: the whole run in one transaction, then rolled back. It takes no lock on a store's counter
  (the floors are read and reported, not raised), so the ERP keeps minting while it runs.
- `apply=1` needs `confirm` equal to the site name, the dump's `_meta.json` (`dumped_at` dates the floors, not the
  run), `last_lark_month` in the board settings (the one fence of the import and the ERP's month writes) and, on a
  production site, site config `vet_design_import_allowed`. It is refused on a dump it cannot trust: a table missing
  from `tables` or missing columns, a store name with two codes, a `dumped_at` before a record's last edit or older
  than a dump already applied. Each step commits, so a run that stops resumes where it stopped (the report names the
  failed step), and the counters stay locked only during the floor step.
- `dev_users=1` (a disposable site only) points the designer map at made-up users, `designer-NN@example.test`.
- The config (a JSON file or a dict; `docs/runbooks/design-board.md`): `tables` (table id → role of `core.ROLES`),
  `sleeping`, `partner_tables` (design or video tables of the partners: imported like the others, and the stores
  whose codes they hold are made partner stores), `live_codes`, `channel_stores`, `designers` (legacy code → ERP
  user), `lark_users` (Lark person id → ERP user), `outsourced`, `base_url` and `time_zone`, the Base's zone, in
  which a Lark date is a day. Without them a Lark person is the enabled ERP user of their Lark e-mail, and a designer
  code the user of its designer (`_people`); nobody is ever created.
- Steps: products, categories, designers and stores (`lark_board_import_masters`); store and video tasks with their
  legacy registry rows; order-return tasks; legacy tasks the dump no longer holds (reported, kept); floors, from every
  Lark number, SKU and `VET Design` name; the months Lark paid; reconciliation.
- A task is matched by `legacy_key`: a new one is inserted with its `imported` event; a known one whose points are
  still open and whose Lark values changed is refreshed through `design_task.write` (a field annotated in the ERP is
  kept, and `has_sales` is only ever raised); one whose SKU changed is repointed to a legacy registry row of the new SKU (`sku_changed`), voiding the old
  row when no other task holds it; a SKU this import voided is active again when Lark puts it back (a cleared and
  retyped category empties and refills it), one voided by a person stays void. A known task with no designer or requester gets the one an account was found for
  since (`people`), whatever its points. A known task with no store gets the first one Lark names while its points are
  open; one whose store then changes is a `store_changed` conflict. A row `core.conflicts` names is skipped and reported, and its number still
  raises the floor. A second run on the same dump changes nothing.
- The report holds counts, codes, SKUs and record ids; never a person's name or e-mail.
"""

import json
import time
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

import frappe
from frappe.utils import cint, flt, get_datetime, get_system_timezone, getdate, now_datetime
from vet_erp.contract.ops import require_disposable_site

from vet_design_board import design_sku, design_task
from vet_design_board import lark_board_import_masters as masters
from vet_design_board import lark_board_import_months as import_months
from vet_design_board.core import design_sku as core_sku
from vet_design_board.core import design_task_flow as flow
from vet_design_board.core import lark_board_import as core
from vet_design_board.design_board_setup import (
	CATEGORY,
	IMPORT_FLAG,
	MONTH,
	SETTINGS,
	SKU,
	SKU_WRITE,
	TASK,
	TASK_WRITE,
	writing,
)

# The fields a re-import brings over from Lark onto a known task whose points are still open.
REFRESH = (
	"status",
	"designer",
	"deadline",
	"done_day",
	"points",
	"category",
	"has_sales",
	"amazon_listing",
	"creative_ratio",
	"video_review",
	"legacy_designer_code",
	"customer_confirmation",
	"legacy_data",
	"started_at",
	"done_at",
)
# Who did a task and who asked for it: put on a known task when it has nobody there and the import now finds the
# person's ERP account, whatever its points.
PEOPLE = ("designer", "requested_by")
# The brief Lark wrote for a task: put on a known task the same way, only where the ERP holds nothing, so a value on
# the ERP is never overwritten.
BRIEF = ("request_text", "reference_links", "note")
SKU_CHANGED = "SKU changed in Lark"
SKU_BACK = "SKU is back in Lark"
STALE_DAYS = 14
ROW = "lark_import_row"
# What a row's write reports when it wrote.
WRITTEN = ("imported", "updated", "sku_changed", "people", "brief")


def _commit() -> None:
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- one step of a resumable import


# ---------------------------------------------------------------- reading the dump and the config


def _config(config: str | dict) -> dict:
	data = config if isinstance(config, dict) else json.loads(Path(config).read_text(encoding="utf-8"))
	roles = data.get("tables") or {}
	if not roles or set(roles.values()) - set(core.ROLES):
		raise frappe.ValidationError(f"config.tables must give each table id one of {', '.join(core.ROLES)}")
	# Their numbers count for the floors only through a store role.
	if bad := sorted(t for t in data.get("partner_tables") or () if roles.get(t) not in core.STORE_ROLES):
		raise frappe.ValidationError(
			f"config.partner_tables must be design or video tables: {', '.join(bad)}"
		)
	return data


def _moment(value: str | None, tz: str) -> datetime | None:
	"""`dumped_at` (ISO, with or without an offset) as naive site time."""
	if not value:
		return None
	moment = datetime.fromisoformat(value)
	return moment.astimezone(ZoneInfo(tz)).replace(tzinfo=None) if moment.tzinfo else moment


def _users(mapping: dict, ctx: frappe._dict) -> dict:
	"""The config's map without users the site does not have (counted)."""
	known = {key: user for key, user in (mapping or {}).items() if user and frappe.db.exists("User", user)}
	ctx.unknown_users += len(mapping or {}) - len(known)
	return known


def _people(ctx: frappe._dict, by_role: dict[str, list[str]], codes: dict[str, str]) -> tuple[dict, dict]:
	"""ERP users by legacy designer code and by Lark person id. A Lark person whose e-mail is an enabled ERP user's (a
	staff member's first sign-in through Keycloak makes it) is that user, and a designer code goes to the user of its
	designer; the config's `lark_users` and `designers` win over both. Nobody is created: a person without an account
	stays unmapped (a designer keeps their legacy code) until a later import finds one."""
	emails = core.person_emails(
		record
		for tables in by_role.values()
		for table_id in tables
		for record in core.records(ctx.dump, table_id)
	)
	users = {
		user.email.lower(): user.name
		for user in frappe.get_all(
			"User",
			filters={"enabled": 1, "email": ["in", sorted(set(emails.values())) or [""]]},
			fields=["name", "email"],
		)
	}
	by_email = {key: users[email] for key, email in emails.items() if email in users}
	lark_users = {**by_email, **_users(ctx.conf.get("lark_users"), ctx)}
	by_person: dict[str, str] = {}
	for key, user in lark_users.items():
		if code := codes.get(key):
			by_person.setdefault(code, user)
	ctx.report["people"] = {
		"lark_people": len(emails),
		"by_email": len(by_email),
		"designer_codes_by_person": len(by_person),
	}
	return {**by_person, **_users(ctx.conf.get("designers"), ctx)}, lark_users


def _read(ctx: frappe._dict) -> None:
	"""Every table of the dump into rows, before anything is written. The store code, number and SKU of every design
	and video record are kept apart (`ctx.numbers`), skipped records included: Lark used those numbers."""
	conf, dump = ctx.conf, ctx.dump
	roles, sleeping, partners = (
		conf["tables"],
		set(conf.get("sleeping") or ()),
		set(conf.get("partner_tables") or ()),
	)
	by_role: dict[str, list[str]] = {}
	for table in dump["tables"]:
		role = roles.get(table["id"], "skip")
		missing = core.missing_columns(role, dump["columns"].get(table["id"], ()))
		ctx.report["tables"][table["id"]] = {
			"role": role,
			"sleeping": table["id"] in sleeping,
			"partner": table["id"] in partners,
			"missing_columns": missing,
			"read": 0,
			"imported": 0,
			"updated": 0,
			"unchanged": 0,
			"sku_changed": 0,
			"people": 0,
			"brief": 0,
			"without_store": 0,
			"skipped": {},
		}
		if role != "skip" and not missing:
			by_role.setdefault(role, []).append(table["id"])

	ctx.numbers, ctx.keys_read, ctx.last_edit_ms = [], set(), 0

	def each(role: str):
		for table_id in by_role.get(role, ()):
			for record in core.records(dump, table_id):
				ctx.report["tables"][table_id]["read"] += 1
				ctx.last_edit_ms = max(ctx.last_edit_ms, cint(record.get("last_modified_time")))
				yield table_id, record

	designer_records = [record for _table, record in each("designers")]
	codes = core.designer_codes(designer_records)
	if ctx.dev_users:
		designers, lark_users = masters.dev_users(list(codes.values())), {}
	else:
		designers, lark_users = _people(ctx, by_role, codes)
	store_records = list(each("stores"))
	names = core.store_names(record for _table, record in store_records)
	ctx.ambiguous_names = core.ambiguous_store_names(record for _table, record in store_records)
	ctx.maps = core.Maps(ctx.tz, conf.get("base_url") or "", designers, lark_users, codes, ctx.day_tz, names)
	ctx.stores_in = [
		_kept(ctx, table_id, core.store_of(record, ctx.maps)) for table_id, record in store_records
	]
	ctx.categories_in = []
	for table_id, record in each("categories"):
		ctx.categories_in.append(_kept(ctx, table_id, core.category_of(record)))
	ctx.rows = []
	for kind in core.TASK_ROLES:
		for table_id, record in each(kind):
			ctx.keys_read.add(core.legacy_key(table_id, record))
			if kind in core.STORE_ROLES:
				ctx.numbers.append(core.record_number(kind, table_id, record, ctx.maps))
			row = _kept(ctx, table_id, core.legacy_task(kind, table_id, record, ctx.maps))
			if row:
				row = _cleaned(row)
			if row and kind in core.STORE_ROLES and not row["store_code"]:
				ctx.report["tables"][table_id]["without_store"] += 1
			ctx.rows.append(row)
	ctx.stores_in, ctx.categories_in, ctx.rows = (
		[r for r in rows if r] for rows in (ctx.stores_in, ctx.categories_in, ctx.rows)
	)
	ctx.report.setdefault("people", {})["tasks_without_requester"] = sum(
		1 for r in ctx.rows if r["work_type"] != "order" and not r.get("requested_by")
	)
	ctx.lark_months, left_out = core.lark_months(
		[r for _t, r in each("month_team")], [r for _t, r in each("month_leader")], codes
	)
	ctx.report["months"]["team_rows_left_out"] = left_out
	ctx.lark_daily = core.lark_daily((r for _t, r in each("daily")), codes, ctx.day_tz)
	lark_codes = {s["code"] for s in ctx.stores_in} | {r["store_code"] for r in ctx.rows if r["store_code"]}
	live = conf.get("live_codes") or {}
	ctx.live_codes, ctx.needs_live_code = {}, set()
	for code in lark_codes:
		if core_sku.code_problem(code, store=True):
			given = live.get(code)
			if given and not core_sku.code_problem(given, store=True):
				ctx.live_codes[code] = given
			else:
				ctx.needs_live_code.add(code)


def _kept(ctx: frappe._dict, table_id: str, parsed):
	if isinstance(parsed, core.Skip):
		_skip(ctx, table_id, parsed.reason)
		return None
	return parsed


def _cleaned(row: dict) -> dict:
	"""`row` with every text a person typed on Lark cleaned as the board cleans text typed on it; `legacy_data` value by
	value, so it stays JSON."""
	clean = {k: design_task._clean(v) if isinstance(v, str) else v for k, v in row.items()}
	if flow.has_tag(row.get("legacy_data") or ""):
		data = {k: design_task._clean(v) for k, v in json.loads(row["legacy_data"]).items()}
		clean["legacy_data"] = json.dumps(data, ensure_ascii=False, sort_keys=True)
	return clean


def _skip(ctx: frappe._dict, table_id: str, reason: str) -> None:
	skipped = ctx.report["tables"][table_id]["skipped"]
	skipped[reason] = skipped.get(reason, 0) + 1


def _refuse(ctx: frappe._dict, apply: bool, confirm: str | None) -> None:
	"""What an apply needs before it writes anything."""
	if ctx.dev_users:
		require_disposable_site()
	if not apply:
		return
	problems = []
	if confirm != frappe.local.site:
		problems.append("confirm must be the site name")
	if not ctx.dumped_at:
		problems.append("the dump has no _meta.json with dumped_at")
	if not ctx.last_lark_month:
		problems.append(f"{SETTINGS} has no last_lark_month")
	if frappe.conf.get("vet_env") == "production" and not frappe.conf.get("vet_design_import_allowed"):
		problems.append("site config vet_design_import_allowed is not set")
	if ctx.needs_live_code:
		problems.append(
			f"store codes without a live code in the config: {', '.join(sorted(ctx.needs_live_code))}"
		)
	# A table left out is a table whose numbers miss the floors: every table is named, a dead one as `skip`.
	tables = ctx.report["tables"]
	if unnamed := sorted(t for t in tables if t not in ctx.conf["tables"]):
		problems.append(f"tables not in config.tables: {', '.join(unnamed)}")
	if short := sorted(t for t, v in tables.items() if v["missing_columns"]):
		problems.append(f"tables missing columns: {', '.join(short)}")
	if ctx.ambiguous_names:
		problems.append(f"store names with more than one code: {', '.join(ctx.ambiguous_names)}")
	# A partner reads every task of its stores: whose store a code is, and which channel store it opens to, must be
	# settled before anything is written.
	partner, unsettled = masters.partner_codes(ctx, masters.held_by(ctx))
	if unsettled:
		problems.append(
			"store codes in a partner table and a VET table without a decision in config.mixed_stores: "
			+ ", ".join(unsettled)
		)
	if shared := masters.shared_channel_stores(ctx, partner):
		problems.append(f"store codes given the channel store of a partner store: {', '.join(shared)}")
	if ctx.dumped_at:
		last_edit = core.moment_of(ctx.last_edit_ms, ctx.tz) if ctx.last_edit_ms else None
		if (last_edit and ctx.dumped_at < last_edit) or ctx.dumped_at > now_datetime():
			problems.append("dumped_at is before a record's last edit or in the future")
		applied = frappe.db.sql("select max(floor_set_at) from `tabVET Design Counter`")[0][0]
		if applied and ctx.dumped_at < get_datetime(applied):
			problems.append(f"the dump is older than one already applied ({applied})")
	if problems:
		raise frappe.ValidationError("Lark import refused: " + "; ".join(problems))


# ---------------------------------------------------------------- tasks


def _known(ctx: frappe._dict) -> None:
	"""What the task steps match against: legacy tasks by key with their annotated fields, the registry by SKU key,
	the (Lark code, number) pairs the ERP gave, and the months."""
	fields = [
		"name",
		"legacy_key",
		"sku",
		"sku_ref",
		"design_store",
		"points_status",
		"events_count",
		"requested_by",
		*BRIEF,
		*REFRESH,
	]
	ctx.tasks = {t.legacy_key: t for t in frappe.get_all(TASK, filters={"is_legacy": 1}, fields=fields)}
	ctx.annotated = {}
	for parent, note in frappe.db.sql(
		"select e.parent, e.note from `tabVET Design Task Event` e join `tabVET Design Task` t on t.name = e.parent "
		"where t.is_legacy = 1 and e.event = 'annotated'"
	):
		ctx.annotated.setdefault(parent, set()).add((note or "").split(":", 1)[0])
	ctx.skus = {
		core.sku_key(s.sku): s for s in frappe.get_all(SKU, fields=["name", "sku", "origin", "first_task"])
	}
	lark_code = {s.name: code for code, s in ctx.stores.items()}
	ctx.registry = {
		(lark_code[store], cint(seq))
		for store, seq in frappe.db.sql(
			"select design_store, seq from `tabVET Design SKU` where origin in ('minted', 'sibling')"
		)
		if store in lark_code
	}
	ctx.months = {m.name: m for m in frappe.get_all(MONTH, fields=["name", "source", "status"])}


def _same(field: str, old, new) -> bool:
	if field == "points":
		return flt(old, 6) == flt(new, 6)
	if field in ("deadline", "started_at", "done_at"):
		return (get_datetime(old) if old else None) == (new or None)
	if field == "done_day":
		return (getdate(old) if old else None) == (new or None)
	if field == "has_sales":
		# The hourly sales job marks tasks Lark knows nothing about: a re-import may raise the flag, never lower it.
		return cint(old) >= cint(new)
	return (old or None) == (new or None)


def _values(ctx: frappe._dict, row: dict) -> dict:
	"""The task fields of a row, its store and category resolved."""
	values = {k: v for k, v in row.items() if k not in core.META}
	values["category"] = ctx.categories.get((row.get("category") or "").casefold())
	values["product"] = _product(ctx, row)
	values["points"] = float(row["points"])
	if row["store_code"]:
		values["design_store"] = ctx.stores[row["store_code"]].name
	return values


def _product(ctx: frappe._dict, row: dict) -> str | None:
	"""The product of a row. A design task's is its category's, as on a task asked for on the ERP, so the board filters
	it by product: Lark's `Mã sản phẩm` only looks that up, and a dump can hold the lookup's internal ids instead."""
	if row["work_type"] != "design":
		return row.get("product")
	category = ctx.categories.get((row.get("category") or "").casefold())
	return frappe.get_cached_value(CATEGORY, category, "product") if category else None


def _sku_ref(ctx: frappe._dict, key: str) -> str | None:
	"""The legacy registry row of a SKU key, made from the oldest record of its group when missing; None when the key
	belongs to a SKU the ERP gave or a person voided."""
	held = ctx.skus.get(key)
	if held:
		if held.origin != "legacy":
			return None
		# Read here: this run may have voided it since `_read`.
		status, reason = frappe.db.get_value(SKU, held.name, ["status", "void_reason"])
		if status == "void":
			if reason != SKU_CHANGED:
				return None
			design_sku.restore(held.name, SKU_BACK)
		return held.name
	group = ctx.groups[key]
	first = group[0]
	code, seq = first["store_code"], first["seq"]
	store = ctx.stores.get(code)
	with writing(SKU_WRITE):
		doc = frappe.get_doc(
			{
				"doctype": SKU,
				"sku": first["sku"],
				"origin": "legacy",
				"design_store": store.name if store else None,
				"seq": seq,
				"design_code": core_sku.design_code(code, seq) if code and seq else None,
				"product": _product(ctx, first),
				"personalized": first.get("personalized") or 0,
				"work_type": first["work_type"],
				"status": "active",
				"legacy_designer_code": first.get("legacy_designer_code"),
				"legacy_records": len(group),
			}
		).insert(ignore_permissions=True)
	ctx.skus[key] = frappe._dict(name=doc.name, sku=doc.sku, origin="legacy", first_task=None)
	ctx.report["sku"]["registry_created"] += 1
	return doc.name


def _first_task(ctx: frappe._dict, key: str, task: str) -> None:
	held = ctx.skus[key]
	if not held.first_task:
		frappe.db.set_value(SKU, held.name, "first_task", task, update_modified=False)
		held.first_task = task


def _insert(ctx: frappe._dict, row: dict) -> str:
	key = core.sku_key(row["sku"]) if row["work_type"] != "order" else ""
	ref = _sku_ref(ctx, key) if key else None
	if key and not ref:
		return "sku_taken"
	values = _values(ctx, row)
	with writing(TASK_WRITE), writing(IMPORT_FLAG):
		doc = frappe.get_doc(
			{
				"doctype": TASK,
				**values,
				"sku_ref": ref,
				"rounds_count": 0,
				"events_count": 1,
				"events": [{"event": "imported", "by_user": frappe.session.user, "at": now_datetime()}],
			}
		).insert(ignore_permissions=True)
	if key:
		_first_task(ctx, key, doc.name)
	return "imported"


def _fill_sku_store(row: dict, store: str, ref: str) -> None:
	"""Put the store, number and code of `row` on its legacy registry row when that was made before the store was known:
	a store-limited user finds a SKU by its store."""
	code, seq = row["store_code"], row["seq"]
	frappe.db.set_value(
		SKU,
		{"name": ref, "origin": "legacy", "design_store": ["is", "not set"]},
		{
			"design_store": store,
			"seq": cint(seq),
			"design_code": core_sku.design_code(code, seq) if seq else None,
		},
		update_modified=False,
	)


def _refresh(ctx: frappe._dict, row: dict, old: frappe._dict, diff: dict, sku_moved: bool) -> str:
	"""Bring a known task's changed Lark values over, and repoint it when its SKU changed."""
	values = {field: value for field, value in diff.items() if field != "status"}
	notes = sorted(diff)
	key = core.sku_key(row["sku"])
	if sku_moved:
		ref = _sku_ref(ctx, key) if key else None
		if key and not ref:
			return "sku_taken"
		values.update(sku_ref=ref, sku=row["sku"])
		notes.append(f"sku: {old.sku or ''} → {row['sku'] or ''}")
	moved = design_task.write(
		old.name,
		flow.STATUSES,
		row["status"],
		event={"event": "imported", "note": ", ".join(notes)},
		where={"points_status": ("open",), "events_count": (cint(old.events_count),)},
		allow_legacy=True,
		**values,
	)
	if not moved:
		return "changed_meanwhile"
	ref = values.get("sku_ref") if sku_moved else old.sku_ref
	if ref and "design_store" in diff:
		_fill_sku_store(row, diff["design_store"], ref)
	if not sku_moved:
		return "updated"
	if key:
		_first_task(ctx, key, old.name)
	if (
		old.sku_ref
		and frappe.db.get_value(SKU, old.sku_ref, "status") == "active"
		and not frappe.db.exists(TASK, {"sku_ref": old.sku_ref})
	):
		design_sku.void(old.sku_ref, SKU_CHANGED)
	return "sku_changed"


def _attach(ctx: frappe._dict, row: dict, old: frappe._dict, fill: dict) -> str:
	"""Put the people found and the brief written since the task's import on it, while it still has nothing there;
	nothing else of the task changes, its points (open or locked) included."""
	moved = design_task.write(
		old.name,
		(old.status,),
		old.status,
		event={"event": "imported", "note": ", ".join(sorted(fill))},
		where={**{field: ("",) for field in fill}, "events_count": (cint(old.events_count),)},
		allow_legacy=True,
		**fill,
	)
	if not moved:
		return "changed_meanwhile"
	return "people" if set(fill) & set(PEOPLE) else "brief"


def _guarded(ctx: frappe._dict, work, *args) -> str:
	"""One row's writes, all or nothing: a refused write rolls back to before the row and is reported as a skip."""
	known = set(ctx.skus)
	frappe.db.savepoint(ROW)
	logged = len(frappe.local.message_log)
	try:
		outcome = work(ctx, *args)
	except (frappe.ValidationError, frappe.DuplicateEntryError) as e:
		outcome = f"invalid ({type(e).__name__})"
	if outcome in WRITTEN:
		return outcome
	frappe.db.rollback(save_point=ROW)
	del frappe.local.message_log[logged:]
	for key in set(ctx.skus) - known:
		del ctx.skus[key]
	return outcome


def _tasks(ctx: frappe._dict, kinds: tuple[str, ...]) -> None:
	rows = [row for row in ctx.rows if row["work_type"] in kinds]
	fresh, changed, attach = [], [], []
	for row in rows:
		table = row["legacy_key"].split(":", 1)[0]
		if row["store_code"] in ctx.needs_live_code:
			_skip(ctx, table, "store_needs_live_code")
			continue
		old = ctx.tasks.get(row["legacy_key"])
		if not old:
			fresh.append(row)
			continue
		annotated = ctx.annotated.get(old.name, set())
		values = _values(ctx, row)
		if old.design_store and values.get("design_store") != old.design_store:
			# The store decides who reads the task: a row that moved store on Lark is never written into the old one.
			_skip(ctx, table, "conflict")
			ctx.conflicts.append(_conflict(row, "store_changed"))
			continue
		diff = {
			field: values.get(field)
			for field in REFRESH
			if field in values
			and field not in annotated
			and not _same(field, old.get(field), values.get(field))
		}
		if not old.design_store and values.get("design_store"):
			# Imported before anyone chose its store on Lark: the first store is filled in, it is not a move.
			diff["design_store"] = values["design_store"]
		sku_moved = row["work_type"] != "order" and core.sku_key(old.sku) != core.sku_key(row["sku"])
		fill = {
			field: row[field]
			for field in (*PEOPLE, *BRIEF)
			if row.get(field) and not old.get(field) and field not in annotated
		}
		if not diff and not sku_moved:
			if fill:
				attach.append((row, old, fill))
			else:
				ctx.report["tables"][table]["unchanged"] += 1
		elif old.points_status != "open":
			_skip(ctx, table, "points_locked")
			if fill:
				attach.append((row, old, fill))
		else:
			changed.append((row, old, {**fill, **diff}, sku_moved))
	fresh.sort(
		key=lambda r: (r.get("created_ms") or 0, r["legacy_key"])
	)  # the oldest record is a SKU's first task
	found = core.conflicts(
		[*fresh, *(c[0] for c in changed)], ctx.registry, ctx.stores, ctx.months, ctx.last_lark_month
	)
	ctx.conflicts.extend(found)
	blocked = {c["legacy_key"] for c in found}
	work = [(row, _insert, (row,)) for row in fresh]
	work += [(c[0], _refresh, c) for c in changed]
	work += [(a[0], _attach, a) for a in attach]
	for row, step, args in work:
		table = row["legacy_key"].split(":", 1)[0]
		if row["legacy_key"] in blocked:
			_skip(ctx, table, "conflict")
			continue
		outcome = _guarded(ctx, step, *args)
		if outcome in WRITTEN:
			ctx.report["tables"][table][outcome] += 1
		elif outcome in ("sku_taken", "changed_meanwhile"):
			_skip(ctx, table, "conflict")
			ctx.conflicts.append(_conflict(row, outcome))
		else:
			_skip(ctx, table, outcome)


def _conflict(row: dict, kind: str) -> dict:
	return {
		"kind": kind,
		"legacy_key": row["legacy_key"],
		"store_code": row["store_code"],
		"seq": row["seq"],
		"month": core.month_of(row.get("done_day")),
		"points": str(row["points"]),
	}


def store_tasks(ctx: frappe._dict) -> None:
	"""Store and video rows (sleeping tables too) as legacy tasks, each SKU with one legacy registry row."""
	_known(ctx)
	store_rows = [row for row in ctx.rows if row["work_type"] in core.STORE_ROLES]
	ctx.groups, duplicates = core.sku_groups(store_rows)
	ctx.report["sku"].update(
		distinct=len(ctx.groups),
		duplicates=duplicates,
		without_sku=sum(1 for row in store_rows if not core.sku_key(row["sku"])),
	)
	_tasks(ctx, core.STORE_ROLES)


def missing_from_dump(ctx: frappe._dict) -> None:
	"""Legacy tasks of the tables read whose record the dump no longer holds (deleted on Lark): reported, kept."""
	read = {t for t, v in ctx.report["tables"].items() if v["read"] and v["role"] in core.TASK_ROLES}
	gone = sorted(
		key
		for key in frappe.get_all(TASK, filters={"is_legacy": 1}, pluck="legacy_key")
		if key.split(":", 1)[0] in read and key not in ctx.keys_read
	)
	ctx.report["missing_from_dump"] = {"count": len(gone), "keys": gone[:100]}


def order_tasks(ctx: frappe._dict) -> None:
	"""Order-return rows as legacy tasks of type `order`: no registry row (their SKUs hold an order code) and never a
	design request."""
	_tasks(ctx, ("order",))
	after = [c for c in ctx.conflicts if c["kind"] == "order_after_fence"]
	ctx.report["order_after_fence"] = {
		"count": len(after),
		"points": str(sum(Decimal(c["points"]) for c in after)),
	}


# ---------------------------------------------------------------- floors


def floors(ctx: frappe._dict) -> None:
	"""Each store's floor: the highest number of any Lark record of its code (skipped ones included), of a Lark SKU
	(a record whose store did not resolve still carries its code there) or of a `VET Design` name. A dry-run reads the
	counters and reports; an apply raises them, dated by the dump."""
	lark = core.floors(ctx.numbers)
	codes = {s.store_code for s in ctx.stores.values()} | set(ctx.stores)
	skus = core.floors_from_names([n["sku"] for n in ctx.numbers if n["sku"]], codes)
	names = core.floors_from_names(frappe.get_all("VET Design", pluck="name"), codes)
	seen = {s["code"] for s in ctx.stores_in} | {n["store_code"] for n in ctx.numbers if n["store_code"]}
	out = ctx.report["floors"] = {}
	for code in sorted(seen & set(ctx.stores)):
		store = ctx.stores[code]
		counter = frappe.db.sql(
			"select last_seq, legacy_floor from `tabVET Design Counter` where name = %s",
			store.name,
			as_dict=True,
		)
		final = max(lark.get(code, 0), skus.get(code, 0), names.get(code, 0), names.get(store.store_code, 0))
		out[store.store_code] = {
			"lark": lark.get(code, 0),
			"skus": skus.get(code, 0),
			"names": max(names.get(code, 0), names.get(store.store_code, 0)),
			"final": final,
			"counter_floor": cint(counter[0].legacy_floor) if counter else None,
			"last_seq": cint(counter[0].last_seq) if counter else None,
			"raised": bool(ctx.apply) and design_sku.raise_floor(store.name, final, ctx.dumped_at),
		}


# ---------------------------------------------------------------- the run


def _open_rows(ctx: frappe._dict) -> dict:
	"""Rows still open on Lark by days since their last Lark edit; those at STALE_DAYS or more are listed."""
	now = ctx.dumped_at or now_datetime()
	out = {"0-6": 0, "7-13": 0, f"{STALE_DAYS}+": 0, "stale": []}
	for row in ctx.rows:
		if row["status"] not in (flow.TODO, flow.IN_PROGRESS):
			continue
		edited = core.moment_of(row.get("edited_ms"), ctx.tz)
		days = (now - edited).days if edited else STALE_DAYS
		out["0-6" if days < 7 else "7-13" if days < STALE_DAYS else f"{STALE_DAYS}+"] += 1
		if days >= STALE_DAYS:
			out["stale"].append(
				{
					"legacy_key": row["legacy_key"],
					"store_code": row["store_code"],
					"seq": row["seq"],
					"days": days,
				}
			)
	return out


def _summary(ctx: frappe._dict) -> dict:
	report = ctx.report
	kinds: dict[str, int] = {}
	for conflict in ctx.conflicts:
		kinds[conflict["kind"]] = kinds.get(conflict["kind"], 0) + 1
	report["conflicts"], report["conflict_counts"] = ctx.conflicts, kinds
	tables = report["tables"].values()
	return {
		"mode": report["mode"],
		"seconds": report["seconds"],
		"rows": {
			key: sum(t[key] for t in tables)
			for key in ("read", "imported", "updated", "unchanged", "sku_changed", "people", "brief")
		},
		"skipped": sum(sum(t["skipped"].values()) for t in tables),
		"conflicts": len(ctx.conflicts),
		"conflict_counts": kinds,
		"duplicate_skus": len(report["sku"].get("duplicates", [])),
		"order_after_fence": report.get("order_after_fence"),
		"partner_stores": len(report.get("stores", {}).get("partner", [])),
		"without_store": sum(t["without_store"] for t in tables),
		"missing_from_dump": report.get("missing_from_dump", {}).get("count"),
		"stores_created": len(report.get("stores", {}).get("created", [])),
		"months_written": len(report["months"].get("written", [])),
		"report": ctx.report_path,
	}


STEPS = (
	masters.products,
	masters.categories,
	masters.designers,
	masters.stores,
	store_tasks,
	order_tasks,
	missing_from_dump,
	floors,
	import_months.months,
	import_months.reconcile,
)


def run(
	dump_dir: str,
	config: str | dict,
	report_path: str,
	apply: int = 0,
	confirm: str | None = None,
	dev_users: int = 0,
) -> dict:
	"""Import the dump at `dump_dir` with `config` (a path or a dict) and write the JSON report to `report_path`;
	returns the summary. A dry-run unless `apply`."""
	started = time.monotonic()
	apply = bool(cint(apply))
	tz = get_system_timezone()
	dump, conf = core.load_dump(dump_dir), _config(config)
	ctx = frappe._dict(
		apply=apply,
		conf=conf,
		dump=dump,
		tz=tz,
		day_tz=conf.get("time_zone") or tz,
		dumped_at=_moment(dump["dumped_at"], tz),
		last_lark_month=frappe.db.get_single_value(SETTINGS, "last_lark_month") or None,
		dev_users=bool(cint(dev_users)),
		unknown_users=0,
		conflicts=[],
		outsourced=set(conf.get("outsourced") or ()),
		report_path=str(report_path),
	)
	ctx.report = {
		"site": frappe.local.site,
		"mode": "apply" if apply else "dry-run",
		"dumped_at": dump["dumped_at"],
		"last_lark_month": ctx.last_lark_month,
		"tables": {},
		"sku": {"registry_created": 0},
		"months": {"rows_without_user": 0},
	}
	_read(ctx)
	_refuse(ctx, apply, confirm)
	step = None
	try:
		for step in STEPS:
			step(ctx)
			if apply:
				_commit()
	except Exception as e:
		frappe.db.rollback()
		# The counts of this step were rolled back with it; earlier steps of an apply stay committed.
		ctx.report["failed_step"] = f"{step.__name__ if step else '-'}: {type(e).__name__}"
		raise
	finally:
		ctx.report["open_rows"] = _open_rows(ctx)
		ctx.report["seconds"] = round(time.monotonic() - started, 1)
		summary = _summary(ctx)
		Path(report_path).write_text(
			json.dumps(ctx.report, ensure_ascii=False, indent=1, default=str), encoding="utf-8"
		)
	if not apply:
		frappe.db.rollback()
	return summary
