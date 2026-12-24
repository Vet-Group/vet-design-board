"""The picture of a card whose task has no cover yet: the oldest reference picture of its brief, small, and private.

A brief may hold what only the readers of the task may see, so nothing of it goes to the public preview bucket, where
`task_cover` keeps the covers made from results. The card is given an address of this site instead
(`design_board.brief_picture`), which asks at every opening whether the person may read the task and whether the picture
may still be shown.

- `source(doc)`: the File of the picture. None for an order task, a personalized task (its own flag or that of its SKU)
  and a task taken over from Lark. Passed over: what is no image or too large (as for a cover), a customer's photo from
  Lark, a mockup, a result of any round, and a File of somebody who neither asked for the task nor changed its brief.
- `make(task)`: makes the small copy (`task_cover._webp`, `task_cover.SIDE`) once, so an original of many megabytes is
  read once and not for each card opened, and keeps it in the row of the task in VET Design Brief Picture: no File,
  which would have an owner and an address of its own. The row names the File it was made from and that File's
  `content_hash`; the task keeps the version of the picture (`brief_picture_version`), so a page of cards knows from its
  own rows that there is one, and its address changes with it. Both are written after a fresh look, under the lock of the
  task: when the picture was no longer the one to show at that look, nothing is written. A File deleted between that look
  and the commit may leave its copy: `copy_of` refuses it and the next run drops it. A picture that cannot be decoded
  leaves a row without a copy, so it is not read again; one whose bytes are missing, out of reach or not those of the
  `content_hash` leaves none and is tried at the next run. Queued (`queue`) when a brief is made with pictures or gets
  more.
- `copy_of(doc)`: that row without its content, when the picture it was made from is still the one `source` names;
  `content_of(task)`: the content.
- `backfill()` makes the copies of the tasks that exist and drops those no longer wanted; `enqueue_backfill()` runs it on
  the long queue: `bench --site <site> execute vet_design_board.brief_image.enqueue_backfill`. It can be run again.
"""

import base64
import hashlib

import frappe
from frappe.query_builder.functions import IfNull
from frappe.utils.file_manager import get_content_hash
from vet_erp.contract.storage import StorageUnavailable

from vet_design_board import design_task, design_task_notice, task_cover
from vet_design_board.design_board_setup import BRIEF, BRIEF_WRITE, SKU, TASK, writing


def _allowed(doc) -> bool:
	"""Whether a card of the task may show its brief."""
	return (
		doc.work_type in design_task.WORK_TYPES
		and not doc.is_legacy
		and not doc.personalized
		and not (doc.sku_ref and frappe.db.get_value(SKU, doc.sku_ref, "personalized"))
	)


def source(doc) -> frappe._dict | None:
	"""The File of the reference picture a card of the task (the whole document) shows, None when it shows none."""
	if not _allowed(doc):
		return None
	attached = frappe.get_all(
		"File",
		filters={"attached_to_doctype": TASK, "attached_to_name": doc.name, "is_folder": 0},
		fields=["name", "file_url", "file_size", "content_hash", "attached_to_field", "owner"],
		order_by="creation asc, name asc",
	)
	customer = {
		task_cover._stem(f.file_url) for f in attached if f.attached_to_field == task_cover.CUSTOMER_FIELD
	}
	handed_in = {
		url
		for r in doc.rounds
		for urls in (r.result_files, r.previous_files, r.mockup_files)
		for url in (urls or "").split("\n")
	}
	# A result two edits took out of its round is in none of its lists: it is its designer's, not of who wrote the brief.
	writers = {
		doc.requested_by,
		*(e.by_user for e in doc.events if e.event == design_task.EVENT_OF["update"]),
	}
	for f in attached:
		if (
			not f.attached_to_field
			and f.owner in writers
			and f.file_url not in handed_in
			and task_cover._stem(f.file_url) not in customer
			and task_cover._is_image(f.file_url)
			and (f.file_size or 0) <= task_cover.MAX_BYTES
		):
			return f
	return None


def _made_from(found: frappe._dict | None) -> tuple[str, str] | None:
	"""What tells the picture of one File from any other: a URL may come back with other bytes."""
	return (found.name, found.content_hash or "") if found else None


def _version(found: frappe._dict) -> str:
	"""A short text that changes with the picture, and says nothing of it."""
	return hashlib.sha256(":".join(_made_from(found)).encode()).hexdigest()[:12]


def _held(task: str) -> tuple[str, str] | None:
	"""What the row of the task was made from, None when it has none."""
	row = frappe.db.get_value(BRIEF, task, ["source_file", "source_hash"], as_dict=True)
	return (row.source_file, row.source_hash or "") if row else None


def copy_of(doc) -> frappe._dict | None:
	"""The `source_hash` of the original of the picture a card of the task shows, None when there is none or it is no longer
	the right one. The content is not read: most openings only ask whether it changed."""
	if not doc.brief_picture_version:
		return None
	found = _made_from(source(doc))
	row = frappe.db.get_value(BRIEF, doc.name, ["source_file", "source_hash"], as_dict=True)
	if not found or not row or found != (row.source_file, row.source_hash or ""):
		return None
	return row


