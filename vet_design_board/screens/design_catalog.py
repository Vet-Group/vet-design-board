"""The catalog of the design board ("Danh mục thiết kế"): the design categories (`VET Design Category`), what each kind
of design work is worth in points, and the products whose codes start a SKU (`VET Design Product`).

- `options()`: every product, the group names categories use, and what the person may change (`can`);
- `categories(filters, q, page, page_size, order_by)`: one page of categories, each with its suppliers' codes;
- `points_impact(category)`: before a change of a category's points, the open tasks that will take the new value and
  the changes made before;
- `save_category(values, name, image_file)` and `save_product(values, name)`: create one, or change one. A record is
  turned off, never deleted (`design_board_setup.refuse_delete`);
- `set_product_code(categories, product_code, label, product_line)`: Fulfillment's editor of the product codes of the
  categories. A code that does not exist yet becomes a product first; each category takes the code and is marked as
  having its new code (`product_confirmed`), its other fields untouched;
- `stores()` and `set_store_channel(store, channel_store)`: the design stores with the channel store each one takes the
  orders of, and the Creative Lead's link or unlink of that channel store (an order item goes to the live design store of
  its channel store, `design_order.pick_store`). Nothing else of a store changes here.

A code no category uses any more once a category moves off it is turned off, whoever moved it (`VET Design Category`),
and a code turned off stays off for every whitelisted method (`VET Design Product`).

Two owners: the Creative Lead keeps the categories and their points (`design.catalog.manage`); Fulfillment keeps the
product codes a SKU starts with and the product line each belongs to (`design.product.manage`). The board's readers and
the product owners read the catalog, a design partner never does; a read goes through `frappe.get_list`, so the
DocPerms decide too. A write needs its feature, then the DocPerm of the DocType (the save checks it), and keeps its
history as a Version (`track_changes`); a change of a category's points is also a Sensitive Action Log row, since
points are pay.

Points: a task takes its category's points times its quantity when it is approved (`design_task.approve`), an
order-bound request when it is scored (`request_points.set_category`), and the month adds up those stored points; a
closed month reads its snapshot. A new value of a category therefore counts only for work approved or scored after it is
saved; done work keeps its points unless a Creative Lead changes the task's category while its month is open
(`design_points.change_category`).
"""

import json
import math

import frappe
from frappe import _
from frappe.utils import get_fullname
from vet_erp.contract import access, screens
from vet_erp.contract.registration import STORE as CHANNEL_STORE

from vet_design_board import design_task
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import CATEGORY, PRODUCT, STORE, TASK
from vet_design_board.screens import design_board
from vet_design_board.vet_design_board.doctype.vet_design_product.vet_design_product import TURNED_OFF

READ, MANAGE, PRODUCTS = "design.board.read", "design.catalog.manage", "design.product.manage"
REF, LINE = "VET Design Category Ref", "VET Product Line"
ROW_FIELDS = [
	"name",
	"category_name",
	"design_kind",
	"product",
	"product_confirmed",
	"group_name",
	"difficulty",
	"points",
	"avg_time",
	"rules",
	"image",
	"active",
]
# The text a person may set, with its longest value: a Data field holds 140 characters.
TEXT = {
	"category_name": 140,
	"design_kind": 140,
	"group_name": 140,
	"difficulty": 140,
	"avg_time": 140,
	"rules": 5000,
}
CATEGORY_VALUES = frozenset({*TEXT, "product", "points", "active", "image", "supplier_refs"})
PRODUCT_VALUES = frozenset({"product_code", "label", "for_video", "active", "product_line"})
FILTERS = ("product", "product_confirmed", "group_name", "active")
SORTS = ("category_name", "points", "product", "group_name", "modified")
STORE_FIELDS = ["name", "store_code", "label", "status", "partner", "internal", "channel_store"]
MAX_REFS = 50
# The most categories one call of the product code editor moves: a page of the list, with room.
MAX_CATEGORIES = 200
# The latest changes of a category's points the form shows.
HISTORY = 20
INVALID = "Dữ liệu không hợp lệ."


