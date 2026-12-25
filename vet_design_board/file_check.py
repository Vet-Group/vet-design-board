"""The facts of the images a designer hands in with a round, so the seller sees them before deciding without opening
each file: per image its file name, width and height in pixels, DPI when the file carries one, mode and format, whether
any pixel is transparent, and the codes of what may be wrong (`LOW_DPI`, `SMALL`, `UNREADABLE_IMAGE`). Transparency is
a fact, not a warning: some products print a full background.

- `check(task)` fills `file_check` (JSON, a list) on each round of the task with result files and no check yet, the
  newest round first, committing each. Links and files that are not images (a PDF) are passed over. The whole file is
  read; its pixels are decoded only to look for a transparent one, when the mode can hold one and the image has at most
  `print_preflight.MAX_PIXELS` (more is left unknown, `transparent` None). An animated GIF or WebP is judged on its
  first frame. Pillow's own pixel limit stays: a decompression bomb is an image that cannot be opened. An image that
  cannot be read is logged with the task's name only. A bucket that is down leaves that round unchecked for the next
  run and the other rounds go on.
- Queued (`queue`) by `design_task.submit` (and `edit_submission`, which empties the check of the round it changes) after the commit, so the next submission with images also checks an older
  round left unchecked; a queue that is down leaves the round unchecked and the submission stands. Nothing here gates
  the decision.
"""

import io
import json
import os

import frappe
from PIL import Image
from vet_erp.contract.files import MAX_IMAGE_PIXELS as MAX_PIXELS
from vet_erp.contract.storage import StorageUnavailable

from vet_design_board.design_board_setup import ROUND, TASK
from vet_design_board.design_task import MOCKUP
from vet_design_board.task_cover import IMAGE_EXTENSIONS, QUEUE_ERRORS, UNREADABLE

# Print shops ask for 300 DPI; a file that says less was likely exported for a screen.
MIN_DPI = 300
# Below this shortest side a print area comes out soft even at a small print size.
MIN_SIDE = 2000
# The DPI the file carries is under `MIN_DPI`.
LOW_DPI = "low_dpi"
# The shortest side is under `MIN_SIDE` pixels.
SMALL = "small"
# Pillow cannot open it (a decompression bomb included): the seller must open the file before deciding.
UNREADABLE_IMAGE = "unreadable"
# EXIF tag XResolution: without it Pillow gives a JPEG with EXIF a DPI of 72 the file never said.
X_RESOLUTION = 0x011A


def _transparent(image: Image.Image) -> bool:
	"""Whether any pixel is not fully opaque; decodes only an image whose mode can hold transparency."""
	if image.mode not in ("RGBA", "LA", "PA") and "transparency" not in image.info:
		return False
	alpha = image if image.mode in ("RGBA", "LA") else image.convert("RGBA")
	return alpha.getchannel("A").getextrema()[0] < 255


def _dpi(image: Image.Image) -> int | None:
	"""The DPI the file carries, None when it says none."""
	dpi = image.info.get("dpi")
	if (
		image.format == "JPEG"
		and dpi == (72, 72)
		and not image.info.get("jfif_unit")
		and X_RESOLUTION not in image.getexif()
	):
		return None
	return round(float(dpi[0])) if dpi and float(dpi[0]) > 0 else None  # a TIFF ratio may be 0/0


def inspect(name: str, data: bytes) -> dict:
	"""The facts of one image file named `name`. Raises one of `UNREADABLE` when it cannot be read."""
	with Image.open(io.BytesIO(data)) as image:
		width, height = image.size
		dpi = _dpi(image)
		found = {
			"file": name,
			"width": width,
			"height": height,
			"dpi": dpi,
			"mode": image.mode,
			"format": image.format,
			# Read from the header: a larger image is not decoded, as for a card's cover.
			"transparent": _transparent(image) if width * height <= MAX_PIXELS else None,
		}
	found["warnings"] = [
		code
		for code, wrong in ((LOW_DPI, dpi and dpi < MIN_DPI), (SMALL, min(width, height) < MIN_SIDE))
		if wrong
	]
	return found


def _facts(task: str, result_files: str) -> list[dict]:
	"""The facts of each result image of a round. Raises `StorageUnavailable`."""
	facts = []
	for url in result_files.split("\n"):
		if os.path.splitext(url)[1].lower() not in IMAGE_EXTENSIONS:
			continue
		# A mockup of another round with the same bytes has the same URL: it is not the result.
		file = next(
			(
				f
				for f in frappe.get_all(
					"File",
					filters={"file_url": url, "attached_to_doctype": TASK, "attached_to_name": task},
					fields=["name", "file_name", "attached_to_field"],
				)
				if f.attached_to_field != MOCKUP
			),
			None,
		)
		name = file.file_name if file else os.path.basename(url)
		try:
			if not file:
				raise FileNotFoundError
			facts.append(inspect(name, frappe.get_doc("File", file.name).get_content(encodings=[])))
		except UNREADABLE as error:
			# The task's name only: the URL of an upload keeps its file name.
			frappe.log_error(
				title="Design round image not checked", message=f"{task}: {type(error).__name__}"
			)
			facts.append({"file": name, "warnings": [UNREADABLE_IMAGE]})
	return facts


def _commit() -> None:
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- each round, so one that fails later does not undo it


def check(task: str) -> None:
	"""Fill `file_check` on each round of `task` with result files that has none yet, the newest first."""
	rounds = frappe.get_all(
		ROUND,
		filters={
			"parent": task,
			"parenttype": TASK,
			"result_files": ["is", "set"],
			"file_check": ["is", "not set"],
		},
		fields=["name", "result_files"],
		order_by="round_no desc",
	)
	for row in rounds:
		try:
			facts = _facts(task, row.result_files)
		except StorageUnavailable:
			frappe.log_error(title="Design round image not checked", message=f"{task}: StorageUnavailable")
			continue
		# Only on the images read: the designer may have changed the round meanwhile (`design_task.edit_submission`).
		frappe.db.sql(
			"update `tabVET Design Task Round` set file_check = %s "
			"where name = %s and result_files = %s and ifnull(file_check, '') = ''",
			(json.dumps(facts), row.name, row.result_files),
		)
		_commit()


def queue(task: str) -> None:
	"""Check the images of the rounds of `task` after the commit; a queue that is down is no error."""
	try:
		frappe.enqueue(
			"vet_design_board.file_check.check",
			queue="short",
			enqueue_after_commit=True,
			task=task,
		)
	except QUEUE_ERRORS:
		pass
