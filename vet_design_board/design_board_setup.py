"""The names every file of the design board shares, the write gates of its service-only DocTypes, and what is still
missing before a store can work on the board (`readiness`)."""

import re
from collections.abc import Generator
from contextlib import contextmanager

import frappe
from frappe import _
from vet_erp.contract import access
from vet_erp.contract.access import UNSCOPED, store_scope

from vet_design_board.core import design_points as core_points
from vet_design_board.core import design_sku as core_sku

STORE, COUNTER, PRODUCT, CATEGORY, SKU = (
	"VET Design Store",
	"VET Design Counter",
	"VET Design Product",
	"VET Design Category",
	"VET Design SKU",
)
TASK, ROUND, EVENT = "VET Design Task", "VET Design Task Round", "VET Design Task Event"
SETTINGS, MONTH = "VET Design Board Settings", "VET Design Month"
REQUEST = "VET Design Request"
ORDER_LINE = "VET Order Line"
# The feature of the Fulfillment people who ask the board for the print file of an order item (`design_order`).
FULFILLMENT = "fulfillment.design_task"
PIN = "VET Design Pin"
COMMENT = "VET Design Task Comment"
BRIEF = "VET Design Brief Picture"
CREATIVE_LEAD, HR = "VET Creative Lead", "VET HR"

# A service-only DocType saves only while its flag is up; Desk, REST and scripts are refused.
COUNTER_WRITE, SKU_WRITE = "in_design_counter_write", "in_design_sku_write"
TASK_WRITE = "in_design_task_write"
PIN_WRITE = "in_design_pin_write"
COMMENT_WRITE = "in_design_comment_write"
BRIEF_WRITE = "in_design_brief_write"
MONTH_WRITE = "in_design_month_write"
# A month of the points: `YYYY-MM`, so that months sort as text.
YEAR_MONTH = re.compile(r"\d{4}-(0[1-9]|1[0-2])")
# A task taken over from Lark is written by the import alone, which also holds the task flag.
IMPORT_FLAG = "in_design_import"


@contextmanager
def writing(flag: str) -> Generator[None]:
	before = frappe.flags.get(flag)
	frappe.flags[flag] = True
	try:
		yield
	finally:
		frappe.flags[flag] = before


def refuse_unless(flag: str) -> None:
	if not frappe.flags.get(flag):
		frappe.throw(_("Bản ghi này chỉ do bảng thiết kế ghi."), frappe.PermissionError)


def refuse_delete() -> None:
	"""Records of the board are never deleted or renamed: SKUs, numbers and tasks point at them."""
	frappe.throw(_("Bản ghi của bảng thiết kế không xoá hay đổi tên được."), frappe.ValidationError)


def missing() -> list[str]:
	"""What keeps the board from working: live stores without a counter, a channel store or a valid code, products
	that categories use but that are inactive, and points settings without a team leader or a designer list that
	misses someone with points."""
	stores = frappe.get_all(STORE, fields=["name", "store_code", "legacy_code", "status", "channel_store"])
	counters = set(frappe.get_all(COUNTER, pluck="name"))
	found = []
	for store in stores:
		if store.status != "live":
			continue
		if store.name not in counters:
			found.append(_("Store {0} chưa có bộ đếm số.").format(store.store_code))
		if not store.channel_store:
			found.append(_("Store {0} chưa gắn store kênh bán.").format(store.store_code))
		others = [c for s in stores if s.name != store.name for c in (s.store_code, s.legacy_code)]
		if problem := core_sku.code_problem(store.store_code, store=True) or core_sku.overlap_problem(
			store.store_code, others
		):
			found.append(problem)
	used = set(frappe.get_all(CATEGORY, filters={"product": ["is", "set"]}, pluck="product"))
	for product in sorted(set(frappe.get_all(PRODUCT, filters={"active": 0}, pluck="name")) & used):
		found.append(_("Sản phẩm {0} đang có loại thiết kế dùng nhưng đã tắt.").format(product))
	settings = frappe.get_single(SETTINGS)
	if not settings.team_leader:
		found.append(_("Cài đặt bảng thiết kế chưa có trưởng nhóm."))
	if not settings.designers:
		found.append(_("Cài đặt bảng thiết kế chưa có designer nào."))
	listed = {row.user for row in settings.designers}
	scored = {
		core_points.points_owner(t.work_type, t.designer, t.first_designer)
		for t in frappe.get_all(
			TASK,
			filters={"status": "done", "points": [">", 0]},
			fields=["work_type", "designer", "first_designer"],
			distinct=True,
		)
	}
	scored |= set(
		frappe.get_all(
			REQUEST, filters={"status": "Accepted", "points": [">", 0]}, pluck="designer", distinct=True
		)
	)
	for designer in sorted(scored - listed - {None, ""}):
		found.append(_("Designer {0} có điểm nhưng chưa có trong cài đặt bảng thiết kế.").format(designer))
	from vet_design_board import design_lark

	found += [f"Lark: {problem}" for problem in design_lark.missing()]
	return found


@frappe.whitelist()
def readiness() -> list[str]:
	"""`missing()` names stores of every channel store, so only a person who sees every store may ask."""
	access.require("design.points.manage")
	if store_scope() is not UNSCOPED:
		raise frappe.PermissionError
	return missing()