def _values(raw, allowed: frozenset) -> dict:
	try:
		given = json.loads(raw) if isinstance(raw, str) else raw
	except ValueError:
		given = None
	if not isinstance(given, dict) or set(given) - allowed:
		frappe.throw(_(INVALID))
	return given


def _text(value, length: int) -> str:
	if value is None:
		return ""
	if not isinstance(value, str):
		frappe.throw(_(INVALID))
	value = value.strip()
	if len(value) > length:
		frappe.throw(_("Tối đa {0} ký tự.").format(length))
	return value


def _flag(value) -> int:
	if value not in (0, 1) or isinstance(value, float):
		frappe.throw(_(INVALID))
	return int(value)


def _points(value) -> float:
	if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value) or value < 0:
		frappe.throw(_("Điểm phải là một số không âm."))
	return float(value)


def _product(value, current: str | None) -> str | None:
	"""The product a category links to: none, its current one, or another that exists and is in use. Read under a lock:
	a save that leaves another code unused turns it off under the same lock (`vet_design_category.retire_if_unused`)."""
	if value in (None, ""):
		return None
	active = (
		frappe.db.get_value(PRODUCT, value, "active", for_update=True) if isinstance(value, str) else None
	)
	if active is None:
		frappe.throw(_("Không có sản phẩm này."))
	if not active and value != current:
		frappe.throw(_("Sản phẩm {0} đã tắt.").format(value))
	return value


def _refs(value) -> list[dict]:
	"""The suppliers' codes of a category, empty rows left out."""
	if isinstance(value, str):
		try:
			value = json.loads(value)
		except ValueError:
			value = None
	if not isinstance(value, list) or len(value) > MAX_REFS:
		frappe.throw(_(INVALID))
	rows = []
	for row in value:
		if not isinstance(row, dict) or set(row) - {"supplier", "ref"}:
			frappe.throw(_(INVALID))
		supplier, ref = _text(row.get("supplier"), 140), _text(row.get("ref"), 140)
		if supplier or ref:
			rows.append({"supplier": supplier, "ref": ref})
	return rows


def _require_reader() -> None:
	"""The board's readers read the catalog, and so do the people who own the product codes, board or not. A design
	partner never does (the catalog is not in `vet_contract.PARTNER_METHODS` either)."""
	if access.is_partner(frappe.session.user) or not (access.allows(READ) or access.allows(PRODUCTS)):
		raise frappe.PermissionError


def _line(value) -> str | None:
	"""The Fulfillment product line a product code belongs to; none for the codes of video and mockups."""
	if value in (None, ""):
		return None
	if not isinstance(value, str) or not frappe.db.exists(LINE, value):
		frappe.throw(_("Không có dòng sản phẩm này."))
	return value


def _doc(doctype: str, name):
	if not isinstance(name, str) or not frappe.db.exists(doctype, name):
		frappe.throw(_("Không tìm thấy bản ghi này."))
	return frappe.get_doc(doctype, name)


@frappe.whitelist()
def options() -> dict:
	_require_reader()
	products = access.allows(PRODUCTS)
	return {
		"products": frappe.get_list(
			PRODUCT,
			fields=["name", "label", "for_video", "active", "product_line"],
			order_by="name asc",
			limit_page_length=0,
		),
		# Only the product owners pick a line; a line is no secret, but the others have no use for the list.
		"lines": frappe.get_all(LINE, fields=["name", "title"], order_by="name asc", limit_page_length=0)
		if products
		else [],
		"can": {"categories": access.allows(MANAGE), "products": products},
		"groups": sorted(
			frappe.get_list(
				CATEGORY,
				filters=[["group_name", "is", "set"]],
				pluck="group_name",
				distinct=True,
				limit_page_length=0,
			)
		),
	}


