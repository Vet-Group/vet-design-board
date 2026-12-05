"""The cover of a design task's card on the board: a small WebP of one of the task's images in the public preview
bucket (`thumb_store`, secret `r2_thumbs`), so the board shows a picture without loading files of several megabytes.

- `pick(task)`: the image, images only (`IMAGE_EXTENSIONS`, any case), from the first source that has one: the newest
  round handed in on the ERP with an image result, then the Lark columns "Ảnh kết quả", "Mẫu gốc", "Ảnh tham khảo".
  Never the customer's photo (`lark_customer_photo`) nor an image of the brief: either may be a photo of the customer.
  Only Files attached to the task count, and a file above `MAX_BYTES` is passed over.
- `refresh(task)`: makes the preview of the picked image once it changed, and keeps on the task its private URL
  (`cover_source`) and the object key of the preview (`cover_thumb`). The key is `<namespace>/<sha256 of the source
  bytes>/cover/1.webp`: nobody guesses it from outside, and the same image makes the same object. An image that cannot
  be read leaves the task with no cover (the card shows its placeholder) and an Error Log of the task's name only. A
  site without the bucket does nothing.
- Queued (`queue`) when the Lark copy attaches a file to a task (`lark_board_attachments`) and when
  `design_task.submit` attaches the results of a round.
- `backfill(limit)` refreshes every task that has an image a cover may come from or a cover; `enqueue_backfill()` runs
  it on the long queue (`docs/runbooks/design-board.md`).
"""

import hashlib
import io
import os
import warnings

import frappe
from PIL import Image, ImageOps, UnidentifiedImageError
from redis.exceptions import RedisError

from vet_erp.storage import StorageUnavailable
from vet_erp.vet_design import design_task, thumb_store
from vet_erp.vet_design.design_board_setup import ROUND, TASK

IMAGE_EXTENSIONS = frozenset({".png", ".jpg", ".jpeg", ".webp", ".gif"})
# The Lark columns a cover may come from, in order; never "Ảnh khách" (`lark_customer_photo`).
LARK_FIELDS = ("lark_result", "lark_original", "lark_reference")
MAX_BYTES = 40 * 1024 * 1024
SIDE = 640
QUALITY = 72
SIZE, VERSION, CONTENT_TYPE = "cover", "1", "image/webp"
CHUNK = 50  # tasks of the backfill per commit
BACKFILL_SECONDS = 6 * 3600
QUEUE_ERRORS = (RedisError, frappe.exceptions.QueueOverloaded)
UNREADABLE = (
	Image.DecompressionBombError,
	Image.DecompressionBombWarning,
	UnidentifiedImageError,
	OSError,
	SyntaxError,
	ValueError,
	StorageUnavailable,
)


def _is_image(url: str | None) -> bool:
	return os.path.splitext(url or "")[1].lower() in IMAGE_EXTENSIONS


def _source(task: str) -> frappe._dict | None:
	"""The File the cover of `task` is made from (`pick`)."""
	files = [
		f
		for f in frappe.get_all(
			"File",
			filters={"attached_to_doctype": TASK, "attached_to_name": task, "is_folder": 0},
			fields=["name", "file_url", "file_size", "attached_to_field"],
			order_by="creation asc",
		)
		if _is_image(f.file_url) and (f.file_size or 0) <= MAX_BYTES
	]
	by_url = {f.file_url: f for f in files}
	rounds = frappe.get_all(
		ROUND,
		filters={"parent": task, "parenttype": TASK},
		fields=["result_files"],
		order_by="round_no desc",
	)
	for found in rounds:
		for url in (found.result_files or "").split("\n"):
			if url in by_url:
				return by_url[url]
	for field in LARK_FIELDS:
		for f in files:
			if f.attached_to_field == field:
				return f
	return None


def pick(task: str) -> str | None:
	"""The private URL of the image the cover of `task` is made from, None when it has none."""
	found = _source(task)
	return found.file_url if found else None


def _has_alpha(image: Image.Image) -> bool:
	return image.mode in ("RGBA", "LA", "PA") or (image.mode == "P" and "transparency" in image.info)


