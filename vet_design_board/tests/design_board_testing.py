"""Shared pieces of the design board tests: two channel stores, the people of the board (two sellers each scoped to
one store, a designer, the creative lead, HR, someone outside the board), the product `MUG` and a category worth two
points. Every test runs inside a savepoint that is rolled back after it, so each one starts from the same stores."""

import io
import os

import frappe
from frappe.tests import IntegrationTestCase
from PIL import Image
from vet_erp.contract import testing

from vet_design_board import design_task
from vet_design_board.design_board_setup import (
	CATEGORY,
	CREATIVE_LEAD,
	HR,
	PRODUCT,
	SKU,
	SKU_WRITE,
	STORE,
	writing,
)

CHANNEL_A, CHANNEL_B = "DESBOARD-A", "DESBOARD-B"
# The people of the board, made on first read (`__getattr__` below) and never at import: `testing.email` loads vet_erp's
# test helpers, which refuse a site that runs no tests, and vet_erp's migrate check imports this module on every site
# to resolve `vet_contract.E2E_SEEDS`.
PEOPLE = {
	"SELLER_A": "seller-a",
	"SELLER_B": "seller-b",
	"DRAWER": "drawer",
	"LEAD": "lead",
	"LEAD_SELLER": "lead-seller",
	"HR_USER": "hr",
	"OUTSIDER": "outsider",
}


def __getattr__(name: str) -> str:
	if name in PEOPLE:
		return testing.email(f"desboard-{PEOPLE[name]}")
	raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


CATEGORY_NAME = "Mug thường"


def picture(kind: str = "PNG", size: tuple[int, int] = (8, 8)) -> bytes:
	"""An image of its own bytes each time: Frappe gives two uploads of the same bytes one URL."""
	out = io.BytesIO()
	Image.new("RGB", size, tuple(os.urandom(3))).save(out, kind)
	return out.getvalue()


def phone_jpeg() -> bytes:
	"""A JPEG that holds a second picture, as a phone writes one with a gain map: Pillow names it MPO."""
	out = io.BytesIO()
	first, second = (Image.new("RGB", (600, 400), tuple(os.urandom(3))) for _ in range(2))
	first.save(out, "MPO", save_all=True, append_images=[second])
	return out.getvalue()


def private_upload(data: bytes, name: str = "mockup.png", **values):
	"""A File of the session user with `data`, private and attached to nothing unless `values` say otherwise."""
	return frappe.get_doc(
		{"doctype": "File", "file_name": name, "content": data, "is_private": 1, **values}
	).insert(ignore_permissions=True)


def not_mockups() -> dict[str, tuple[bytes, str]]:
	"""Uploads whose name says a picture a mockup may be and whose bytes say otherwise, by what is wrong."""
	return {
		"text": (b"not a picture " + os.urandom(4).hex().encode(), "mockup.png"),
		"GIF": (picture("GIF"), "mockup.png"),
		"BMP": (picture("BMP"), "mockup.png"),
		"TIFF": (picture("TIFF"), "mockup.png"),
		"PNG named JPG": (picture("PNG"), "mockup.jpg"),
	}


def channel_store(code: str) -> None:
	if not frappe.db.exists("VET Channel Store", code):
		frappe.get_doc(
			{
				"doctype": "VET Channel Store",
				"store_code": code,
				"shop_domain": f"{code.lower()}.myshopify.com",
				"api_version": "2026-07",
				"credential_ref": "unused",
				"webhook_secret_ref": "unused",
				"is_sandbox": 1,
			}
		).insert(ignore_permissions=True)


def order_item(order: str, sku: str, state: str = "Ready") -> None:
	"""An item of `order` for `sku`, written as it is (no order, no hooks): what a SKU's sales are counted from."""
	frappe.get_doc(
		{
			"doctype": "VET Order Line",
			"order": order,
			"channel_line_id": frappe.generate_hash(length=10),
			"quantity": 1,
			"sku": sku,
			"state": state,
		}
	).db_insert()