@frappe.whitelist()
def categories(
	filters: dict | str | None = None,
	q: str | None = None,
	page: int = 1,
	page_size: int = screens.DEFAULT_PAGE_SIZE,
	order_by: str | None = None,
) -> dict:
	_require_reader()
	where = screens.parse_filters(filters, FILTERS)
	if q not in (None, ""):
		if not isinstance(q, str):
			frappe.throw(_(INVALID))
		where.append(["category_name", "like", "%" + design_board._like_start(q.strip())])
	out = screens.paged(
		CATEGORY,
		fields=ROW_FIELDS,
		filters=where,
		sort=screens.parse_sort(order_by, SORTS, "category_name asc"),
		page=page,
		page_size=page_size,
	)
	refs = frappe.get_all(
		REF,
		filters={
			"parenttype": CATEGORY,
			"parentfield": "supplier_refs",
			"parent": ["in", [row.name for row in out["rows"]] or [""]],
		},
		fields=["parent", "supplier", "ref"],
		order_by="idx asc",
	)
	for row in out["rows"]:
		row["supplier_refs"] = [{"supplier": r.supplier, "ref": r.ref} for r in refs if r.parent == row.name]
	return out


@frappe.whitelist()
def points_impact(category: str) -> dict:
	"""What a change of `category` reaches before it is saved: the tasks still to be approved, which copy the points at
	approval (a void or a Lark row never does); the approved ones, which a revision needs the category in use and with
	the same product for (`design_task.revise`); and the latest changes of the points, from the Versions of the saves."""
	access.require(MANAGE)
	doc = _doc(CATEGORY, category)
	mine = {"category": doc.name, "is_legacy": 0}
	waiting = frappe.db.count(TASK, {**mine, "status": ["not in", [flow.DONE, flow.VOID]]})
	done = frappe.db.count(TASK, {**mine, "status": flow.DONE})
	history = []
	for version in frappe.get_all(
		"Version",
		filters={"ref_doctype": CATEGORY, "docname": doc.name, "data": ["like", '%"points"%']},
		fields=["owner", "creation", "data"],
		order_by="creation desc",
		limit_page_length=HISTORY,
	):
		for field, old, new in json.loads(version.data).get("changed") or []:
			if field == "points":
				history.append(
					{
						"at": version.creation,
						"by": get_fullname(version.owner),
						"old": float(old or 0),
						"new": float(new or 0),
					}
				)
	return {"waiting": waiting, "done": done, "history": history}


def _own_channels() -> set[str] | None:
	"""The channel stores the person's store scope holds, in lower case, or None when it holds every store. Their
	grants are the channel stores themselves (`store_scope`); the channel store DocType is in no register, so
	`store_readable` says nothing about it."""
	scope = access.store_scope()
	return None if scope is access.UNSCOPED else {code.lower() for code in scope}


def _reserved_channels() -> set[str]:
	"""The channel stores of the partners' and the internal design stores, in lower case: no other store takes one (a
	partner would read the tasks of a VET store on it, `design_scope`)."""
	return {
		code.lower()
		for code in frappe.get_all(
			STORE,
			filters={"channel_store": ["is", "set"]},
			or_filters={"partner": 1, "internal": 1},
			pluck="channel_store",
		)
	}


@frappe.whitelist(methods=["GET"])
def stores() -> dict:
	"""The design stores the person reads (only the board's readers: a product owner has no part in them), and for the
	Creative Lead the channel stores one may be linked to: those of the person's store scope that no partner's or
	internal store holds (name and display name only: the DocType holds credentials). `can_unlink` is true for a person
	with every store only: see `set_store_channel`."""
	_require_reader()
	rows, channels, can_unlink = [], [], False
	if access.allows(READ):
		rows = frappe.get_list(STORE, fields=STORE_FIELDS, order_by="store_code asc", limit_page_length=0)
	if access.allows(MANAGE):
		own, reserved = _own_channels(), _reserved_channels()
		can_unlink = own is None
		channels = [
			row
			for row in frappe.get_all(
				CHANNEL_STORE, fields=["name", "display_name"], order_by="name asc", limit_page_length=0
			)
			if row.name.lower() not in reserved and (own is None or row.name.lower() in own)
		]
	return {"rows": rows, "channel_stores": channels, "can_unlink": can_unlink}


