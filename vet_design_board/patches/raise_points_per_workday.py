"""Set what a workday owes from December 2026 (owner decision 2026-12-31): 7.5 points Monday to Friday, 4 on a Saturday.

The settings are read by open months alone, and Lark paid every month up to December, so the first month ERP computes
with them is January 2027. A number somebody already changed by hand stays.
"""

import frappe
from frappe.utils import flt

from vet_design_board.design_board_setup import SETTINGS


def execute() -> None:
	settings = frappe.get_single(SETTINGS)
	if flt(settings.points_per_workday) == 7:
		settings.db_set("points_per_workday", 7.5)
	if not flt(settings.points_per_saturday):
		settings.db_set("points_per_saturday", 4)
