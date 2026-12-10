"""The board's fields on vet_erp's VET Design Request become Custom Fields after a migrate, once vet_erp drops them."""

from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from vet_design_board import request_fields
from vet_design_board.core.request_fields import FIELDNAMES, FIELDS, REQUEST


class TestRequestFields(IntegrationTestCase):
	def test_every_install_and_migrate_runs_it(self):
		for hook in ("after_install", "after_migrate"):
			self.assertIn("vet_design_board.request_fields.ensure", frappe.get_hooks(hook), hook)

	def test_while_vet_erp_ships_the_fields_it_adds_no_custom_field(self):
		if not frappe.db.exists("DocField", {"parent": REQUEST, "fieldname": ["in", FIELDNAMES]}):
			self.skipTest("this erp release no longer ships the fields")
		request_fields.ensure()
		self.assertFalse(frappe.db.exists("Custom Field", {"dt": REQUEST, "fieldname": ["in", FIELDNAMES]}))
		meta = frappe.get_meta(REQUEST, cached=False)
		self.assertFalse(any(meta.get_field(name).get("is_custom_field") for name in FIELDNAMES))

	def test_once_vet_erp_drops_them_it_adds_all_four_with_their_definitions(self):
		# The real swap (same columns, values kept) was checked on a bench; here, what ensure asks Frappe for.
		with (
			patch.object(frappe.db, "exists", return_value=None),
			patch.object(request_fields, "create_custom_fields") as create,
		):
			request_fields.ensure()
		create.assert_called_once_with({REQUEST: [dict(field) for field in FIELDS]}, update=True)
