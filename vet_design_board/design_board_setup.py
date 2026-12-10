"""The names every file of the design board shares, the write gates of its service-only DocTypes, and what is still
missing before a store can work on the board (`readiness`)."""

import re
from collections.abc import Generator
from contextlib import contextmanager

import frappe
from frappe import _
from vet_erp.vet_governance import feature_access
from vet_erp.vet_governance.permissions import UNSCOPED, store_scope

from vet_design_board.core import design_sku as core_sku
from vet_design_board.old_paths import OLD_PATHS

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
PIN = "VET Design Pin"
COMMENT = "VET Design Task Comment"
CREATIVE_LEAD, HR = "VET Creative Lead", "VET HR"

# A service-only DocType saves only while its flag is up; Desk, REST and scripts are refused.
COUNTER_WRITE, SKU_WRITE = "in_design_counter_write", "in_design_sku_write"
TASK_WRITE = "in_design_task_write"
PIN_WRITE = "in_design_pin_write"
COMMENT_WRITE = "in_design_comment_write"
MONTH_WRITE = "in_design_month_write"
# A month of the points: `YYYY-MM`, so that months sort as text.
YEAR_MONTH = re.compile(r"\d{4}-(0[1-9]|1[0-2])")
# A task taken over from Lark is written by the import alone, which also holds the task flag.
IMPORT_FLAG = "in_design_import"

_BOARD = "vet_design_board.screens.design_board."
_TASK = "vet_design_board.design_task."
# What a design partner may call of the board (hook `vet_partner_methods`, read by `partner_access.allowed_methods`);
# every one checks the feature matrix and the partner's stores itself.
PARTNER_METHODS = frozenset(
	{
		*(
			_BOARD + name
			for name in ("options", "board", "column", "rows", "palette", "suggest", "task", "duplicates")
		),
		# The counts of the board by designer and store, under the same gate and store scope.
		"vet_design_board.screens.design_overview.overview",
		# The SKUs of the partner's stores that a new task may reuse (a list under the store scope).
		"vet_design_board.design_sku.lookup",
		# Reference images of a brief are uploaded unattached, then attached by `design_task.create`.
		*(
			_TASK + name
			for name in (
				"create",
				"update",
				"assign",
				"approve",
				"return_",
				"pause",
				"resume",
				"void",
				"revise",
				"annotate",
				# The priority of a task the partner asked for, as for the people of VET who ask.
				"set_priority",
			)
		),
		# Taking back a brief the partner asked for, before any round (`design_withdraw`).
		"vet_design_board.design_withdraw.withdraw",
		# Pins on the images of a round the partner may decide (`design_pins`).
		"vet_design_board.design_pins.add_pin",
		"vet_design_board.design_pins.remove_pin",
		# A comment on a task the partner may read (`design_comment`).
		"vet_design_board.design_comment.add_comment",
	}
)
# ... and, for one release, the same methods by their paths in vet_erp (`old_paths`).
PARTNER_METHODS |= {old for old, new in OLD_PATHS.items() if new in PARTNER_METHODS}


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
	scored = set(
		frappe.get_all(TASK, filters={"status": "done", "points": [">", 0]}, pluck="designer", distinct=True)
	)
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
	feature_access.require("design.points.manage")
	if store_scope() is not UNSCOPED:
		raise frappe.PermissionError
	return missing()
