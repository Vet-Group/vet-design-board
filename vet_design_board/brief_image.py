"""The picture of a card whose task has no cover yet: the oldest reference picture of its brief, small, and private.

A brief may hold what only the readers of the task may see, so nothing of it goes to the public preview bucket, where
`task_cover` keeps the covers made from results. The card is given an address of this site instead
(`design_board.brief_picture`), which asks at every opening whether the person may read the task and whether the picture
may still be shown.

- `source(doc)`: the File of the picture. None for an order task, a personalized task (its own flag or that of its SKU),
  a task taken over from Lark and one that has, or ever had, a File marked as the customer's photo
  (`task_cover.CUSTOMER_FIELD`): the same picture may be attached a second time without the mark. Passed over: what is no
  image or too large (as for a cover), a mockup, a result of any round, and a File of somebody who neither asked for the
  task nor changed its brief.
- `withhold_if_marked(task)` keeps that a task has such a File (`brief_picture_withheld`), for good. Called by the task when
  a File is attached to it or taken off (`VETDesignTask.add_comment`), and by `make`.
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
- `current(tasks)`: those of a page of tasks whose copy may still be shown, asked at once, before a card gives its address.
- `backfill()` drops the copies no longer wanted and makes those of the tasks that have none, `BATCH` tasks at a time;
  `enqueue_backfill()` runs it on the long queue:
  `bench --site <site> execute vet_design_board.brief_image.enqueue_backfill`. A second run goes on where one stopped: a
  task that has its copy is not looked at again.
"""

import base64
import hashlib

import frappe
from frappe.utils.file_manager import get_content_hash
from vet_erp.contract.storage import StorageUnavailable

from vet_design_board import design_task, design_task_notice, task_cover
from vet_design_board.design_board_setup import BRIEF, BRIEF_WRITE, SKU, TASK, writing

# How many tasks the backfill reads the names of at a time.
BATCH = 200
# What `_allowed` and the mark ask, on the task `t`.
MAY_SHOW = """t.work_type in %(types)s and t.is_legacy = 0 and t.personalized = 0 and t.brief_picture_withheld = 0
	and not exists (select 1 from `tabVET Design SKU` s where s.name = t.sku_ref and s.personalized = 1)
	and not exists (select 1 from `tabFile` c where c.attached_to_doctype = %(task)s and c.attached_to_name = t.name
		and c.attached_to_field = %(customer)s)"""


def _allowed(doc) -> bool:
	"""Whether a card of the task may show its brief."""
	return (
		doc.work_type in design_task.WORK_TYPES
		and not doc.is_legacy
		and not doc.personalized
		and not doc.brief_picture_withheld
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
	if any(f.attached_to_field == task_cover.CUSTOMER_FIELD for f in attached):
		return None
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
			and task_cover._is_image(f.file_url)
			and (f.file_size or 0) <= task_cover.MAX_BYTES
		):
			return f
	return None


def withhold_if_marked(task: str) -> bool:
	"""Keep on the task, for good, that it has a File marked as the customer's photo, and drop its copy; whether it has one."""
	marked = {
		"attached_to_doctype": TASK,
		"attached_to_name": task,
		"attached_to_field": task_cover.CUSTOMER_FIELD,
	}
	if not frappe.db.exists("File", marked):
		return False
	if not frappe.db.get_value(TASK, task, "brief_picture_withheld"):
		design_task.withhold_brief_picture(task)
	frappe.db.delete(BRIEF, {"name": task})
	return True


def _params(**values) -> dict:
	return {"types": design_task.WORK_TYPES, "task": TASK, "customer": task_cover.CUSTOMER_FIELD, **values}


