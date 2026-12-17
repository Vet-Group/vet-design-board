"""The pure rules of the design tasks of order items (`vet_design_board/design_order.py`): the key that makes a task one
per design and placement, the design store an order item goes to, the text of the brief and the shape of the
customer's brief.

Pure functions, no Frappe."""

import re
import unicodedata
from urllib.parse import urlsplit

# The words of an ask on the order page, and how long the task's brief may be (the page limits its note to 500).
MAX_REQUEST = 1100
# The reasons of an ask (`design_request.REASONS` of vet_erp) in the board's words; another reason stays as it is.
REASON_WORDS = {"Missing file": "Thiếu file", "Wrong file": "File sai", "Needs changes": "Cần chỉnh"}
# A value of a brief that is a link to a picture; the board's sheet uses the same pattern (`design-task-sheet.tsx`).
PHOTO = re.compile(r"^https?://\S+\.(?:jpe?g|png|webp|avif|gif|heic)(?:[?#]\S*)?$", re.IGNORECASE)
# The design kind (`VET Design Category.design_kind`) of the categories an order task is scored by.
ORDER_KIND = "Trả đơn"
# A path to the print file on the NAS as Windows writes it: \\server\share\...
UNC = re.compile(r"^\\\\[^\\/\s]+\\[^\\/\s]+")
NAS_SCHEMES = ("http", "https", "smb")


def order_key(design: str, placement: str) -> str:
	"""The key of the one open task of a placement of a design, shared by every order line that prints it."""
	return f"{design}|{placement}"


def pick_store(
	stores: list[dict], channel_store: str, chosen: str | None, fallback: str | None = None
) -> tuple[str | None, dict | None]:
	"""(the design store, None) the task goes to, or (None, the answer the order page shows instead).

	`stores` are design stores, each with `name`, `label`, `status`, `partner`, `internal` and `channel_store`. Only a live
	store of the company (neither a partner's nor an internal one) whose channel store is `channel_store` is a candidate.
	One candidate is the store; several need `chosen` to be one of them (`{"stores": [...]}` otherwise); none goes to
	`fallback` when there is one and nothing was chosen, and otherwise says so (`{"no_store": channel_store}`)."""
	found = sorted(
		(
			s
			for s in stores
			if s.get("channel_store") == channel_store
			and s.get("status") == "live"
			and not s.get("partner")
			and not s.get("internal")
		),
		key=lambda s: s["name"],
	)
	if not found:
		# A store Fulfillment picked that no longer takes the channel store is asked about again, never swapped silently.
		return (fallback, None) if fallback and not chosen else (None, {"no_store": channel_store})
	if chosen in {s["name"] for s in found}:
		return chosen, None
	if len(found) == 1 and not chosen:
		return found[0]["name"], None
	return None, _asked(found)


def _asked(found: list[dict]) -> dict:
	return {"stores": [{"name": s["name"], "label": s.get("label") or s["name"]} for s in found]}


def request_text(reason: str, note: str | None) -> str:
	"""What the task says it is for: the reason the file is needed, then the note of the person who asked."""
	return "\n".join(part for part in (REASON_WORDS.get(reason, reason), note) if part)[:MAX_REQUEST]


def brief_shape(brief: list[dict]) -> dict:
	"""The shape of the customer's brief of an order item (`[{"name", "value", "hidden"}]` of vet_erp), for a designer who
	has not claimed the task: how many fields are shown, how many of their values are links to a picture, and whether
	anything was typed. Counts only, not even the names of the fields: a channel may put the customer's words there."""
	values = [str(row.get("value") or "").strip() for row in brief if not row.get("hidden")]
	return {
		"fields": len(values),
		"photos": sum(1 for value in values if PHOTO.match(value)),
		"personalized": any(value and not PHOTO.match(value) for value in values),
	}


def is_order_kind(kind: str | None) -> bool:
	"""Whether a category's design kind is the order kind, as typed (spaces around it, another Unicode form)."""
	return unicodedata.normalize("NFC", (kind or "").strip()) == unicodedata.normalize("NFC", ORDER_KIND)


def is_nas_link(text: str | None) -> bool:
	"""Whether `text` is one link to the print file on the NAS: an http(s) or smb URL with a host, or a Windows path
	(`UNC`). The board opens only an http(s) one; the others are shown as text to copy."""
	lines = [line.strip() for line in (text or "").splitlines() if line.strip()]
	if len(lines) != 1:
		return False
	if UNC.match(lines[0]):
		return True
	parts = urlsplit(lines[0])
	return parts.scheme.lower() in NAS_SCHEMES and bool(parts.hostname)