@frappe.whitelist(methods=["POST"])
def set_store_channel(store: str, channel_store: str | None = None) -> dict:
	"""Link the design store `store` to the channel store `channel_store`, or unlink it when none is given. Only that field
	changes: the status, the partner and internal flags stay. A person limited to some channel stores changes only a
	store on one of them, to one of them, and never unlinks one: a store with no channel store is seen only by the people
	with every store, so the save of the Lead's own unlink would be refused. A partner's store and an internal store are refused, since their channel
	store decides who sees them (`vet_contract.STORE_BOUND`) and no order item goes to them; the store DocType refuses
	a channel store a partner's store holds."""
	access.require(MANAGE)
	own = _own_channels()
	if not frappe.db.exists(STORE, store) or not access.store_readable(STORE, store):
		frappe.throw(_("Không tìm thấy bản ghi này."))
	doc = frappe.get_doc(STORE, store, for_update=True)
	doc.check_permission("write")
	if own is not None and (doc.channel_store or "").lower() not in own:
		frappe.throw(_("Không tìm thấy bản ghi này."))
	if doc.partner or doc.internal:
		frappe.throw(_("Store của đối tác hoặc store nội bộ không gắn store kênh bán ở đây."))
	if channel_store in (None, ""):
		if own is not None:
			frappe.throw(_("Chỉ người có mọi store mới bỏ được store kênh bán của một store thiết kế."))
		channel_store = None
	else:
		# The name as stored: the lookup ignores case.
		channel_store = frappe.db.get_value(CHANNEL_STORE, channel_store, "name")
		if not channel_store or (own is not None and channel_store.lower() not in own):
			frappe.throw(_("Không có store kênh bán này."))
	if channel_store != doc.channel_store:
		before = doc.channel_store
		doc.channel_store = channel_store
		doc.save(ignore_version=False)
		access.log_sensitive_action(
			"design_store_channel_changed",
			f"{STORE}/{doc.name}",
			f"{before or '-'} -> {channel_store or '-'}",
		)
	return {"name": doc.name, "channel_store": doc.channel_store}


@frappe.whitelist(methods=["POST"])
def save_category(values: dict | str, name: str | None = None, image_file: str | None = None) -> dict:
	"""Create a category, or change the one named `name`; `image_file` is the person's own upload that becomes its
	picture. Only the fields given change."""
	access.require(MANAGE)
	given = _values(values, CATEGORY_VALUES)
	doc = _doc(CATEGORY, name) if name else frappe.new_doc(CATEGORY)
	if not name and "points" not in given:
		frappe.throw(_("Điểm phải là một số không âm."))
	for field, length in TEXT.items():
		# An empty text is no value, whether the Lark import left "" or the form None: no change to record.
		if field in given and (value := _text(given[field], length) or None) != (doc.get(field) or None):
			doc.set(field, value)
	if "points" in given:
		doc.points = _points(given["points"])
	if "product" in given:
		doc.product = _product(given["product"], doc.product)
	if "active" in given:
		doc.active = _flag(given["active"])
	if "supplier_refs" in given:
		refs = _refs(given["supplier_refs"])
		# Rows set again would show in the Version as every code removed and added back.
		if refs != [{"supplier": r.supplier or "", "ref": r.ref or ""} for r in doc.supplier_refs]:
			doc.set("supplier_refs", refs)
	files = design_task._own_files([image_file], design_task.IMAGE_TYPES) if image_file else []
	if files:
		doc.image = files[0][1]
	elif "image" in given:
		if given["image"] not in (None, "", doc.image):
			frappe.throw(_("Tải ảnh lên trước rồi mới lưu."))
		doc.image = given["image"] or None
	if not doc.category_name:
		frappe.throw(_("Cần tên loại thiết kế."))
	# The unique index ignores case and accents, and so does this lookup.
	if frappe.db.exists(CATEGORY, {"category_name": doc.category_name, "name": ["!=", doc.name or ""]}):
		frappe.throw(_("Đã có loại thiết kế tên {0}.").format(doc.category_name))
	for file, _url in files:
		# Held until the request ends: of two saves sending the same upload, the second finds it taken.
		if not frappe.db.sql(
			"select name from `tabFile` where name = %s and ifnull(attached_to_name, '') = '' for update",
			file,
		):
			frappe.throw(_("Tải ảnh lên trước rồi mới lưu."))
	if name:
		# The Version says who changed what; `save` skips it under tests unless asked.
		doc.save(ignore_version=False)
	else:
		doc.insert()
	for file, _url in files:
		frappe.db.set_value(
			"File",
			file,
			{"attached_to_doctype": CATEGORY, "attached_to_name": doc.name, "attached_to_field": "image"},
		)
	return {"name": doc.name}


