"""The facts of the images a designer hands in with a round, so the seller sees them before deciding without opening
each file: per image its file name, width and height in pixels, DPI when the file carries one, mode and format, whether
any pixel is transparent, and the codes of what may be wrong (`LOW_DPI`, `SMALL`, `UNREADABLE_IMAGE`). Transparency is
a fact, not a warning: some products print a full background.

- `check(task)` fills `file_check` (JSON, a list) on each round of the task with result files and no check yet. Links
  and files that are not images (a PDF) are passed over. Only the header is read, and the pixels only to look for a
  transparent one when the mode can hold one. Pillow's own pixel limit stays: a decompression bomb is an image that
  cannot be opened. An image that cannot be read is logged with the task's name only.
- Queued (`queue`) by `design_task.submit` after the commit; a queue that is down leaves the round unchecked and the
  submission stands. Nothing here gates the decision.
"""

import io
import json
import os

import frappe
from PIL import Image

from vet_erp.vet_design.design_board_setup import ROUND, TASK
from vet_erp.vet_design.task_cover import IMAGE_EXTENSIONS, QUEUE_ERRORS, UNREADABLE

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


def _transparent(image: Image.Image) -> bool:
	"""Whether any pixel is not fully opaque; decodes only an image whose mode can hold transparency."""
	if image.mode not in ("RGBA", "LA", "PA") and "transparency" not in image.info:
		return False
	alpha = image if image.mode in ("RGBA", "LA") else image.convert("RGBA")
	return alpha.getchannel("A").getextrema()[0] < 255


def inspect(name: str, data: bytes) -> dict:
	"""The facts of one image file named `name`. Raises one of `UNREADABLE` when it cannot be read."""
	with Image.open(io.BytesIO(data)) as image:
		width, height = image.size
		dpi = image.info.get("dpi")
		dpi = round(float(dpi[0])) if dpi and float(dpi[0]) > 0 else None  # a TIFF ratio may be 0/0
		found = {
			"file": name,
			"width": width,
			"height": height,
			"dpi": dpi,
			"mode": image.mode,
			"format": image.format,
			"transparent": _transparent(image),
		}
	found["warnings"] = [
		code
		for code, wrong in ((LOW_DPI, dpi and dpi < MIN_DPI), (SMALL, min(width, height) < MIN_SIDE))
		if wrong
	]
	return found


def check(task: str) -> None:
	"""Fill `file_check` on each round of `task` with result files that has none yet."""
	rounds = frappe.get_all(
		ROUND,
		filters={
			"parent": task,
			"parenttype": TASK,
			"result_files": ["is", "set"],
			"file_check": ["is", "not set"],
		},
		fields=["name", "result_files"],
	)
	for row in rounds:
		facts = []
		for url in (row.result_files or "").split("\n"):
			if os.path.splitext(url)[1].lower() not in IMAGE_EXTENSIONS:
				continue
			file = frappe.db.get_value(
				"File",
				{"file_url": url, "attached_to_doctype": TASK, "attached_to_name": task},
				["name", "file_name"],
				as_dict=True,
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
		frappe.db.set_value(ROUND, row.name, "file_check", json.dumps(facts), update_modified=False)


def queue(task: str) -> None:
	"""Check the images of the rounds of `task` after the commit; a queue that is down is no error."""
	try:
		frappe.enqueue(
			"vet_erp.vet_design.file_check.check",
			queue="short",
			enqueue_after_commit=True,
			task=task,
		)
	except QUEUE_ERRORS:
		pass
