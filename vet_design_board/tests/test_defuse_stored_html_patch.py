"""The patch that cleans free text stored before the board neutralised HTML inside JSON (Vet-Group/erp#1101)."""

import json

import frappe

from vet_design_board import design_comment
from vet_design_board.design_board_setup import COMMENT, EVENT, ROUND, TASK
from vet_design_board.patches import defuse_stored_html
from vet_design_board.tests.design_board_testing import SELLER_A
from vet_design_board.tests.test_design_task_flow import TaskCase

ATTACK = '<img src=x onerror="alert(1)">'
COVER = "/private/files/a<b>.png"


class TestDefuseStoredHtml(TaskCase):
	def test_stored_html_is_cleaned_once_and_file_urls_are_left(self):
		task = self.submitted()
		self.as_user(SELLER_A, design_comment.add_comment, task, "Xem lại")
		# Written as the board wrote them before the fix: HTML wrapped in JSON passed the sanitizer unchanged.
		frappe.db.set_value(
			TASK,
			task,
			{
				"request_text": json.dumps({"a": ATTACK}),
				"legacy_data": json.dumps({"level": ATTACK}),
				"cover_source": COVER,
			},
			update_modified=False,
		)
		rows = {
			ROUND: ("return_reason", {"parent": task}),
			EVENT: ("note", {"parent": task}),
			COMMENT: ("body", {"task": task}),
		}
		for doctype, (field, filters) in rows.items():
			frappe.db.set_value(doctype, frappe.db.get_value(doctype, filters), field, json.dumps([ATTACK]))

		changed = defuse_stored_html.execute()

		self.assertGreaterEqual(changed[TASK], 1)
		for doctype in rows:
			self.assertGreaterEqual(changed[doctype], 1, doctype)
		texts = [
			frappe.db.get_value(TASK, task, "request_text"),
			frappe.db.get_value(TASK, task, "legacy_data"),
		]
		texts += [frappe.db.get_value(d, f, field) for d, (field, f) in rows.items()]
		for text in texts:
			self.assertNotIn("onerror", text)
		self.assertIn("level", json.loads(frappe.db.get_value(TASK, task, "legacy_data")))
		self.assertEqual(frappe.db.get_value(TASK, task, "cover_source"), COVER)
		self.assertEqual(set(defuse_stored_html.execute().values()), {0})
