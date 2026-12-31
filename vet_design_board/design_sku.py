"""SKUs of the design board: minted from a store's counter, given to a sibling, voided, and the Lark floor raised.

The counter of a store only moves together with a registry row (`VET Design SKU`), in one transaction:

- `mint` locks the store's counter row (`for update`), takes the number after both the last one given and the
  highest one Lark gave (`core.design_sku.next_seq`), and skips every number the registry already holds for the store,
  read with a locking read so that a row another connection committed after this transaction began is seen. The
  registry's unique `sku` is the last check: a string made another way (a product code with a hyphen, a legacy row
  with no store) is skipped like a held number. A skip is an incident and is logged without the SKU.
- `sibling` gives a second product the design code of an existing SKU; the counter does not move.
- `void` keeps the row and its number: the number is never given again.
- `restore` is the Lark import's: a SKU it voided itself is active again when Lark puts it back.
- `raise_floor` is the Lark import's: it raises the floor and the time of the dump it came from, never lowers them.

Frappe's naming series is not used: deleting the last document gives its number back.
"""

import frappe
from frappe import _
from frappe.utils import cint, get_datetime, now_datetime
from vet_erp.contract import access
from vet_erp.contract.access import log_sensitive_action

from vet_design_board.core import design_sku as core_sku
from vet_design_board.core import design_task_flow
from vet_design_board.design_board_setup import SKU, SKU_WRITE, STORE, writing

MAX_TRIES = 50
LOOKUP_LIMIT = 50
FIELDS = (
	"name",
	"sku",
	"origin",
	"design_store",
	"seq",
	"design_code",
	"product",
	"personalized",
	"work_type",
)


def _live_store(design_store: str) -> frappe._dict:
	store = frappe.db.get_value(STORE, design_store, ["name", "store_code", "status"], as_dict=True)
	if not store or store.status != "live":
		frappe.throw(_("Store này chưa dùng bảng thiết kế trên ERP."))
	return store


def _insert(values: dict) -> frappe._dict | None:
	"""The new registry row, or None when its SKU string is already taken (nothing of the try is left behind)."""
	logged = len(frappe.local.message_log)
	frappe.db.savepoint("design_sku_insert")
	try:
		with writing(SKU_WRITE):
			doc = frappe.get_doc(
				{
					"doctype": SKU,
					"status": "active",
					"minted_by": frappe.session.user,
					"minted_at": now_datetime(),
					**values,
				}
			).insert(ignore_permissions=True)
	except (frappe.UniqueValidationError, frappe.DuplicateEntryError):
		frappe.db.rollback(save_point="design_sku_insert")
		# The duplicate queued a message for the screen; the caller decides what the person reads.
		del frappe.local.message_log[logged:]
		return None
	return frappe._dict({field: doc.get(field) for field in FIELDS})


def _held(design_store: str, seq: int) -> bool:
	return bool(
		frappe.db.sql(
			"select name from `tabVET Design SKU` where design_store = %s and seq = %s for update",
			(design_store, seq),
		)
	)


def mint(design_store: str, product: str, personalized: bool, work_type: str) -> frappe._dict:
	"""A new SKU of `design_store` for `product`: the store's next free number."""
	store = _live_store(design_store)
	counter = frappe.db.sql(
		"select last_seq, legacy_floor from `tabVET Design Counter` where name = %s for update",
		design_store,
		as_dict=True,
	)
	if not counter:
		frappe.throw(_("Store {0} chưa có bộ đếm số.").format(store.store_code))
	first = seq = core_sku.next_seq(cint(counter[0].last_seq), cint(counter[0].legacy_floor))
	for _try in range(MAX_TRIES):
		while _held(design_store, seq):
			seq += 1
		code = core_sku.design_code(store.store_code, seq)
		sku = core_sku.build_sku(product, code, bool(personalized), work_type == "video")
		row = _insert(
			{
				"sku": sku,
				"origin": "minted",
				"design_store": design_store,
				"seq": seq,
				"design_code": code,
				"product": product,
				"personalized": cint(personalized),
				"work_type": work_type,
			}
		)
		if row:
			break
		seq += 1
	else:
		frappe.throw(_("SKU {0} đã có.").format(sku))
	if seq != first:
		frappe.log_error(
			title="Design SKU number skipped",
			message=f"store {design_store}: numbers {first} to {seq - 1} were taken; {seq} was given",
		)
	frappe.db.sql("update `tabVET Design Counter` set last_seq = %s where name = %s", (seq, design_store))
	return row


