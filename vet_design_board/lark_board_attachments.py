"""Copy the attachments of the Lark design Base onto the legacy tasks, from the folder `scripts/legacy/lark_attachments.py`
downloaded them into (`docs/runbooks/design-board.md`).

    bench --site <site> execute vet_erp.vet_design.lark_board_attachments.attach --kwargs '{"folder": ..., "dry_run": 0}'

- Each line of the manifest (`<folder>/manifest.jsonl` unless `manifest` names another; of two lines for the same file
  the last counts) names its task by `legacy_key` (`<table_id>:<record_id>`). A record the import made no task of is
  counted (`no_task`) and left alone, and so is a column `FIELDS` does not know (`unknown_field`).
- A file becomes a private File of its task, as the NAS index brings files in (`index_api._new_file`): the bytes are
  stored once under a name made of their SHA-256, `/private/files/lark-<sha256><ext>` (R2 on production and staging,
  the site's files folder elsewhere), and the File points at them, so tasks holding the same bytes share them. They
  are kept byte for byte as Lark holds them: Frappe's own upload would re-encode a JPEG to strip its EXIF and refuse
  anything above the web upload limit (25 MB unless the site sets one), and a result video runs to some hundred
  megabytes. `attached_to_field` holds the key `FIELDS` gives the Lark column: the sheet groups the files by it
  (`design_board.task`), and it keeps them out of the brief's images. Only the task's readers read them.
- A file is already there when its task holds a File of the same column at the URL of the manifest's SHA-256: a second
  run attaches nothing twice and reads no file it attached before, and counts them even once the folder is gone. The
  bytes read are checked against the manifest's size and SHA-256 before anything is stored. The File has no
  `content_hash`, so Frappe never de-duplicates an upload onto these bytes; the object keeps its digests (`storage.put`).
- Size: a file above `MAX_BYTES` is counted `too_big` and never read; its task keeps its Lark link. Files are read
  into memory one at a time.
- `dry_run=1` (the default) reads the manifest, finds the tasks and checks the files' sizes on disk, and writes
  nothing. Otherwise one commit per `BATCH` files, so a run that stops resumes where it stopped; bytes stored for a
  File that then failed are marked for removal (`files.mark_for_removal`). `limit` stops after that many lines.
- One run at a time per site: while another run, dry or not, holds a Redis lock, `attach` refuses to start and
  attaches nothing. The lock is released when the run ends or raises, and frees itself half an hour after a run died.
- Returns the summary. It holds counts and record keys only: no file name or path (a customer photo's name can be a
  person's).
"""

import hashlib
import json
import mimetypes
import os
import re
import unicodedata
from collections import Counter
from pathlib import Path

import frappe
from frappe import _
from frappe.utils import cint
from redis.exceptions import LockError, RedisError

from vet_erp import files, storage
from vet_erp.vet_design import task_cover
from vet_erp.vet_design.design_board_setup import TASK

# The attachment columns of the Lark task tables, as the sheet shows them, and the `attached_to_field` of their Files.
FIELDS = {
	"Ảnh kết quả": "lark_result",
	"Video kết quả": "lark_result_video",
	"Mẫu gốc": "lark_original",
	"Ảnh tham khảo": "lark_reference",
	"Video tham khảo": "lark_reference_video",
	"Ảnh khách": "lark_customer_photo",
}
LABELS = {key: label for label, key in FIELDS.items()}
# One file is held in memory at a time; the largest file of the Base is some hundred megabytes.
MAX_BYTES = 1 << 30
BATCH = 20
NAME_LENGTH = 140  # File.file_name
SHA256 = re.compile(r"[0-9a-f]{64}")
SAVEPOINT = "lark_attachment"
FAILED_KEYS = 20  # record keys of failed lines the summary names; the count covers the rest
LOCK = "vet_lark_attach"  # one run at a time per site, dry or not
LOCK_SECONDS = 1800  # renewed at every line, so it frees itself half an hour after a run died


def _commit() -> None:
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- one batch of a resumable copy


def _rows(path: Path) -> list[dict]:
	found = {}
	with path.open(encoding="utf-8") as lines:
		for line in lines:
			if line.strip():
				row = json.loads(line)
				found[(row["table_id"], row["record_id"], row["field"], row["file_token"])] = row
	return list(found.values())


def _file_name(name: str, token: str) -> str:
	name = (name or token).strip()
	if len(name) <= NAME_LENGTH:
		return name
	stem, dot, ext = name.rpartition(".")
	return f"{stem[: NAME_LENGTH - len(ext) - 1]}.{ext}" if dot and len(ext) <= 10 else name[:NAME_LENGTH]


def _url(row: dict) -> str | None:
	"""Where the bytes of a manifest line are kept: named by their SHA-256 and the extension of the Lark name."""
	if not SHA256.fullmatch(str(row.get("sha256") or "")):
		return None
	ext = os.path.splitext(str(row.get("name") or ""))[1].lower()
	return f"/private/files/lark-{row['sha256']}{ext if files.SAFE_EXTENSION.fullmatch(ext) else ''}"


