"""The links to a result inside what a designer or Lark wrote beside it, and whose store a finished design is of. Pure."""

import json
import re
from urllib.parse import urlsplit

MAX_LINKS = 5
LINK = re.compile(r"https?://[^\s<>\"']+", re.IGNORECASE)


def our_channel_stores(design_stores: list[dict]) -> set[str]:
	"""The channel stores, in lower case, that a design store of ours names and none of a partner. One that no design store
	names is none of them: a partner's whose channel store nobody entered looks the same."""
	named = {True: set(), False: set()}
	for row in design_stores:
		if row.get("channel_store"):
			named[bool(row.get("partner"))].add(row["channel_store"].casefold())
	return named[False] - named[True]


def of_store(owner: dict | None, store: str, ours: bool) -> bool:
	"""Whether a finished task may be told at an order item of the channel store `store` (in lower case). `owner` is the
	design store of the task (`channel_store`, `partner`, `internal`), None for a task without one, and empty for one that
	is not there any more; `ours` says that `store` is one of `our_channel_stores`.

	A task of the same channel store may, unless that is a partner's and the task is ours. One of our internal design store
	may at our own stores alone, never at a partner's or at one nobody knows.
	Any other one is of another store, or nobody knows whose it is: also one without a store, and one whose channel store
	nobody entered."""
	if not owner:
		return False
	if (owner.get("channel_store") or "").casefold() == store:
		return ours or bool(owner.get("partner"))
	return ours and bool(owner.get("internal")) and not owner.get("partner")


def links_of(text: str | None) -> list[str]:
	"""The http(s) links of `text`, each once, without the words around them. One that holds a user name or a password
	is left out."""
	found = []
	for match in LINK.findall(text or ""):
		link = match.rstrip(".,;:!?)]}")
		try:
			parts = urlsplit(link)
			shown = bool(parts.hostname) and "@" not in parts.netloc
		except ValueError:
			shown = False
		if shown and link not in found:
			found.append(link)
	return found[:MAX_LINKS]


def lark_result(legacy_data: str | None) -> str:
	"""The text of the Lark column "Link kết quả" of a legacy task (`lark_board_import.LEGACY_DATA`); nothing else of it."""
	try:
		data = json.loads(legacy_data or "{}")
	except ValueError:
		return ""
	link = data.get("result_link") if isinstance(data, dict) else None
	return link if isinstance(link, str) else ""