def content_of(task: str) -> bytes | None:
	"""The small copy, a WebP, for who `copy_of` already let through."""
	content = frappe.db.get_value(BRIEF, task, "content")
	return base64.b64decode(content) if content else None


def _small(task: str, found: frappe._dict) -> str | None:
	"""The small copy of the File as base64: "" when its bytes are no picture that can be decoded, None when they cannot be
	read now or are not those the File was saved with (two uploads under one name, a restore cut short). Raises `StorageUnavailable`."""
	try:
		data = frappe.get_doc("File", found.name).get_content(encodings=[])
		if found.content_hash and get_content_hash(data) != found.content_hash:
			raise OSError("not the bytes of the File")
	except (OSError, frappe.DoesNotExistError) as error:
		small, problem = None, error
	else:
		try:
			if len(data) > task_cover.MAX_BYTES:
				raise ValueError("larger than a picture is made from")
			return base64.b64encode(task_cover._webp(data)).decode()
		except task_cover.UNREADABLE as error:
			small, problem = "", error
	# The task's name only: the URL of an upload keeps its file name.
	frappe.log_error(title="Design brief picture not made", message=f"{task}: {type(problem).__name__}")
	return small


def make(task: str, tell: bool = False) -> str:
	"""Make the small copy the card of `task` shows, unless it has it. Returns `made`, `cleared`, `failed`, `unchanged`, or
	`stale` when the picture to show changed meanwhile and nothing was written; with `tell` the open boards hear of a
	change. Commits before it writes, and leaves the write to its caller's commit. Raises `StorageUnavailable`."""
	doc = frappe.get_doc(TASK, task) if frappe.db.exists(TASK, task) else None
	found = source(doc) if doc else None
	if _held(task) == _made_from(found):
		return "unchanged"
	small = _small(task, found) if found else None
	# The time to read and draw is over: a new transaction, so that what others committed meanwhile is seen, and the lock
	# of the task, so that a second job for it waits and then finds this one's row.
	task_cover._commit()
	there = frappe.db.sql("select name from `tabVET Design Task` where name = %s for update", task)
	if there and _made_from(source(frappe.get_doc(TASK, task))) != _made_from(found):
		return "stale"
	held = _held(task)
	if held == (_made_from(found) if there else None):
		return "unchanged"
	if not there or small is None:
		frappe.db.delete(BRIEF, {"name": task})
		outcome = "failed" if there and found else "cleared"
	else:
		_keep(task, found, small, new=held is None)
		outcome = "made" if small else "failed"
	if there:
		design_task.set_brief_picture(task, _version(found) if small else None)
		if tell and (held or small):
			design_task_notice.tell_board(task)
	return outcome


def _keep(task: str, found: frappe._dict, small: str, new: bool) -> None:
	values = {"source_file": found.name, "source_hash": found.content_hash, "content": small}
	if new:
		with writing(BRIEF_WRITE):
			frappe.get_doc({"doctype": BRIEF, "task": task, **values}).insert(ignore_permissions=True)
	else:
		frappe.db.set_value(BRIEF, task, values)


def queue(task: str) -> None:
	"""`make` after the commit; a queue that is down is no error, the card has no picture until the backfill."""
	try:
		frappe.enqueue(
			"vet_design_board.brief_image.make",
			queue="short",
			enqueue_after_commit=True,
			task=task,
			tell=True,
		)
	except task_cover.QUEUE_ERRORS:
		pass


def backfill() -> dict:
	"""`make` for every task that may show its brief and has a File which may be of it, and for every row there is, whether
	its task may still show it or is there at all; each is committed. A task that fails is logged and passed; storage
	that is down stops the run. Counts only."""
	counts = dict.fromkeys(("checked", "made", "cleared", "failed", "stale", "unchanged"), 0)
	file, task = frappe.qb.DocType("File"), frappe.qb.DocType(TASK)
	may = (
		frappe.qb.from_(file)
		.inner_join(task)
		.on(task.name == file.attached_to_name)
		.select(task.name)
		.distinct()
		.where(file.attached_to_doctype == TASK)
		.where(IfNull(file.attached_to_field, "") == "")
		.where(task.work_type.isin(design_task.WORK_TYPES))
		.where(task.is_legacy == 0)
		.where(task.personalized == 0)
	).run(pluck=True)
	have = frappe.get_all(BRIEF, pluck="name")
	for name in sorted({*may, *have}):
		try:
			outcome = make(name)
		except StorageUnavailable:
			raise
		except Exception as error:  # one bad task must not stop the run
			frappe.db.rollback()  # what it wrote of this task; the tasks before are committed
			frappe.log_error(title="Design brief picture not made", message=f"{name}: {type(error).__name__}")
			outcome = "failed"
		counts["checked"] += 1
		counts[outcome] += 1
		task_cover._commit()  # an unchanged one too: it may hold the lock of its task
	return counts


def enqueue_backfill() -> dict:
	"""`backfill` on the long queue; one at a time."""
	job = frappe.enqueue(
		"vet_design_board.brief_image.backfill",
		queue="long",
		timeout=task_cover.BACKFILL_SECONDS,
		job_id="design-brief-backfill",
		deduplicate=True,
	)
	return {"queued": job is not None}
