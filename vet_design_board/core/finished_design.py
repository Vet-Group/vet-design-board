"""The links to a result inside what a designer or Lark wrote beside it. Pure."""

import json
import re
from urllib.parse import urlsplit

MAX_LINKS = 5
LINK = re.compile(r"https?://[^\s<>\"']+", re.IGNORECASE)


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
