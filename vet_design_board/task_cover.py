"""The cover of a design task's card on the board: a small WebP of one of the task's images in the public preview
bucket (`thumbs`, secret `r2_thumbs`), so the board shows a picture without loading files of several megabytes.

- `pick(task)`: the image, images only (`IMAGE_EXTENSIONS`, any case), from the first source that has one: the newest
  round handed in on the ERP with an image result, then the Lark columns "Ảnh kết quả", "Mẫu gốc", "Ảnh tham khảo".
  Never the customer's photo (`lark_customer_photo`) nor an image of the brief: either may be a photo of the customer.
  An image whose URL, extension aside, is also the customer's photo is passed over too (a Lark file's URL is the
  digest of its bytes, and Frappe gives an upload of the same bytes the same URL). Only Files attached to the task
  count, and a file above `MAX_BYTES` is passed over.
- `refresh(task)`: makes the preview of the picked image once it changed, and keeps on the task its private URL
  (`cover_source`) and the object key of the preview (`cover_thumb`). The key is `<namespace>/<sha256 of the source
  bytes>/cover/1.webp`: nobody guesses it from outside, and the same image makes the same object. An image that cannot
  be read (or has more than `print_preflight.MAX_PIXELS` at the size it is decoded at, which for a JPEG in one scan
  is down to an eighth of its own) leaves the task with no preview (the card shows its placeholder), an Error Log of the
  task's name only, and its URL as `cover_source`, so it is not read again until the task has another image. A bucket
  that is down raises `StorageUnavailable` and keeps the cover the task had. A site without the bucket does nothing.
- Queued (`queue`) when the Lark copy attaches a file to a task (`lark_board_attachments`; a customer photo too, so a
  cover made from a copy of it before it arrived is replaced) and when `design_task.submit` attaches the results of a
  round; only the latter tells the open boards the card changed.
- `make_thumbs(task, urls)`: the small preview (`THUMB_SIDE`) of each result image and mockup of a round, so the sheet's thumbnails
  do not load the original. Its key is `thumb_key` of the File's `content_hash` (the MD5 of its bytes, so the sheet
  names it without reading the bytes); a customer's photo, an image too large or one that cannot be read gets none,
  and the sheet falls back to the original. Queued (`queue_thumbs`) by `design_task.submit`.
- `read_thumb(url)`: one thumbnail as bytes, for a picture the server hands on itself (`design_board.mockup`).
- `backfill(limit)` refreshes every task that has an image a cover may come from or a cover; `enqueue_backfill()` runs
  it on the long queue (`docs/runbooks/design-board.md`).
"""

import hashlib
import io
import os
import time
import warnings

import frappe
import requests
from PIL import Image, ImageOps, UnidentifiedImageError
from redis.exceptions import RedisError
from vet_erp.contract import thumbs
from vet_erp.contract.files import MAX_IMAGE_PIXELS as MAX_PIXELS
from vet_erp.contract.storage import StorageUnavailable

from vet_design_board import design_task, design_task_notice
from vet_design_board.design_board_setup import ROUND, TASK

IMAGE_EXTENSIONS = frozenset({".png", ".jpg", ".jpeg", ".webp", ".gif"})
# The Lark columns a cover may come from, in order; never "Ảnh khách" (`lark_customer_photo`).
LARK_FIELDS = ("lark_result", "lark_original", "lark_reference")
CUSTOMER_FIELD = "lark_customer_photo"
MAX_BYTES = 40 * 1024 * 1024
SIDE = 640
THUMB_SIDE, THUMB = 256, "thumb"
# What the server reads of a thumbnail it hands on itself, and how long it waits for it.
READ_BYTES, READ_SECONDS = 1024 * 1024, 3
QUALITY = 72
SIZE, VERSION, CONTENT_TYPE = "cover", "1", "image/webp"
BACKFILL_SECONDS = 6 * 3600
QUEUE_ERRORS = (RedisError, frappe.exceptions.QueueOverloaded)
# The JPEG markers with a length that may come before the first scan, a frame aside: tables, restart interval, comment,
# APPn.
JPEG_HEADERS = frozenset({0xC4, 0xCC, 0xDB, 0xDD, 0xFE, *range(0xE0, 0xF0)})
UNREADABLE = (
	Image.DecompressionBombError,
	UnidentifiedImageError,
	OSError,
	SyntaxError,
	ValueError,
)


def _is_image(url: str | None) -> bool:
	return os.path.splitext(url or "")[1].lower() in IMAGE_EXTENSIONS


def _stem(url: str | None) -> str:
	return os.path.splitext(url or "")[0]


