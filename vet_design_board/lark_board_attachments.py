"""Copy the attachments of the Lark design Base onto the legacy tasks, from the folder `scripts/legacy/lark_attachments.py`
downloaded them into (`docs/runbooks/design-board.md`).

    bench --site <site> execute vet_erp.vet_design.lark_board_attachments.attach \
        --kwargs '{"folder": ..., "dry_run": 0, "compress": 1, "ffmpeg": ..., "workers": 2}'
    bench --site <site> execute vet_erp.vet_design.lark_board_attachments.recompress --kwargs '{"folder": ..., "dry_run": 0}'
    bench --site <site> execute vet_erp.vet_design.lark_board_attachments.verify --kwargs '{"folder": ...}'
    bench --site <site> execute vet_erp.vet_design.lark_board_attachments.purge --kwargs '{"folder": ..., "dry_run": 0}'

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
- `compress=1` (the owner's decision of 07/12/2026; the production copy runs with it): a file is copied only when its
  first bytes are an image's or a video's and its extension is no design source (`lark_compress.kind`; the rest is
  counted `not_copied` and its task keeps its Lark link), and it is stored as the smaller copy `lark_compress` makes,
  `workers` files at a time, videos with the `ffmpeg` given. The copy's object is named by the SHA-256 of its own bytes
  and its new extension, the File's name takes that extension, and the object keeps the SHA-256 of the Lark file in
  its metadata `original-sha256`; the manifest keeps the Lark file's own size and SHA-256. Where no copy is smaller the
  Lark bytes are stored as above. The same file always gives the same copy, so a rerun finds it by its URL.
- A file is already there when its task holds a File of the same column at the URL of the manifest's SHA-256 (or, with
  `compress`, at the URL of its copy, known once the copy is made): a second run attaches nothing twice and reads no
  file it attached byte for byte before, and counts them even once the folder is gone. The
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

The files copied byte for byte before 07/12/2026 are made smaller in two phases; the first deletes nothing:

- `recompress(folder)`: every object a Lark File of a task points at, read from R2 and checked against the SHA-256 in
  its name, is stored as its smaller copy (images and videos only; an object that holds `original-sha256` already is
  one); then every Lark File on it points at the copy (URL, size, the name's extension), a task whose cover was made
  from it keeps its cover under the new URL, and the cover is queued. Before the commit each File gets a line in
  `<folder>/recompress-map.jsonl` (File, old and new URL and size, old name): the backup that puts a File back. An
  object with no smaller copy gets a line with the same old and new URL and is not tried again. One commit per object,
  so a run that stops resumes; `dry_run=1` (the default) only counts.
- `verify(folder)`: the counts phase two waits for: no File left on an old URL, every copy in R2.
- `purge(folder)`: marks for removal (`files.mark_for_removal`) each old object of the map that no File points at and
  whose copy is in R2; `files.remove_pending` deletes it a day later, unless a File points at it by then. `dry_run=1`
  (the default) only counts.
"""

import hashlib
import json
import mimetypes
import os
import re
import tempfile
import unicodedata
from collections import Counter, deque
from concurrent.futures import ThreadPoolExecutor, wait
from functools import partial
from pathlib import Path

import frappe
from frappe import _
from frappe.utils import cint
from redis.exceptions import LockError, RedisError

from vet_erp import files, storage
from vet_erp.vet_design import design_task, lark_compress, task_cover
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
ORIGINAL = "original-sha256"  # R2 metadata of a smaller copy: the SHA-256 of the Lark file it was made from
MAP = "recompress-map.jsonl"
LARK_URL = re.compile(r"/private/files/lark-([0-9a-f]{64})(\.[A-Za-z0-9]{1,8})?")
URLS_PER_QUERY = 500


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


def attach(
	folder: str,
	manifest: str | None = None,
	dry_run: int = 1,
	limit: int | None = None,
	compress: int = 0,
	ffmpeg: str | None = None,
	workers: int = 2,
) -> dict:
	"""Attach the downloaded files of `folder` to their legacy tasks; returns the summary. Refuses to start while
	another run, dry or not, holds the site's lock."""
	return _locked(
		_attach, folder, manifest, dry_run, limit, cint(compress), _checked(ffmpeg), max(1, cint(workers))
	)