def attach(folder: str, manifest: str | None = None, dry_run: int = 1, limit: int | None = None) -> dict:
	"""Attach the downloaded files of `folder` to their legacy tasks; returns the summary. Refuses to start while
	another run, dry or not, holds the site's lock."""
	lock = frappe.cache.lock(frappe.cache.make_key(LOCK), timeout=LOCK_SECONDS)
	if not lock.acquire(blocking=False):
		frappe.throw(_("Một lần chạy attach khác đang chạy trên site này, hãy đợi nó xong."))
	try:
		return _attach(lock, folder, manifest, dry_run, limit)
	finally:
		try:
			lock.release()
		except (
			RedisError
		):  # it expired while the run was going, or Redis is gone: the run's own error comes first
			pass


def _attach(lock, folder: str, manifest: str | None, dry_run: int, limit: int | None) -> dict:
	dry_run = bool(cint(dry_run))
	root = Path(folder).resolve()
	rows = _rows(Path(manifest) if manifest else root / "manifest.jsonl")
	if limit is not None:
		rows = rows[: cint(limit)]
	stats, errors, failed, tasks = Counter(), Counter(), [], {}
	for row in rows:
		# A line reads one file, so the lock outlives the run but not a hung one.
		try:
			lock.extend(LOCK_SECONDS, replace_ttl=True)
		except LockError:
			# The key is gone (cache cleared, Redis restarted): stop, a second run could start now.
			frappe.throw(
				_(
					"Khoá của lần chạy attach đã mất nên lần chạy dừng lại. Chạy lại lệnh, nó làm tiếp chỗ đã dừng."
				)
			)
		key = f"{row['table_id']}:{row['record_id']}"
		field = FIELDS.get(unicodedata.normalize("NFC", row["field"]))
		if key not in tasks:
			tasks[key] = frappe.db.get_value(TASK, {"legacy_key": key, "is_legacy": 1}, "name")
		path = (root / row["path"]).resolve() if row.get("path") else None
		size, url = cint(row.get("size")), _url(row)
		if not field:
			stats["unknown_field"] += 1
		elif not tasks[key]:
			stats["no_task"] += 1
		elif url and frappe.db.exists(
			"File",
			{
				"attached_to_doctype": TASK,
				"attached_to_name": tasks[key],
				"attached_to_field": field,
				"file_url": url,
			},
		):
			stats["already_there"] += 1  # before the folder is looked at: it may be gone by now
		elif (
			not url
			or not path
			or not path.is_relative_to(root)
			or not path.is_file()
			or path.stat().st_size != size
		):
			stats["missing_file"] += 1
		elif size > MAX_BYTES:
			stats["too_big"] += 1
		elif dry_run:
			stats["attached"] += 1
		else:
			outcome = _insert(
				tasks[key], field, _file_name(row.get("name"), row["file_token"]), path, row, url
			)
			if outcome == "attached":
				stats["attached"] += 1
				if stats["attached"] % BATCH == 0:
					_commit()
			elif outcome == "missing_file":
				stats["missing_file"] += 1
			else:
				errors[outcome] += 1
				if len(failed) < FAILED_KEYS:
					failed.append(key)
	if not dry_run:
		_commit()
	return {
		"mode": "dry-run" if dry_run else "apply",
		"lines": len(rows),
		**{
			k: stats[k]
			for k in ("attached", "already_there", "no_task", "missing_file", "too_big", "unknown_field")
		},
		"errors": dict(errors),
		"failed_keys": failed,
		"limit_bytes": MAX_BYTES,
	}


def _insert(task: str, field: str, name: str, path: Path, row: dict, url: str) -> str:
	"""One private File of the task at `url`, its bytes stored first unless the site has them: `attached`,
	`missing_file` (the bytes are not the manifest's), or the type of the error, after which nothing of it is
	kept but a mark for removal of bytes it stored."""
	frappe.db.savepoint(SAVEPOINT)
	stored = None
	try:
		content = path.read_bytes()
		if len(content) != cint(row.get("size")) or hashlib.sha256(content).hexdigest() != row["sha256"]:
			return "missing_file"
		stored = _store(url, content)
		doc = frappe.get_doc(
			{
				"doctype": "File",
				"file_name": name,
				"file_url": url,
				"is_private": 1,
				"file_size": len(content),
				"attached_to_doctype": TASK,
				"attached_to_name": task,
				"attached_to_field": field,
			}
		)
		doc.flags.copy_from_existing_file = True  # the bytes stay where `_store` put them
		doc.insert(ignore_permissions=True)
		# A customer photo too: it may be a copy of the image the cover was just made from.
		if field in (*task_cover.LARK_FIELDS, task_cover.CUSTOMER_FIELD):
			task_cover.queue(task)
	except (frappe.ValidationError, OSError, storage.StorageUnavailable) as e:
		frappe.db.rollback(save_point=SAVEPOINT)
		if stored:
			files.mark_for_removal(stored)
		return type(e).__name__
	return "attached"


def _store(url: str, content: bytes) -> str | None:
	"""Put the bytes at `url` unless the site has them; the R2 key this call uploaded, or None."""
	name = url.rsplit("/", 1)[-1]
	if not storage.enabled():
		path = Path(frappe.get_site_path("private", "files", name))
		if not path.exists():
			path.write_bytes(content)
		return None
	key = storage.object_key(url)
	if storage.head(key) is not None:
		return None  # a pending removal of it is cancelled when the File checks its bytes (`VetFile.exists_on_disk`)
	storage.put(key, content, mimetypes.guess_type(name)[0])
	return key