def _source(task: str) -> frappe._dict | None:
	"""The File the cover of `task` is made from (`pick`)."""
	attached = frappe.get_all(
		"File",
		filters={"attached_to_doctype": TASK, "attached_to_name": task, "is_folder": 0},
		fields=["name", "file_url", "file_size", "attached_to_field"],
		order_by="creation asc",
	)
	# By the URL without its extension: a Lark copy is named by the digest of its bytes plus the extension of its Lark
	# name, so the same photo may be ".jpg" in one column and ".jpeg" in another.
	customer = {_stem(f.file_url) for f in attached if f.attached_to_field == CUSTOMER_FIELD}
	files = [
		f
		for f in attached
		if _is_image(f.file_url)
		and (f.file_size or 0) <= MAX_BYTES
		and _stem(f.file_url) not in customer
		# A mockup of another round may hold the bytes of a result, and so its URL: it never answers for it.
		and f.attached_to_field != design_task.MOCKUP
	]
	by_url = {f.file_url: f for f in files}
	rounds = frappe.get_all(
		ROUND,
		filters={"parent": task, "parenttype": TASK},
		fields=["result_files", "decision"],
		order_by="round_no desc",
	)
	for found in rounds:
		# Approved by mistake, or taken back by its designer (`design_task.recall_submission`): not the card's picture.
		if found.decision in ("withdrawn", "recalled"):
			continue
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
	return image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info


def _one_scan(data: bytes, opened: Image.Image) -> bool:
	"""A sequential JPEG whose first scan holds every colour component: libjpeg decodes it a few rows at a time, so a
	draft bounds its memory. Any other image (a progressive JPEG, one scan per component, not a JPEG) is held whole
	while it decodes. Read from the markers before the first scan, and False on anything it does not know: a marker
	other than `JPEG_HEADERS`, a second frame, or a frame other than the one Pillow read (`opened`, not drafted)."""
	if opened.format != "JPEG" or opened.info.get("progressive") or data[:2] != bytes([0xFF, 0xD8]):
		return False
	i, frame = 2, None
	while i + 4 < len(data) and data[i] == 0xFF:
		marker = data[i + 1]
		if marker == 0xFF:  # fill byte
			i += 1
			continue
		# The first sequential frame, Huffman coded: its width, height and number of components.
		if marker in (0xC0, 0xC1) and frame is None and i + 10 <= len(data):
			height = int.from_bytes(data[i + 5 : i + 7], "big")
			frame = (int.from_bytes(data[i + 7 : i + 9], "big"), height, data[i + 9])
		elif marker == 0xDA:  # the first scan
			components = len(opened.getbands())
			return frame == (*opened.size, components) and data[i + 4] == components
		elif marker not in JPEG_HEADERS:
			return False
		i += 2 + int.from_bytes(data[i + 2 : i + 4], "big")
	return False


def _webp(data: bytes, side: int = SIDE) -> bytes:
	"""The preview of an image: upright, within `side` x `side`, WebP. Shrunk before any copy of it is made, so a
	large print file costs about one decoded image of memory."""
	with warnings.catch_warnings():
		# Pillow warns from the full size; the cap below is lower and counts a JPEG in one scan at its drafted size.
		warnings.simplefilter("ignore", Image.DecompressionBombWarning)
		with Image.open(io.BytesIO(data)) as opened:
			full, one_scan = opened.width * opened.height, _one_scan(data, opened)
			opened.draft("RGB", (side, side))  # a JPEG is decoded smaller, and `size` now says so
			pixels = opened.width * opened.height if one_scan else full
			if pixels > MAX_PIXELS:  # read from the header, before decoding
				raise ValueError("too many pixels for a cover")
			image = opened
			if image.mode.startswith("I"):  # 16 or 32 bit grey: to 8 bits, or the preview comes out white
				image = image.convert("I").point(lambda v: v / 256).convert("L")
			elif _has_alpha(image) and image.mode != "RGBA":
				# A palette or a transparent colour, before the resize blends it.
				image = image.convert("RGBA")
			image.thumbnail((side, side))
			upright = ImageOps.exif_transpose(image)
			image = upright.convert("RGBA" if _has_alpha(upright) else "RGB")
	out = io.BytesIO()
	image.save(out, "WEBP", quality=QUALITY)
	return out.getvalue()


def refresh(task: str, tell: bool = False) -> str | None:
	"""`_refresh`, and with `tell` the open boards hear of a cover that changed (`design_task_notice.tell_board`). Only a
	person's hand-in tells: the Lark copy and the backfill change covers in bulk, and the board reads them all later."""
	outcome = _refresh(task)
	if tell and outcome in ("made", "cleared", "failed"):
		try:
			design_task_notice.tell_board(task)
		except Exception as error:  # the event is a courtesy: a failure must not roll the new cover back
			frappe.log_error(title="Design card cover not told", message=f"{task}: {type(error).__name__}")
	return outcome


def _refresh(task: str) -> str | None:
	"""Make the cover of `task` from the image `pick` names, unless it is the one the cover was made from (or failed
	to be). Returns `made`, `cleared` (no image any more), `failed` (the image could not be read: no preview) or
	`unchanged`; None when the site has no preview bucket or no such task. Raises `StorageUnavailable`."""
	if not thumbs.enabled():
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
		key = thumbs.object_key(hashlib.sha256(data).hexdigest(), SIZE, VERSION, CONTENT_TYPE)
		thumbs.put(key, _webp(data), CONTENT_TYPE)
	except UNREADABLE as error:
		# The task's name only: the URL of an upload keeps its file name.
		frappe.log_error(title="Design card cover not made", message=f"{task}: {type(error).__name__}")
		design_task.set_cover(task, url, None)
		return "failed"
	design_task.set_cover(task, url, key)
	return "made"