def _locked(run, *args) -> dict:
	"""`run(lock, *args)` while this site's lock is held; refuses to start while another run holds it."""
	lock = frappe.cache.lock(frappe.cache.make_key(LOCK), timeout=LOCK_SECONDS)
	if not lock.acquire(blocking=False):
		frappe.throw(_("Một lần chạy attach khác đang chạy trên site này, hãy đợi nó xong."))
	try:
		return run(lock, *args)
	finally:
		try:
			lock.release()
		except (
			RedisError
		):  # it expired while the run was going, or Redis is gone: the run's own error comes first
			pass


def _extend(lock) -> None:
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


def _checked(ffmpeg: str | None) -> str | None:
	"""The `ffmpeg` given, once it runs with libx264 here; None when none is given (videos are then kept as they are)."""
	if ffmpeg and not lark_compress.check(ffmpeg)["ffmpeg"]:
		frappe.throw(_("ffmpeg không chạy được (hoặc không có libx264) ở đường dẫn đã cho."))
	return ffmpeg or None


def _attach(
	lock,
	folder: str,
	manifest: str | None,
	dry_run: int,
	limit: int | None,
	compress: int,
	ffmpeg,
	workers: int,
) -> dict:
	dry_run = bool(cint(dry_run))
	root = Path(folder).resolve()
	rows = _rows(Path(manifest) if manifest else root / "manifest.jsonl")
	if limit is not None:
		rows = rows[: cint(limit)]
	stats, errors, failed, tasks, todo = Counter(), Counter(), [], {}, []
	for row in rows:
		_extend(lock)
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
		elif url and _has_file(tasks[key], field, url):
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
		elif compress and not lark_compress.kind(row.get("name"), _head(path)):
			stats["not_copied"] += 1
		elif dry_run:
			stats["attached"] += 1
		else:
			todo.append((key, tasks[key], field, path, row, url))
	with ThreadPoolExecutor(workers) as pool:
		for (key, task, field, path, row, url), shrunk in _ahead(
			pool, _shrink if compress else None, todo, workers, partial(_extend, lock), ffmpeg
		):
			_extend(lock)
			if isinstance(shrunk, tuple) and shrunk[1] and _has_file(task, None, url):
				# The card has these bytes uncompressed: one URL per picture, as covers tell customer photos by URL.
				shrunk = None
			outcome = _insert(
				task, field, _file_name(row.get("name"), row["file_token"]), path, row, url, shrunk
			)
			if outcome == "attached":
				stats["attached"] += 1
				stats["original_bytes"] += cint(row.get("size"))
				stats["stored_bytes"] += (
					len(shrunk[0]) if isinstance(shrunk, tuple) else cint(row.get("size"))
				)
				stats["compressed"] += isinstance(shrunk, tuple) and bool(shrunk[1])
				if stats["attached"] % BATCH == 0:
					_commit()
			elif outcome in ("missing_file", "already_there"):
				stats[outcome] += 1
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
		**{k: stats[k] for k in ("not_copied", "compressed", "original_bytes", "stored_bytes")},
		"errors": dict(errors),
		"failed_keys": failed,
		"limit_bytes": MAX_BYTES,
	}


def _has_file(task: str, field: str | None, url: str) -> bool:
	"""Whether the task has a File at `url`, in `field` or (None) in any field."""
	filters = {"attached_to_doctype": TASK, "attached_to_name": task, "file_url": url}
	if field:
		filters["attached_to_field"] = field
	return bool(frappe.db.exists("File", filters))


def _head(path: Path) -> bytes:
	with path.open("rb") as handle:
		return handle.read(lark_compress.HEAD)