def current(tasks: list[str]) -> set[str]:
	"""Those of `tasks` whose copy was made from a File that is still on the task, with the same bytes and no mark, and which
	may still show their brief: one read for a page, so that no card gives an address that would be refused."""
	if not tasks:
		return set()
	rows = frappe.db.sql(
		f"""select t.name from `tabVET Design Brief Picture` b
		inner join `tabVET Design Task` t on t.name = b.name
		inner join `tabFile` f on f.name = b.source_file
		where b.name in %(names)s and f.attached_to_doctype = %(task)s and f.attached_to_name = t.name
			and ifnull(f.attached_to_field, '') = '' and ifnull(f.content_hash, '') = ifnull(b.source_hash, '')
			and {MAY_SHOW}""",  # nosemgrep: frappe-sql-format-injection -- a constant of this file
		_params(names=tuple(tasks)),
	)
	return {name for (name,) in rows}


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
	had = _held(task)
	if withhold_if_marked(task):
		if tell and had:
			design_task_notice.tell_board(task)
		return "cleared" if had else "unchanged"
	doc = frappe.get_doc(TASK, task) if frappe.db.exists(TASK, task) else None
	found = source(doc) if doc else None
	if had == _made_from(found):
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


def _outdated(after: str) -> tuple[list[str], str | None]:
	"""Of the next `BATCH` copies after the task `after`, the tasks whose copy is no longer wanted or no longer the right one,
	the tasks that are gone included; and the last task looked at, None at the end."""
	names = frappe.get_all(
		BRIEF, filters={"name": [">", after]}, order_by="name asc", limit_page_length=BATCH, pluck="name"
	)
	good = current(names)
	return [name for name in names if name not in good], names[-1] if names else None


def _without(after: str) -> tuple[list[str], str | None]:
	"""The next `BATCH` tasks after `after` that have no copy and an image that may be of their brief, by whoever wrote it;
	and the last of them."""
	rows = frappe.db.sql(
		f"""select t.name from `tabVET Design Task` t
		where t.name > %(after)s and {MAY_SHOW}
			and not exists (select 1 from `tabVET Design Brief Picture` b where b.name = t.name)
			and exists (select 1 from `tabFile` f where f.attached_to_doctype = %(task)s and f.attached_to_name = t.name
				and f.is_folder = 0 and ifnull(f.attached_to_field, '') = '' and ifnull(f.file_size, 0) <= %(most)s
				and lower(substring_index(f.file_url, '.', -1)) in %(images)s
				and (f.owner = t.requested_by or exists (select 1 from `tabVET Design Task Event` e
					where e.parent = t.name and e.event = %(update)s and e.by_user = f.owner)))
		order by t.name limit %(batch)s""",  # nosemgrep: frappe-sql-format-injection -- a constant of this file
		_params(
			after=after,
			most=task_cover.MAX_BYTES,
			images=tuple(sorted(ext[1:] for ext in task_cover.IMAGE_EXTENSIONS)),
			update=design_task.EVENT_OF["update"],
			batch=BATCH,
		),
	)
	names = [name for (name,) in rows]
	return names, names[-1] if names else None


def backfill() -> dict:
	"""`make` for every task whose copy is no longer the right one, then for every task that has none and may have one
	(`_outdated`, `_without`), a batch of names at a time; each task is committed, so a run that was stopped is gone on with
	by the next. A task that fails is logged and passed, and tried again by the next run; storage that is down stops the
	run. Counts only."""
	counts = dict.fromkeys(("checked", "made", "cleared", "failed", "stale", "unchanged"), 0)
	for batch in (_outdated, _without):
		names, last = batch("")
		while last is not None:
			for name in names:
				outcome = _backfill_one(name)
				counts["checked"] += 1
				counts[outcome] += 1
			names, last = batch(last)
	return counts


def _backfill_one(name: str) -> str:
	try:
		outcome = make(name)
	except StorageUnavailable:
		raise
	except Exception as error:  # one bad task must not stop the run
		frappe.db.rollback()  # what it wrote of this task; the tasks before are committed
		frappe.log_error(title="Design brief picture not made", message=f"{name}: {type(error).__name__}")
		outcome = "failed"
	task_cover._commit()  # an unchanged one too: it may hold the lock of its task
	return outcome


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
