import os
import tempfile
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from vet_design_board import rehearsal

BOARD = "VET Design Board"


class TestRehearsal(IntegrationTestCase):
	def setUp(self):
		# The seed writes rows of fixed names and skips a name that exists: each test starts without them.
		for doctype in (*rehearsal.DOCTYPES, "File"):
			if not frappe.db.get_value("DocType", doctype, "issingle"):
				frappe.db.delete(doctype, {"name": ("like", "rehearsal-%")})

	def test_two_snapshots_of_the_same_rows_compare_equal(self):
		rehearsal.seed()
		with tempfile.TemporaryDirectory() as folder:
			before, after = os.path.join(folder, "before.json"), os.path.join(folder, "after.json")
			rehearsal.snapshot(before)
			rehearsal.snapshot(after)
			rehearsal.compare(before, after, BOARD)

	def test_the_seed_reaches_every_board_table_and_a_file_of_a_task(self):
		before = rehearsal.counts()
		rehearsal.seed()
		after = rehearsal.counts()
		for doctype in rehearsal.DOCTYPES:
			if not frappe.db.get_value("DocType", doctype, "issingle"):
				self.assertEqual(after["rows"][doctype], before["rows"][doctype] + 2, doctype)
		self.assertEqual(
			after["pointing"]["File.attached_to_doctype"], before["pointing"]["File.attached_to_doctype"] + 1
		)

	def test_a_lost_row_a_wrong_module_and_a_wrong_app_are_each_reported(self):
		rehearsal.seed()
		before = rehearsal.counts()
		frappe.db.delete("VET Design Pin", {"name": "rehearsal-vet_design_pin-0"})
		after = rehearsal.counts()
		self.assertEqual(
			rehearsal.problems(before, after, BOARD),
			[
				"rows VET Design Pin: %d before, %d after"
				% (before["rows"]["VET Design Pin"], before["rows"]["VET Design Pin"] - 1)
			],
		)
		wrong = rehearsal.problems(before, before, "VET Design")
		self.assertEqual(len([p for p in wrong if "is in module" in p]), len(rehearsal.DOCTYPES))
		self.assertIn("Module Def 'VET Design' names app None", wrong)

	def test_compare_refuses_two_snapshots_that_differ(self):
		with tempfile.TemporaryDirectory() as folder:
			before, after = os.path.join(folder, "before.json"), os.path.join(folder, "after.json")
			rehearsal.snapshot(before)
			rehearsal.seed()
			rehearsal.snapshot(after)
			with self.assertRaises(frappe.ValidationError):
				rehearsal.compare(before, after, BOARD)

	def test_the_seed_refuses_a_site_that_is_not_disposable(self):
		before = rehearsal.counts()
		with patch(
			"vet_erp.contract.ops.require_disposable_site", side_effect=RuntimeError("not disposable")
		):
			with self.assertRaises(RuntimeError):
				rehearsal.seed()
		self.assertEqual(rehearsal.counts(), before)