def _ahead(pool, prepare, items, window: int, tick, *args):
	"""(item, prepare(item, *args)) in the order of `items`, `prepare` running on `pool` at most `window` items ahead,
	so the memory held stays bounded; (item, None) without `prepare`. An error it raised is given as
	the result. `tick` runs while a result is awaited (a video may encode for longer than the lock lives)."""
	pending = deque()
	for item in items:
		pending.append((item, pool.submit(prepare, item, *args) if prepare else None))
		if len(pending) > window:
			yield _settled(*pending.popleft(), tick)
	while pending:
		yield _settled(*pending.popleft(), tick)


def _settled(item, future, tick) -> tuple:
	if future is None:
		return item, None
	while not future.done():
		tick()
		wait([future], timeout=LOCK_SECONDS / 6)
	try:
		return item, future.result()
	except Exception as e:  # a worker's error is one file's outcome; workers never touch Frappe
		return item, e


def _shrink(item: tuple, ffmpeg: str | None) -> tuple[bytes, str | None] | str:
	"""In a worker thread, so no Frappe: the bytes to store for a downloaded file and their new extension (None: the
	Lark file's own bytes), or `missing_file` when the bytes are not the manifest's."""
	path, row = item[3], item[4]
	content = path.read_bytes()
	if len(content) != cint(row.get("size")) or hashlib.sha256(content).hexdigest() != row["sha256"]:
		return "missing_file"
	return _smaller(content, row.get("name"), ffmpeg) or (content, None)


def _smaller(content: bytes, name: str | None, ffmpeg: str | None) -> tuple[bytes, str] | None:
	"""The smaller copy of an image or a video and its extension, or None to keep `content`. No Frappe."""
	found = lark_compress.kind(name, content[: lark_compress.HEAD])
	if found == lark_compress.IMAGE:
		small = lark_compress.image(content)
		return (small, ".webp") if small else None
	if found != lark_compress.VIDEO or not ffmpeg:
		return None
	with tempfile.TemporaryDirectory() as tmp:
		source, copy = Path(tmp) / "source", Path(tmp) / "copy.mp4"
		source.write_bytes(content)
		return (copy.read_bytes(), ".mp4") if lark_compress.video(source, ffmpeg, copy) else None


def _renamed(name: str, ext: str, token: str = "") -> str:
	return _file_name(f"{os.path.splitext(name or token)[0]}{ext}", token)


def _insert(task: str, field: str, name: str, path: Path, row: dict, url: str, shrunk=None) -> str:
	"""One private File of the task at `url` (with `shrunk`, the URL of the copy), its bytes stored first unless the
	site has them: `attached`, `already_there` (the task has the copy), `missing_file` (the bytes are not the
	manifest's), or the type of the error, after which nothing of it is kept but a mark for removal of bytes it
	stored."""
	if isinstance(shrunk, Exception):
		return type(shrunk).__name__
	if shrunk == "missing_file":
		return shrunk
	frappe.db.savepoint(SAVEPOINT)
	stored, metadata = None, None
	try:
		if shrunk is None:
			content = path.read_bytes()
			if len(content) != cint(row.get("size")) or hashlib.sha256(content).hexdigest() != row["sha256"]:
				return "missing_file"
		else:
			content, ext = shrunk
			if ext:
				url = f"/private/files/lark-{hashlib.sha256(content).hexdigest()}{ext}"
				name, metadata = _renamed(name, ext, row["file_token"]), {ORIGINAL: row["sha256"]}
		if _has_file(task, field, url):  # the copy, or one the same picture pasted twice in a cell gave
			return "already_there"
		stored = _store(url, content, metadata)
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


def _store(url: str, content: bytes, metadata: dict | None = None) -> str | None:
	"""Put the bytes at `url` unless the site has them; the R2 key this call uploaded, or None."""
	name = url.rsplit("/", 1)[-1]
	if not storage.enabled():
		path = Path(frappe.get_site_path("private", "files", name))
		if not path.exists():
			path.write_bytes(content)
		return None
	key = storage.object_key(url)
	files._cancel_removal(
		key
	)  # a File is about to point at it (the recompress moves Files without `exists_on_disk`)
	if storage.head(key) is not None:
		return None
	storage.put(key, content, mimetypes.guess_type(name)[0], metadata)
	return key


