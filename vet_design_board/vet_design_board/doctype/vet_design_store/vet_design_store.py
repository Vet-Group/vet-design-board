# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""A store of the design board. Its code makes the SKUs and its counter (made with it) numbers them, so it is never
deleted or renamed.

It starts `legacy` (its tasks are still on Lark) and goes `live` once: the go-live gate checks that the code can make
SKUs no other code makes, and that the counter's floor comes from a Lark dump taken after the store's Lark tables were
frozen, unless the store never had one. From then on the moment it went live, its number then and the freeze time are
fixed, and the store never goes back to `legacy`; `closed` only stops new tasks."""

import frappe
from frappe import _
from frappe.model.document import Document
from frappe.utils import cint, get_datetime, now_datetime
from vet_erp.contract import access

from vet_design_board.core import design_sku as core_sku
from vet_design_board.design_board_setup import COUNTER, COUNTER_WRITE, SKU, STORE, refuse_delete, writing


def _same(a, b) -> bool:
	return (get_datetime(a) if a else None) == (get_datetime(b) if b else None)


class VETDesignStore(Document):
	def validate(self):
		before = self.get_doc_before_save()
		if before and before.status != "legacy" and self.status == "legacy":
			frappe.throw(_("Store đã mở hoặc đã đóng thì không quay lại trạng thái cũ được."))
		if before and before.live_at:
			changed = [f for f in ("live_at", "lark_frozen_at") if not _same(self.get(f), before.get(f))]
			if cint(self.floor_at_live) != cint(before.floor_at_live):
				changed.append("floor_at_live")
			if changed:
				labels = ", ".join(self.meta.get_label(f) for f in changed)
				frappe.throw(_("Không đổi được {0} khi store đã mở trên ERP.").format(labels))
		else:
			# Written by the gate alone, whatever a REST save sends.
			self.live_at, self.floor_at_live = None, 0
		if self.no_lark_history and (not before or not before.no_lark_history):
			if frappe.db.exists(SKU, {"design_store": self.name, "origin": "legacy"}):
				frappe.throw(_("Store này đã có SKU từ Lark, không đánh dấu là store mới được."))
		self._check_internal()
		self._check_partner_channel(before)
		if self.status == "live" and not (before and before.live_at):
			self._go_live()

	def _check_internal(self):
		"""Every staff member sees an internal store through its channel store, so that channel store is its own: an
		internal store has one, is not a partner's, and shares it with no store that is not internal (nor the reverse)."""
		if self.internal and (self.partner or not self.channel_store):
			frappe.throw(_("Store nội bộ cần một channel store riêng và không là store của đối tác."))
		if self.channel_store and frappe.db.exists(
			STORE,
			{
				"name": ["!=", self.name],
				"channel_store": self.channel_store,
				"internal": 0 if self.internal else 1,
			},
		):
			frappe.throw(_("Store nội bộ và store khác không dùng chung một channel store."))

	def _check_partner_channel(self, before):
		"""A partner's store and a store of the company share no channel store: the partner's scope is that channel store
		(`design_scope`), so the partner would read the company's tasks on it (`sso._vet_stores_of_partner`). Checked when
		the store is made or its channel store or partner flag changes, so an old row saves as before.

		shortcut: a partner login granted a channel store before its partner design store exists is not seen here (erp
		SSO refuses it at the next sync); upgrade with a contract helper for the partners' User Permissions."""
		if not self.channel_store:
			return
		if (
			before
			and before.channel_store == self.channel_store
			and bool(before.partner) == bool(self.partner)
		):
			return
		if frappe.db.exists(
			STORE,
			{
				"name": ["!=", self.name],
				"channel_store": self.channel_store,
				"partner": 0 if self.partner else 1,
			},
		):
			frappe.throw(
				_("Store kênh bán này đã được một store của công ty dùng, store đối tác không dùng chung.")
				if self.partner
				else _(
					"Store kênh bán này đã dành cho một store đối tác, store của công ty không dùng chung."
				)
			)

	def _go_live(self):
		counter = frappe.db.get_value(
			COUNTER, self.name, ["last_seq", "legacy_floor", "floor_set_at"], as_dict=True
		) or frappe._dict(last_seq=0, legacy_floor=0, floor_set_at=None)
		problems = [p for p in (core_sku.code_problem(self.store_code, store=True), self._overlap()) if p]
		if self.no_lark_history:
			# A Lark row with no store still carries the code in its SKU:
			# `[VIDEO-]<product>-<code><number>[-<designer>][#]`.
			if frappe.db.sql(
				"select name from `tabVET Design SKU` where sku regexp %s limit 1",
				(f"-{self.store_code}[0-9]+(-|#|$)",),
			):
				problems.append(_("Lark đã cấp SKU mang mã này"))
		else:
			if not self.lark_frozen_at:
				problems.append(_("chưa ghi giờ khoá bảng Lark"))
			elif not counter.floor_set_at or get_datetime(counter.floor_set_at) < get_datetime(
				self.lark_frozen_at
			):
				problems.append(_("số cao nhất chưa lấy từ bản Lark sau giờ khoá"))
		if problems:
			frappe.throw(_("Store chưa đủ điều kiện mở trên ERP: {0}.").format("; ".join(problems)))
		self.live_at = now_datetime()
		self.floor_at_live = max(cint(counter.last_seq), cint(counter.legacy_floor))

	def _overlap(self) -> str | None:
		"""The code of another store that makes a SKU this code makes; one of a store the person may not see is not
		named."""
		seen, hidden = [], []
		for row in frappe.get_all(
			STORE, filters={"name": ["!=", self.name]}, fields=["name", "store_code", "legacy_code"]
		):
			(seen if access.store_readable(STORE, row.name) else hidden).extend(
				(row.store_code, row.legacy_code)
			)
		if problem := core_sku.overlap_problem(self.store_code, seen):
			return problem
		if core_sku.overlap_problem(self.store_code, hidden):
			return _("mã trùng với mã của một store khác")
		return None

	def after_insert(self):
		with writing(COUNTER_WRITE):
			frappe.get_doc({"doctype": COUNTER, "design_store": self.name}).insert(ignore_permissions=True)

	def on_trash(self):
		refuse_delete()

	def before_rename(self, old, new, merge=False):
		refuse_delete()