class DesignBoardCase(IntegrationTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		for role in (CREATIVE_LEAD, HR):
			if not frappe.db.exists("Role", role):
				frappe.get_doc({"doctype": "Role", "role_name": role}).insert(ignore_permissions=True)
		for code in (CHANNEL_A, CHANNEL_B):
			channel_store(code)
		for person, roles in (
			("SELLER_A", ("VET Seller",)),
			("SELLER_B", ("VET Seller",)),
			("DRAWER", ("VET Designer",)),
			("LEAD", (CREATIVE_LEAD,)),
			# Asks for designs as a Seller (which holds `design.task.create` and `design.task.decide`, in the stores of its
			# grants below) and hears of submissions as a Creative Lead. Whether the Lead role alone holds the two
			# features is vet_erp's to say, and no test here rests on it.
			("LEAD_SELLER", ("VET Seller", CREATIVE_LEAD)),
			("HR_USER", (HR,)),
			("OUTSIDER", ("VET Finance",)),
		):
			testing.make_user(__getattr__(person), roles)
		for user, store in (
			(__getattr__("SELLER_A"), CHANNEL_A),
			(__getattr__("SELLER_B"), CHANNEL_B),
			# A Seller with no grant is limited to no store, and the Lead role does not widen that.
			(__getattr__("LEAD_SELLER"), CHANNEL_A),
			(__getattr__("LEAD_SELLER"), CHANNEL_B),
		):
			frappe.get_doc(
				{"doctype": "User Permission", "user": user, "allow": "VET Channel Store", "for_value": store}
			).insert(ignore_permissions=True)
		if not frappe.db.exists(PRODUCT, "MUG"):
			frappe.get_doc({"doctype": PRODUCT, "product_code": "MUG", "label": "Mug"}).insert(
				ignore_permissions=True
			)
		if not frappe.db.exists(CATEGORY, {"category_name": CATEGORY_NAME}):
			frappe.get_doc(
				{"doctype": CATEGORY, "category_name": CATEGORY_NAME, "product": "MUG", "points": 2}
			).insert(ignore_permissions=True)

	def setUp(self):
		super().setUp()
		frappe.set_user("Administrator")
		frappe.db.savepoint("design_board_case")
		self.addCleanup(self._undo)

	def _undo(self):
		frappe.set_user("Administrator")
		frappe.db.rollback(save_point="design_board_case")
		frappe.local.message_log = []

	def as_user(self, user, func, *args, **kwargs):
		frappe.set_user(user)
		try:
			return func(*args, **kwargs)
		finally:
			frappe.set_user("Administrator")

	def store(self, code: str, channel: str | None = CHANNEL_A, *, live: bool = True, **values):
		"""A board store; live as a new store with no Lark history unless `live=False`."""
		return frappe.get_doc(
			{
				"doctype": STORE,
				"store_code": code,
				"label": f"Store {code}",
				"channel_store": channel,
				"status": "live" if live else "legacy",
				"no_lark_history": 1 if live else 0,
				**values,
			}
		).insert(ignore_permissions=True)

	def legacy_row(self, sku: str, store: str | None = None, seq: int = 0, **values):
		"""A registry row taken over from Lark."""
		with writing(SKU_WRITE):
			return frappe.get_doc(
				{"doctype": SKU, "sku": sku, "origin": "legacy", "design_store": store, "seq": seq, **values}
			).insert(ignore_permissions=True)

	def counter(self, store: str) -> frappe._dict:
		return frappe.db.get_value(
			"VET Design Counter", store, ["last_seq", "legacy_floor", "floor_set_at"], as_dict=True
		)


# The design stores of the persona E2E suite (`vet_workspace/tests/e2e_fixture.py`, which seeds the board through
# `vet_contract.E2E_SEEDS`): one of the seller's channel store, one of the other store, which the seller must never see.
E2E_STORES = {"store": "E2EDS", "other_store": "E2EOS"}


def seed_e2e(run_as, channel_stores: tuple[str, str]) -> dict:
	"""The two live design stores of the persona E2E suite on `channel_stores`, the product `MUG` and a category of two
	points, and one task per column of the board made through the real service by the seller and the designer, plus
	one task of the other store. `run_as(persona, func, *args, **kwargs)` calls as a persona of the suite. Returns the
	stores and the task of each column (and `other`) by name, under `design_board`."""
	for code, channel in (
		(E2E_STORES["store"], channel_stores[0]),
		(E2E_STORES["other_store"], channel_stores[1]),
	):
		frappe.get_doc(
			{
				"doctype": STORE,
				"store_code": code,
				"label": code,
				"channel_store": channel,
				"status": "live",
				"no_lark_history": 1,
			}
		).insert(ignore_permissions=True)
	if not frappe.db.exists(PRODUCT, "MUG"):
		frappe.get_doc({"doctype": PRODUCT, "product_code": "MUG", "label": "Mug"}).insert(
			ignore_permissions=True
		)
	category = frappe.db.get_value(CATEGORY, {"category_name": CATEGORY_NAME}) or (
		frappe.get_doc({"doctype": CATEGORY, "category_name": CATEGORY_NAME, "product": "MUG", "points": 2})
		.insert(ignore_permissions=True)
		.name
	)

	# A general design task is claimed only by the designer it was given to (`flow.claim_problem`).
	designer = run_as("designer", lambda: frappe.session.user)

	def new(persona: str | None = "seller", store: str = E2E_STORES["store"], **values) -> str:
		brief = {"work_type": "design", "design_store": store, "category": category, "theme": "E2E", **values}
		# No persona: the seed's own user (Administrator), who sees every store.
		made = run_as(persona, design_task.create, **brief) if persona else design_task.create(**brief)
		return made["task"]

	def handed_in() -> str:
		task = new(designer=designer)
		run_as("designer", design_task.claim, task, "todo")
		run_as("designer", design_task.submit, task, "in_progress", result_links="https://example.test/e2e")
		return task

	tasks = {
		"todo": new(),
		"in_progress": new(designer=designer),
		"submitted": handed_in(),
		"returned": handed_in(),
	}
	run_as("designer", design_task.claim, tasks["in_progress"], "todo")
	run_as("seller", design_task.return_, tasks["returned"], 1, "Đổi màu chữ")
	tasks["done"] = handed_in()
	run_as("seller", design_task.approve, tasks["done"], 1)
	tasks["paused"] = new()
	run_as("seller", design_task.pause, tasks["paused"], "todo", "Chờ khách xác nhận")
	# No persona of the suite asks in the other store.
	tasks["other"] = new(None, E2E_STORES["other_store"])
	return {"design_board": {**E2E_STORES, "tasks": tasks}}