def recompress(
	folder: str, dry_run: int = 1, limit: int | None = None, ffmpeg: str | None = None, workers: int = 2
) -> dict:
	"""Phase one of making the Lark copies made byte for byte smaller (module docstring); returns the counts."""
	if not storage.enabled():
		frappe.throw(_("Chỉ chạy trên site lưu tệp ở R2."))
	return _locked(_recompress, folder, bool(cint(dry_run)), limit, _checked(ffmpeg), max(1, cint(workers)))


def _lark_files(exclude: set) -> dict[str, list]:
	"""The Lark Files of the tasks whose URL is not in `exclude`, by the SHA-256 in their URL: the ".jpg" and ".jpeg"
	copies of one file go together."""
	groups: dict[str, list] = {}
	for f in frappe.get_all(
		"File",
		filters={
			"attached_to_doctype": TASK,
			"attached_to_field": ["in", list(FIELDS.values())],
			"file_url": ["like", "/private/files/lark-%"],
		},
		fields=["name", "file_url", "file_name", "file_size", "attached_to_name"],
		order_by="creation asc",
	):
		found = LARK_URL.fullmatch(f.file_url)
		if found and f.file_url not in exclude:
			groups.setdefault(found[1], []).append(f)
	return groups


def _map(folder: str) -> list[dict]:
	path = Path(folder) / MAP
	if not path.is_file():
		return []
	with path.open(encoding="utf-8") as lines:
		return [json.loads(line) for line in lines if line.strip()]


def _recompress(
	lock, folder: str, dry_run: bool, limit: int | None, ffmpeg: str | None, workers: int
) -> dict:
	# Settled: the copies made, and the objects that gave no smaller copy. An old URL is not: a File still on it (a run
	# stopped before its commit) is done again, and finds the copy already stored.
	groups = _lark_files({line["new_url"] for line in _map(folder)})
	todo = list(groups.items())
	todo = todo[: cint(limit)] if limit is not None else todo
	stats = Counter(objects=len(groups), files=sum(len(g) for g in groups.values()))
	stats["bytes"] = sum({f.file_url: cint(f.file_size) for g in groups.values() for f in g}.values())
	if dry_run:
		return {"mode": "dry-run", **stats}
	Path(folder).mkdir(parents=True, exist_ok=True)
	with (Path(folder) / MAP).open("a", encoding="utf-8") as backup, ThreadPoolExecutor(workers) as pool:
		objects = _objects(lock, todo, stats, ffmpeg)
		for (sha, group, data), smaller in _ahead(
			pool, _smaller_object, objects, workers, partial(_extend, lock), ffmpeg
		):
			_extend(lock)
			if isinstance(smaller, Exception):
				stats[f"error_{type(smaller).__name__}"] += 1
				continue
			urls = sorted({f.file_url for f in group})
			if not smaller:
				_write(backup, [{"old_url": u, "new_url": u} for u in urls])
				stats["kept"] += 1
				continue
			content, ext = smaller
			url = f"/private/files/lark-{hashlib.sha256(content).hexdigest()}{ext}"
			_store(url, content, {ORIGINAL: sha})
			lines = [
				{
					"file": f.name,
					"old_url": f.file_url,
					"new_url": url,
					"old_size": cint(f.file_size),
					"new_size": len(content),
					"old_name": f.file_name,
				}
				for f in group
			]
			_write(backup, lines)  # before the commit: a File the map does not hold never moves
			for f in group:
				values = {"file_url": url, "file_size": len(content), "file_name": _renamed(f.file_name, ext)}
				if frappe.get_meta("File").has_field("file_type"):
					values["file_type"] = ext.lstrip(".").upper()
				frappe.db.set_value("File", f.name, values, update_modified=False)
			for task in sorted({f.attached_to_name for f in group}):
				cover = frappe.db.get_value(TASK, task, ["cover_source", "cover_thumb"], as_dict=True)
				if cover and cover.cover_source in urls:
					design_task.set_cover(task, url, cover.cover_thumb)  # the same picture: the preview stays
				task_cover.queue(task)
			_commit()
			stats["replaced"] += 1
			stats["replaced_files"] += len(group)
			stats["old_bytes"] += len(data)
			stats["new_bytes"] += len(content)
	return {"mode": "apply", **stats}