@frappe.whitelist(methods=["POST"])
def save_product(values: dict | str, name: str | None = None) -> dict:
	"""Create a product, or change the label and flags of the one named `name`; its code never changes (SKUs carry
	it)."""
	access.require(PRODUCTS)
	given = _values(values, PRODUCT_VALUES)
	if name:
		doc = _doc(PRODUCT, name)
		if given.get("product_code", doc.name) != doc.name:
			frappe.throw(_("Mã sản phẩm không đổi được."))
		# Whoever calls: only a System Manager in the Desk or a script turns a code back on.
		if not doc.active and given.get("active") == 1:
			frappe.throw(_(TURNED_OFF).format(doc.name))
	else:
		code = _text(given.get("product_code"), 40)
		if not code:
			frappe.throw(_("Cần mã sản phẩm."))
		if frappe.db.exists(PRODUCT, code):
			frappe.throw(_("Đã có sản phẩm mã {0}.").format(code))
		doc = frappe.new_doc(PRODUCT)
		doc.product_code = code
	if "label" in given:
		doc.label = _text(given["label"], 140) or None
	for field in ("for_video", "active"):
		if field in given:
			doc.set(field, _flag(given[field]))
	if "product_line" in given:
		doc.product_line = _line(given["product_line"])
	if name:
		doc.save(ignore_version=False)
	else:
		doc.insert()
	return {"name": doc.name}


@frappe.whitelist(methods=["POST"])
def set_product_code(
	categories: list | str, product_code: str, label: str | None = None, product_line: str | None = None
) -> dict:
	"""Give each of `categories` the product code `product_code` and mark it as having its new code. A code that does not
	exist yet is made first, with `label` and `product_line`, as `save_product` makes it; one turned off is refused.
	Only the product owners call it; the categories are the Creative Lead's, so the save skips their DocPerm and changes
	nothing else. Returns the code, whether it was made, how many categories changed and the codes turned off."""
	access.require(PRODUCTS)
	names = categories
	if isinstance(names, str):
		try:
			names = json.loads(names)
		except ValueError:
			names = None
	if (
		not isinstance(names, list)
		or not 0 < len(names) <= MAX_CATEGORIES
		or not all(isinstance(n, str) for n in names)
		or len(set(names)) != len(names)
	):
		frappe.throw(_(INVALID))
	docs = [_doc(CATEGORY, n) for n in names]
	code = _text(product_code, 40)
	if not code:
		frappe.throw(_("Cần mã sản phẩm."))
	# The lookup ignores case as the table does: a code typed in another case is the stored one.
	existing = frappe.db.get_value(PRODUCT, code, ["name", "active"], as_dict=True, for_update=True)
	created = existing is None
	if created:
		values = {"product_code": code, "label": label}
		if product_line not in (None, ""):
			values["product_line"] = product_line
		save_product(values)
	elif not existing.active:
		frappe.throw(_("Sản phẩm {0} đã tắt.").format(existing.name))
	else:
		code = existing.name
	before = {doc.product for doc in docs if doc.product and doc.product != code}
	was_on = set(
		frappe.get_all(PRODUCT, filters={"name": ["in", list(before) or [""]], "active": 1}, pluck="name")
	)
	moved = 0
	for doc in docs:
		if doc.product == code and doc.product_confirmed:
			continue
		doc.product, doc.product_confirmed = code, 1
		doc.flags.confirms_product = True
		doc.save(ignore_permissions=True, ignore_version=False)
		moved += 1
	off = set(
		frappe.get_all(PRODUCT, filters={"name": ["in", list(was_on) or [""]], "active": 0}, pluck="name")
	)
	return {"product": code, "created": created, "moved": moved, "turned_off": sorted(off)}