def _webp(data: bytes) -> bytes:
	"""The preview of an image: upright, within `SIDE` x `SIDE`, WebP."""
	with warnings.catch_warnings():
		warnings.simplefilter("error", Image.DecompressionBombWarning)
		with Image.open(io.BytesIO(data)) as opened:
			opened.draft("RGB", (SIDE, SIDE))  # a JPEG is decoded at a fraction of its size
			upright = ImageOps.exif_transpose(opened)
			image = upright.convert("RGBA" if _has_alpha(upright) else "RGB")
	image.thumbnail((SIDE, SIDE))
	out = io.BytesIO()
	image.save(out, "WEBP", quality=QUALITY)
	return out.getvalue()


def refresh(task: str) -> str | None:
	"""Make the cover of `task` from the image `pick` names, unless it is the one the cover was made from. Returns
	`made`, `cleared` (no image any more), `failed` (the image could not be read or stored: no cover) or
	`unchanged`; None when the site has no preview bucket or no such task."""
	if not thumb_store.enabled():
		return None
	stored = frappe.db.get_value(TASK, task, ["name", "cover_source"], as_dict=True)
	if not stored:
		return None
	source = _source(task)
	url = source.file_url if source else None
	if url == (stored.cover_source or None):
		return "unchanged"
	if source is None:
		design_task.set_cover(task, None, None)
		return "cleared"
	try:
		data = frappe.get_doc("File", source.name).get_content(encodings=[])
		if len(data) > MAX_BYTES:
			raise ValueError("larger than a cover is made from")
		key = thumb_store.object_key(hashlib.sha256(data).hexdigest(), SIZE, VERSION, CONTENT_TYPE)
		thumb_store.put(key, _webp(data), CONTENT_TYPE)
	except UNREADABLE as error:
		# The task's name only: the URL of an upload keeps its file name.
		frappe.log_error(title="Design card cover not made", message=f"{task}: {type(error).__name__}")
		design_task.set_cover(task, None, None)
		return "failed"
	design_task.set_cover(task, url, key)
	return "made"


def queue(task: str) -> None:
	"""Refresh the cover of `task` after the commit, once however many files arrive meanwhile. Nothing when the site has
	no preview bucket; a queue that is down only leaves the cover to the backfill."""
	if not thumb_store.enabled():
		return
	try:
		frappe.enqueue(
			"vet_erp.vet_design.task_cover.refresh",
			queue="short",
			job_id=f"design-cover:{task}",
			deduplicate=True,
			enqueue_after_commit=True,
			task=task,
		)
	except QUEUE_ERRORS:
		pass


def _commit() -> None:
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- one chunk of a backfill that resumes where it stopped


def backfill(limit: int | None = None) -> dict:
	"""Refresh the cover of every task with an image a cover may come from, or with a cover; a commit every `CHUNK`
	tasks. Run again, it makes only what changed since. Counts only; all zero on a site without the bucket."""
	counts = dict.fromkeys(("checked", "made", "cleared", "failed", "unchanged"), 0)
	if not thumb_store.enabled():
		return counts
	tasks = sorted(
		set(
			frappe.get_all(
				"File",
				filters={"attached_to_doctype": TASK, "attached_to_field": ["in", LARK_FIELDS]},
				pluck="attached_to_name",
			)
		)
		| set(
			frappe.get_all(ROUND, filters={"parenttype": TASK, "result_files": ["is", "set"]}, pluck="parent")
		)
		| set(frappe.get_all(TASK, filters={"cover_source": ["is", "set"]}, pluck="name"))
	)
	for done, task in enumerate(tasks[:limit] if limit else tasks, 1):
		outcome = refresh(task)
		counts["checked"] += 1
		if outcome:
			counts[outcome] += 1
		if done % CHUNK == 0:
			_commit()
	_commit()
	return counts


def enqueue_backfill(limit: int | None = None) -> dict:
	"""`backfill` on the long queue; one at a time."""
	job = frappe.enqueue(
		"vet_erp.vet_design.task_cover.backfill",
		queue="long",
		timeout=BACKFILL_SECONDS,
		job_id="design-cover-backfill",
		deduplicate=True,
		limit=limit,
	)
	return {"queued": job is not None}