def _objects(lock, todo: list, stats: Counter, ffmpeg: str | None):
	"""(sha, Files, bytes) of each object worth a smaller copy, read in this thread (R2 needs Frappe's settings)."""
	for sha, group in todo:
		_extend(lock)
		key = storage.object_key(group[0].file_url)
		head = storage.head(key)
		if head is None:
			stats["missing_object"] += 1
		elif head["metadata"].get(ORIGINAL):
			stats["already_small"] += 1  # a copy the attach made, never shrunk twice
		elif cint(head["size"]) > MAX_BYTES:
			stats["too_big"] += 1
		elif not (
			found := lark_compress.kind(
				group[0].file_name, storage.read_prefix(key, lark_compress.HEAD) or b""
			)
		):
			stats["not_media"] += 1  # a design source copied before 07/12/2026: left as it is
		elif found == lark_compress.VIDEO and not ffmpeg:
			stats["no_ffmpeg"] += 1  # not "kept" in the map, so a run with ffmpeg still shrinks it
		else:
			data = storage.read(key)
			if data is None or hashlib.sha256(data).hexdigest() != sha:
				stats["not_its_bytes"] += 1
			else:
				yield sha, group, data


def _smaller_object(item: tuple, ffmpeg: str | None) -> tuple[bytes, str] | None:
	return _smaller(item[2], item[1][0].file_name, ffmpeg)


def _write(backup, lines: list[dict]) -> None:
	backup.writelines(json.dumps(line, ensure_ascii=False) + "\n" for line in lines)
	backup.flush()
	os.fsync(backup.fileno())


def _changed(folder: str) -> dict[str, str]:
	"""Old URL to new URL, of the objects the map replaced."""
	return {line["old_url"]: line["new_url"] for line in _map(folder) if line["new_url"] != line["old_url"]}


def _files_at(urls) -> int:
	urls = sorted(urls)
	return sum(
		frappe.db.count("File", {"file_url": ["in", urls[i : i + URLS_PER_QUERY]]})
		for i in range(0, len(urls), URLS_PER_QUERY)
	)


def verify(folder: str) -> dict:
	"""What phase two waits for: `files_on_old_urls` and `copies_missing` at 0. Reads only."""
	changed = _changed(folder)
	old = set(changed)
	return {
		"map_lines": len(_map(folder)),
		"replaced_objects": len(old),
		"files_on_old_urls": _files_at({url for u in old for url in files._referencing_urls(u)}),
		"files_on_new_urls": _files_at(set(changed.values())),
		"copies_missing": sum(storage.head(storage.object_key(u)) is None for u in set(changed.values())),
		"lark_objects_left": len(_lark_files({line["new_url"] for line in _map(folder)})),
	}


def purge(folder: str, dry_run: int = 1) -> dict:
	"""Phase two: mark the old objects of the map for removal (module docstring); returns the counts."""
	return _locked(_purge, folder, bool(cint(dry_run)))


def _purge(lock, folder: str, dry_run: bool) -> dict:
	stats = Counter()
	for old, new in sorted(_changed(folder).items()):
		_extend(lock)
		key = storage.object_key(old)
		if frappe.db.exists("File", {"file_url": ["in", files._referencing_urls(old)]}):
			stats["still_used"] += 1
		elif storage.head(storage.object_key(new)) is None:
			stats["copy_missing"] += 1
		elif storage.head(key) is None:
			stats["already_gone"] += 1
		else:
			stats["marked"] += 1
			if not dry_run:
				files.mark_for_removal(key)
				if stats["marked"] % BATCH == 0:
					_commit()
	if not dry_run:
		_commit()
	return {"mode": "dry-run" if dry_run else "apply", **stats}
