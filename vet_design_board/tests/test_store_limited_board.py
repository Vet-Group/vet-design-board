"""Fulfillment Staff of store A with the records of store B: every whitelisted command of the design board, checked
as vet_erp checks its own (`vet_erp.vet_governance.tests.test_store_limited_staff`), with the board's lists below in
the same three kinds (`vet_erp.vet_governance.tests.store_limited_matrix`) and the board's records of each store.

Paths leave out the leading `vet_design_board.`.
"""

import frappe
from vet_erp.contract import testing
from vet_erp.contract.testing import MATRIX_LIST as LIST
from vet_erp.contract.testing import MATRIX_RECORD as RECORD
from vet_erp.contract.testing import MATRIX_TOKENS as TOKENS
from vet_erp.contract.testing import STORE_A, STORE_B
from vet_erp.contract.testing import STORE_TAG as TAG
from vet_erp.contract.testing import store_bound_row as row

_DTASK = {"task": "@dtask"}

MATRIX = {
	"design_sku.lookup": (LIST, {"query": "MUG"}),
	"design_task.create": (RECORD, {"work_type": "design", "design_store": "@dstore"}),
	"design_task.update": (RECORD, {**_DTASK, "seen_status": "todo", "changes": {"quantity": 2}}),
	"design_task.assign": (RECORD, {**_DTASK, "seen_status": "todo"}),
	"design_task.approve": (RECORD, {**_DTASK, "seen_round": 1}),
	"design_task.return_": (RECORD, {**_DTASK, "seen_round": 1, "reason": "TEST"}),
	"design_task.withdraw_approval": (RECORD, {**_DTASK, "seen_round": 1, "reason": "TEST"}),
	"design_task.pause": (RECORD, {**_DTASK, "seen_status": "todo", "reason": "TEST"}),
	"design_task.resume": (RECORD, _DTASK),
	"design_task.void": (RECORD, {**_DTASK, "seen_status": "todo", "reason": "TEST"}),
	"design_task.cancel_fix": (RECORD, {**_DTASK, "seen_status": "done"}),
	"design_task.revise": (RECORD, {**_DTASK, "request_text": "TEST"}),
	"design_task.annotate": (RECORD, {**_DTASK, "field": "has_sales", "value": 1}),
	"design_task.set_priority": (RECORD, {**_DTASK, "priority": 1}),
	"design_withdraw.withdraw": (RECORD, {**_DTASK, "seen_status": "todo", "reason": "TEST"}),
	"design_comment.add_comment": (RECORD, {"name": "@dtask", "body": "TEST"}),
	"design_pins.add_pin": (
		RECORD,
		{**_DTASK, "round_no": 1, "file_url": "/private/files/none.png", "x": 0.5, "y": 0.5, "note": "TEST"},
	),
	"design_pins.remove_pin": (RECORD, {**_DTASK, "pin": "TEST"}),
	"request_points.extra": (RECORD, {"request": "@drequest"}),
	"request_points.set_category": (RECORD, {"request": "@drequest"}),
	"request_points.set_customer_confirmation": (RECORD, {"request": "@drequest"}),
	"screens.design_board.options": (LIST, {}),
	"screens.design_board.board": (LIST, {}),
	"screens.design_board.column": (LIST, {"status": "todo"}),
	"screens.design_board.changed": (LIST, {"names": ["@dtask"]}),
	"screens.design_board.rows": (LIST, {}),
	"screens.design_board.grid": (LIST, {}),
	"screens.design_board.filter_totals": (LIST, {}),
	"screens.design_board.palette": (LIST, {"q": "MUG"}),
	"screens.design_board.suggest": (LIST, {"field": "q", "filters": {"q": "MUG"}}),
	"screens.design_board.task": (RECORD, {"name": "@dtask"}),
	"screens.design_board.mockup": (RECORD, {"task": "@dtask"}),
	"screens.design_board.duplicates": (LIST, {"design_store": "@dstore", "category": "TEST"}),
	"screens.design_overview.overview": (LIST, {}),
	"screens.design_catalog.stores": (LIST, {}),
}

NO_STORE = {
	"screens.design_catalog.options": "the products and category groups of the design board",
	"screens.design_catalog.categories": "the design categories and their points",
}