def sibling(source: str, product: str, personalized: bool) -> frappe._dict:
	"""A SKU of another product with the design code of `source` (a registry row); the counter does not move."""
	src = frappe.db.get_value(
		SKU, source, ["sku", "status", "design_store", "seq", "design_code", "work_type"], as_dict=True
	)
	if not src or src.status != "active":
		frappe.throw(_("SKU này không còn dùng."))
	if not src.design_code or not src.design_store:
		frappe.throw(_("SKU này không có mã design."))
	_live_store(src.design_store)
	sku = core_sku.build_sku(product, src.design_code, bool(personalized), src.work_type == "video")
	row = _insert(
		{
			"sku": sku,
			"origin": "sibling",
			"design_store": src.design_store,
			"seq": src.seq,
			"design_code": src.design_code,
			"product": product,
			"personalized": cint(personalized),
			"work_type": src.work_type,
			"sibling_of": source,
		}
	)
	if not row:
		frappe.throw(_("SKU {0} đã có.").format(sku))
	return row


def void(sku_name: str, reason: str) -> None:
	"""The SKU is no longer used; its row and its number stay, so neither is given again."""
	if problem := design_task_flow.reason_problem("void_sku", reason):
		frappe.throw(problem)
	doc = frappe.get_doc(SKU, sku_name, for_update=True)
	if doc.status != "active":
		frappe.throw(_("SKU này đã huỷ."))
	doc.update(
		{
			"status": "void",
			"void_reason": reason.strip(),
			"voided_by": frappe.session.user,
			"voided_at": now_datetime(),
		}
	)
	with writing(SKU_WRITE):
		doc.save(ignore_permissions=True)
	log_sensitive_action("design_sku_voided", f"{SKU}/{doc.name}", reason)


def restore(sku_name: str, reason: str) -> None:
	"""Take back a void. The caller has checked who voided the SKU and why."""
	doc = frappe.get_doc(SKU, sku_name, for_update=True)
	if doc.status != "void":
		return
	doc.update({"status": "active", "void_reason": None, "voided_by": None, "voided_at": None})
	with writing(SKU_WRITE):
		doc.save(ignore_permissions=True)
	log_sensitive_action("design_sku_restored", f"{SKU}/{doc.name}", reason)


def raise_floor(design_store: str, floor: int, dumped_at) -> bool:
	"""Raise the store's Lark floor to `floor` and its dump time to `dumped_at`, never lowering either; True when the
	counter changed."""
	rows = frappe.db.sql(
		"select legacy_floor, floor_set_at from `tabVET Design Counter` where name = %s for update",
		design_store,
		as_dict=True,
	)
	if not rows:
		frappe.throw(_("Store {0} chưa có bộ đếm số.").format(design_store))
	now = rows[0]
	new_floor = max(cint(now.legacy_floor), cint(floor))
	dumped = get_datetime(dumped_at)
	new_set_at = max(get_datetime(now.floor_set_at), dumped) if now.floor_set_at else dumped
	if (
		new_floor == cint(now.legacy_floor)
		and now.floor_set_at
		and new_set_at == get_datetime(now.floor_set_at)
	):
		return False
	frappe.db.sql(
		"update `tabVET Design Counter` set legacy_floor = %s, floor_set_at = %s where name = %s",
		(new_floor, new_set_at, design_store),
	)
	return True


def personalized(skus: list[str] | None = None) -> set[str]:
	"""The SKUs of `skus` (every one when None) whose active registry row says personalized:
	`vet_contract.PERSONALIZED_SKUS`, read by `custom_design` (a `#` in the name alone does not count)."""
	filters = {"personalized": 1, "status": "active"}
	if skus is not None:
		if not skus:
			return set()
		filters["sku"] = ["in", sorted(skus)]
	return set(frappe.get_all(SKU, filters=filters, pluck="sku"))


@frappe.whitelist()
def lookup(query: str, limit: int = 20) -> list[dict]:
	"""Active SKUs that start with `query`, among the stores the person may see (store scope through the register)."""
	access.require("design.board.read")
	prefix = (query or "").strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
	if not prefix:
		return []
	return frappe.get_list(
		SKU,
		filters={"status": "active", "sku": ["like", f"{prefix}%"]},
		fields=list(FIELDS),
		order_by="sku asc",
		limit=min(max(cint(limit), 1), LOOKUP_LIMIT),
	)