def queue(task: str, tell: bool = False) -> None:
	"""Refresh the cover of `task` after the commit: a job each time, since a job already running may have picked its
	image before this commit (`refresh` is cheap when nothing changed), telling the board with `tell`. Nothing when the
	site has no preview bucket."""
	if not thumbs.enabled():
		return
	try:
		frappe.enqueue(
			"vet_design_board.task_cover.refresh",
			queue="short",
			enqueue_after_commit=True,
			task=task,
			# Only when set: a worker still on the code before `tell` (a rolling deploy) runs the Lark jobs as before.
			**({"tell": True} if tell else {}),
		)
	except QUEUE_ERRORS:
		pass


def thumb_key(content_hash: str) -> str:
	"""The object key of the thumbnail of a File by its `content_hash`."""
	return thumbs.object_key(content_hash, THUMB, VERSION, CONTENT_TYPE)


def read_thumb(url: str) -> bytes | None:
	"""The thumbnail at `url`, None when it is not made yet, the bucket does not answer in time, or what it answers is no
	WebP of a thumbnail's size: the caller shows the original."""
	body, until = b"", time.monotonic() + READ_SECONDS
	try:
		with requests.get(url, timeout=READ_SECONDS, stream=True, allow_redirects=False) as answer:
			if answer.status_code != 200:
				return None
			for part in answer.iter_content(64 * 1024):
				body += part
				if len(body) > READ_BYTES or time.monotonic() > until:
					return None
	except requests.RequestException:
		return None
	return body if body[:4] == b"RIFF" and body[8:12] == b"WEBP" else None


def make_thumbs(task: str, urls: list[str]) -> None:
	"""Make the thumbnail of each image of `urls` attached to `task` (`thumb_key`). Raises `StorageUnavailable`."""
	if not thumbs.enabled():
		return
	attached = frappe.get_all(
		"File",
		filters={"attached_to_doctype": TASK, "attached_to_name": task, "is_folder": 0},
		fields=["name", "file_url", "file_size", "content_hash", "attached_to_field"],
	)
	customer = {_stem(f.file_url) for f in attached if f.attached_to_field == CUSTOMER_FIELD}
	for f in attached:
		if (
			f.file_url not in urls
			or not f.content_hash
			or not _is_image(f.file_url)
			or (f.file_size or 0) > MAX_BYTES
			or _stem(f.file_url) in customer
		):
			continue
		try:
			data = frappe.get_doc("File", f.name).get_content(encodings=[])
			thumbs.put(thumb_key(f.content_hash), _webp(data, THUMB_SIDE), CONTENT_TYPE)
		except UNREADABLE as error:
			# The task's name only: the URL of an upload keeps its file name.
			frappe.log_error(title="Design thumbnail not made", message=f"{task}: {type(error).__name__}")


def queue_thumbs(task: str, urls: list[str]) -> None:
	"""`make_thumbs` after the commit; nothing without a preview bucket, and a queue that is down is no error."""
	if not thumbs.enabled() or not urls:
		return
	try:
		frappe.enqueue(
			"vet_design_board.task_cover.make_thumbs",
			queue="short",
			enqueue_after_commit=True,
			task=task,
			urls=urls,
		)
	except QUEUE_ERRORS:
		pass


def _commit() -> None:
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- each task of a backfill, so no row stays locked meanwhile


def backfill(limit: int | None = None) -> dict:
	"""Refresh the cover of every task with an image a cover may come from, or with a cover, committing each task it
	wrote. A task that fails for any other reason is logged, counted as failed and passed; a bucket that is down stops
	the run. Run again, it makes only what changed since. Counts only; all zero on a site without the bucket."""
	counts = dict.fromkeys(("checked", "made", "cleared", "failed", "unchanged"), 0)
	if not thumbs.enabled():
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
	for task in tasks[:limit] if limit else tasks:
		try:
			outcome = refresh(task)
		except StorageUnavailable:
			raise
		except Exception as error:  # one bad task must not stop every later run at the same place
			frappe.log_error(title="Design card cover not made", message=f"{task}: {type(error).__name__}")
			outcome = "failed"
		counts["checked"] += 1
		if outcome:
			counts[outcome] += 1
		if outcome in ("made", "cleared", "failed"):
			_commit()
	return counts


def enqueue_backfill(limit: int | None = None) -> dict:
	"""`backfill` on the long queue; one at a time."""
	job = frappe.enqueue(
		"vet_design_board.task_cover.backfill",
		queue="long",
		timeout=BACKFILL_SECONDS,
		job_id="design-cover-backfill",
		deduplicate=True,
		limit=limit,
	)
	return {"queued": job is not None}
