"""The SKU of a design task on the design board: `[VIDEO-]<product>-<store><seq>[#]`, the template of the Lark design Base.

- A store's code is the Lark "ID Store" spelling, hyphens included, and ends with a letter, so `<store><seq>` reads as
  one store's number. A product code is the same grammar, never `VIDEO` itself nor starting with `VIDEO-` (the prefix
  of a video SKU).
- Two store codes must not make the same SKU: `X-ABC` next to `ABC` (product `MUG-X` with `ABC` gives `MUG-X-ABC1`, as
  `MUG` with `X-ABC` does), nor `ABC` next to a legacy code `ABC12` (`ABC` + 123 and `ABC12` + 3 are both `ABC123`).
- A SKU is never parsed back into parts: product and store codes may both contain `-`.
- The number of a store only grows: the next one is past both the last one given and the highest one Lark gave.

Pure functions, no Frappe.
"""

import re
from collections.abc import Iterable

CODE_RE = r"[A-Z0-9]+(?:-[A-Z0-9]+)*"
VIDEO = "VIDEO"
PERSONALIZED = "#"

_CODE = re.compile(CODE_RE)

BAD_CODE = "Mã {0} chỉ gồm chữ in hoa và số, nối bằng một dấu -."
STORE_ENDS_IN_DIGIT = "Mã store {0} phải kết thúc bằng chữ cái."
PRODUCT_IS_VIDEO = "Mã sản phẩm {0} trùng tiền tố VIDEO của SKU video."
SAME_CODE = "Mã store {0} trùng mã {1} đã có."
SUFFIX_OVERLAP = "Mã store {0} và mã {1} có thể tạo ra cùng một SKU (một mã là đuôi của mã kia)."
DIGIT_OVERLAP = "Mã store {0} và mã {1} có thể tạo ra cùng một SKU (mã {1} là {0} thêm số)."


def code_problem(code: str, *, store: bool = False) -> str | None:
	"""None when `code` is a valid product code (or store code, `store=True`); otherwise the sentence saying why not."""
	if not _CODE.fullmatch(code or ""):
		return BAD_CODE.format(code)
	if store:
		return STORE_ENDS_IN_DIGIT.format(code) if code[-1].isdigit() else None
	if code == VIDEO or code.startswith(f"{VIDEO}-"):
		return PRODUCT_IS_VIDEO.format(code)
	return None


def overlap_problem(code: str, others: Iterable[str]) -> str | None:
	"""None when the store code `code` makes no SKU another code in `others` (live or legacy) can also make."""
	for other in others:
		if not other:
			continue
		if other == code:
			return SAME_CODE.format(code, other)
		# A legacy code may end in digits: `X-ABC1` + 2 and `ABC` + 12 behind product `MUG-X` are both `MUG-X-ABC12`.
		for part in {other, other.rstrip("0123456789")} - {""}:
			if code.endswith(f"-{part}") or part.endswith(f"-{code}"):
				return SUFFIX_OVERLAP.format(code, other)
		if other.startswith(code) and other[len(code) :].isdigit():
			return DIGIT_OVERLAP.format(code, other)
	return None


def design_code(store_code: str, seq: int) -> str:
	"""The design code of number `seq` of a store: `ABC` and 61 give `ABC61` (no zero padding, as Lark wrote them)."""
	if seq < 1:
		raise ValueError(f"seq must be at least 1, got {seq}")
	return f"{store_code}{seq}"


def build_sku(product: str, design_code: str, personalized: bool, video: bool) -> str:
	"""`[VIDEO-]<product>-<design_code>[#]`."""
	return f"{f'{VIDEO}-' if video else ''}{product}-{design_code}{PERSONALIZED if personalized else ''}"


def next_seq(last_seq: int, legacy_floor: int) -> int:
	"""The next number of a store: past the last one the ERP gave and the highest one Lark gave."""
	return max(last_seq, legacy_floor) + 1


def legacy_floor(pairs: Iterable[tuple[str, int]]) -> dict[str, int]:
	"""The highest number Lark gave per store code, from (store code, number) pairs; empty codes and numbers below 1
	are skipped."""
	floor: dict[str, int] = {}
	for code, seq in pairs:
		if code and seq > 0:
			floor[code] = max(floor.get(code, 0), seq)
	return floor
