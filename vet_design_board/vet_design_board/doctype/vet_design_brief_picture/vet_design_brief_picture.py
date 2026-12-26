# Copyright (c) 2026, VET Group and contributors
# For license information, please see license.txt

"""The small copy of the reference picture the card of a design task shows (`brief_image`): one row a task, named by it. No
role a person holds reads it, in Desk or by REST: its one permission is that of the role of the account Administrator,
since Frappe gives a DocType without any to the System Managers. `design_board.brief_picture` hands the picture out
after it checked who asks. Only `brief_image` writes one, under its flag."""

from frappe.model.document import Document

from vet_design_board.design_board_setup import BRIEF_WRITE, refuse_delete, refuse_unless


class VETDesignBriefPicture(Document):
	def validate(self):
		refuse_unless(BRIEF_WRITE)

	def on_trash(self):
		refuse_delete()

	def before_rename(self, old, new, merge=False):
		refuse_delete()
