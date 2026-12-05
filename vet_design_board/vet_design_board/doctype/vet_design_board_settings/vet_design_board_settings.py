# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""The parameters of the designers' points and bonus (`vet_design.design_points`), the team leader, and the designers
of the board with their Lark code. `last_lark_month` fences the months Lark paid: ERP writes none of them, and once it
holds a month only a System Manager moves it, logged, since moving it reopens or closes months to ERP writes."""

from decimal import Decimal

import frappe
from frappe import _
from frappe.model.document import Document

from vet_erp.vet_design.design_board_setup import SETTINGS, YEAR_MONTH
from vet_erp.vet_governance.sensitive import log_sensitive_action


def _dec(value) -> Decimal:
	return Decimal(str(value or 0))


class VETDesignBoardSettings(Document):
	def validate(self):
		if any(_dec(self.get(f"tier{n}_multiplier")) <= 0 for n in (1, 2, 3)):
			frappe.throw(_("Hệ số của mỗi bậc phải lớn hơn 0."))
		if not _dec(self.tier_min) <= _dec(self.tier1_max) <= _dec(self.tier2_max):
			frappe.throw(_("Tỉ lệ vượt phải tăng dần: tối thiểu, bậc 1, bậc 2."))
		users = [row.user for row in self.designers]
		if len(users) != len(set(users)):
			frappe.throw(_("Mỗi designer chỉ có một dòng."))
		codes = [row.legacy_code.strip() for row in self.designers if (row.legacy_code or "").strip()]
		if len(codes) != len(set(codes)):
			frappe.throw(_("Mã Lark của designer bị trùng."))
		self._check_fence()

	def _check_fence(self):
		before = self.get_doc_before_save()
		old = ((before and before.last_lark_month) or "").strip()
		self.last_lark_month = (self.last_lark_month or "").strip()
		if self.last_lark_month == old:
			return
		if self.last_lark_month and not YEAR_MONTH.fullmatch(self.last_lark_month):
			frappe.throw(_("Tháng cuối của Lark phải có dạng YYYY-MM."))
		if old and "System Manager" not in frappe.get_roles():
			frappe.throw(_("Chỉ System Manager đổi được tháng cuối của Lark."), frappe.PermissionError)
		log_sensitive_action(
			"design_last_lark_month_changed", SETTINGS, f"{old or '-'} -> {self.last_lark_month or '-'}"
		)
