"""The catalog of the design board ("Danh mục thiết kế"): the design categories (`VET Design Category`), what each kind
of design work is worth in points, and the products whose codes start a SKU (`VET Design Product`).

- `options()`: every product and the group names categories use;
- `categories(filters, q, page, page_size, order_by)`: one page of categories, each with its suppliers' codes;
- `save_category(values, name, image_file)` and `save_product(values, name)`: create one, or change one. A record is
  turned off, never deleted (`design_board_setup.refuse_delete`).

A read needs `design.board.read` and goes through `frappe.get_list`, so the DocPerms decide too. A write needs
`design.catalog.manage`, then the DocPerm of the DocType (the save checks it), and keeps its history as a Version
(`track_changes`); a change of a category's points is also a Sensitive Action Log row, since points are pay.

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

from vet_erp.vet_design import design_task
from vet_erp.vet_design.design_board_setup import CATEGORY, PRODUCT
from vet_erp.vet_governance import feature_access
from vet_erp.vet_governance.sensitive import log_sensitive_action
from vet_erp.vet_workspace.screens import base, design_board

READ, MANAGE = "design.board.read", "design.catalog.manage"
REF = "VET Design Category Ref"
ROW_FIELDS = [
	"name",
	"category_name",
	"design_kind",
	"product",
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
PRODUCT_VALUES = frozenset({"product_code", "label", "for_video", "active"})
FILTERS = ("product", "group_name", "active")
SORTS = ("category_name", "points", "product", "group_name", "modified")
MAX_REFS = 50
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
	"""The product a category links to: none, its current one, or another that exists and is in use."""
	if value in (None, ""):
		return None
	active = frappe.db.get_value(PRODUCT, value, "active") if isinstance(value, str) else None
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


def _doc(doctype: str, name):
	if not isinstance(name, str) or not frappe.db.exists(doctype, name):
		frappe.throw(_("Không tìm thấy bản ghi này."))
	return frappe.get_doc(doctype, name)


@frappe.whitelist()
def options() -> dict:
	feature_access.require(READ)
	return {
		"products": frappe.get_list(
			PRODUCT, fields=["name", "label", "for_video", "active"], order_by="name asc", limit_page_length=0
		),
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
	page_size: int = base.DEFAULT_PAGE_SIZE,
	order_by: str | None = None,
) -> dict:
	feature_access.require(READ)
	where = base.parse_filters(filters, FILTERS)
	if q not in (None, ""):
		if not isinstance(q, str):
			frappe.throw(_(INVALID))
		where.append(["category_name", "like", "%" + design_board._like_start(q.strip())])
	out = base.paged(
		CATEGORY,
		fields=ROW_FIELDS,
		filters=where,
		sort=base.parse_sort(order_by, SORTS, "category_name asc"),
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


@frappe.whitelist(methods=["POST"])
def save_category(values: dict | str, name: str | None = None, image_file: str | None = None) -> dict:
	"""Create a category, or change the one named `name`; `image_file` is the person's own upload that becomes its
	picture. Only the fields given change."""
	feature_access.require(MANAGE)
	given = _values(values, CATEGORY_VALUES)
	doc = _doc(CATEGORY, name) if name else frappe.new_doc(CATEGORY)
	if not name and "points" not in given:
		frappe.throw(_("Điểm phải là một số không âm."))
	before = float(doc.points or 0)
	for field, length in TEXT.items():
		if field in given:
			doc.set(field, _text(given[field], length) or None)
	if "points" in given:
		doc.points = _points(given["points"])
	if "product" in given:
		doc.product = _product(given["product"], doc.product)
	if "active" in given:
		doc.active = _flag(given["active"])
	if "supplier_refs" in given:
		doc.set("supplier_refs", _refs(given["supplier_refs"]))
	files = design_task._own_files([image_file]) if image_file else []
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
	if name and before != doc.points:
		log_sensitive_action(
			"design_category_points_changed",
			f"{CATEGORY}/{doc.name}",
			f"{doc.category_name}: {before:g} -> {doc.points:g}",
		)
	return {"name": doc.name}


@frappe.whitelist(methods=["POST"])
def save_product(values: dict | str, name: str | None = None) -> dict:
	"""Create a product, or change the label and flags of the one named `name`; its code never changes (SKUs carry
	it)."""
	feature_access.require(MANAGE)
	given = _values(values, PRODUCT_VALUES)
	if name:
		doc = _doc(PRODUCT, name)
		if given.get("product_code", doc.name) != doc.name:
			frappe.throw(_("Mã sản phẩm không đổi được."))
	else:
		code = _text(given.get("product_code"), 140)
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
	if name:
		doc.save(ignore_version=False)
	else:
		doc.insert()
	return {"name": doc.name}