# Each refuses the three roles at this statement of its body.
CLOSED = {
	"design_board_setup.readiness": "access.require('design.points.manage')",
	"design_points.set_inputs": "access.require(MANAGE)",
	"design_points.close_month": "access.require(MANAGE)",
	"design_points.reopen_month": "access.require(MANAGE)",
	"design_points.change_category": "doc = design_task._task(task, 'design.points.manage')",
	"design_points.lock_points": "access.require(MANAGE)",
	"design_task.claim": "doc = _task(task, 'design.task.work')",
	"design_task.unclaim": "doc = _task(task, 'design.task.work')",
	"design_task.submit": "doc = _task(task, 'design.task.work')",
	"design_task.edit_submission": "doc = _task(task, 'design.task.work')",
	"design_task.recall_submission": "doc = _task(task, 'design.task.work')",
	"design_task.void_sku": "doc = _task(task, 'design.points.manage')",
	"screens.design_queue.claimable_count": "access.require(WORK)",
	"screens.design_queue.menu_count": "access.require(WORK)",
	"screens.design_queue.summary": "access.require(WORK)",
	"screens.design_points.month": "everyone = _require_reader()",
	"screens.design_points.designer_month": "everyone = _require_reader()",
	"screens.design_points.export_month": "access.require(READ)",
	"screens.design_overview.designer_stats": "access.require(STATS)",
	"screens.design_overview.lead_stats": "access.require(STATS)",
	"screens.design_catalog.save_category": "access.require(MANAGE)",
	"screens.design_catalog.save_product": "access.require(PRODUCTS)",
	"screens.design_catalog.set_product_code": "access.require(PRODUCTS)",
	"screens.design_catalog.points_impact": "access.require(MANAGE)",
	"screens.design_catalog.set_store_channel": "access.require(MANAGE)",
}

# Commands whose answer to the records of the test is the same for a store of the person and for one that does
# not exist (`test_store_limited_staff.SHALLOW`).
SHALLOW = dict.fromkeys(
	(
		*(
			f"design_task.{move}"
			for move in (
				"create",
				"update",
				"assign",
				"approve",
				"return_",
				"withdraw_approval",
				"pause",
				"resume",
				"void",
				"cancel_fix",
				"revise",
				"annotate",
				"set_priority",
			)
		),
		"screens.design_board.task",
		"screens.design_board.mockup",
		"design_withdraw.withdraw",
		"design_comment.add_comment",
		"design_pins.add_pin",
		"design_pins.remove_pin",
	),
	"Fulfillment Staff take no part in the design board",
)


class BoardMatrixCase(testing.MatrixCase):
	"""Beside the records of `MatrixCase`, a design board store of each channel store, a SKU it minted and a task."""

	app, tokens, matrix, no_store, closed, shallow, reads_no_wave = (
		"vet_design_board",
		{**TOKENS, "dstore": "VET Design Store", "dtask": "VET Design Task"},
		MATRIX,
		NO_STORE,
		CLOSED,
		SHALLOW,
		set(),
	)

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		for store in (STORE_B, STORE_A):
			key = cls.facts[store]["key"]
			# A design board store of the channel store, and a SKU it minted.
			design_store = cls._put(
				"VET Design Store",
				store,
				row(
					"VET Design Store",
					f"GS{store[-1]}",
					store_code=f"GS{store[-1]}",
					label=f"TEST {TAG}",
					status="live",
					channel_store=store,
				),
			)
			design_sku = f"MUG-{design_store}1"
			cls._put(
				"VET Design SKU",
				store,
				row(
					"VET Design SKU",
					f"{key}-ds",
					sku=design_sku,
					origin="minted",
					status="active",
					design_store=design_store,
					seq=1,
				),
			)
			cls._put(
				"VET Design Task",
				store,
				row(
					"VET Design Task",
					f"{key}-dt",
					work_type="design",
					design_store=design_store,
					sku=design_sku,
					sku_ref=cls.records["VET Design SKU"][store],
					status="todo",
					requested_by="Administrator",
				),
			)
			cls.facts[store]["design_sku"] = design_sku
		cls.facts[testing.MISSING_STORE]["design_sku"] = f"MUG-{TAG}-missing"
		frappe.db.commit()


class TestEveryCommandIsSorted(BoardMatrixCase, testing.TestEveryCommandIsSorted):
	pass


class TestARecordOfAnotherStore(BoardMatrixCase, testing.TestARecordOfAnotherStore):
	pass


class TestAListOfEveryStore(BoardMatrixCase, testing.TestAListOfEveryStore):
	pass
