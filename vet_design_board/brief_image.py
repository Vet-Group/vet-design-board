"""The picture of a card whose task has no cover yet: the oldest reference picture of its brief, small, and private.

A brief may hold what only the readers of the task may see, so nothing of it goes to the public preview bucket, where
`task_cover` keeps the covers made from results. The card is given an address of this site instead
(`design_board.brief_picture`), which asks at every opening whether the person may read the task and whether the picture
may still be shown.

- `sources(tasks)`: the one rule, asked for a set of tasks at once: the File each shows, or none. The job, the cards of a page,
  the address and the backfill all ask it, and nothing else decides. None for an order task, a personalized task (its own
  flag or that of its SKU), a task taken over from Lark and one that has, or ever had, a File marked as the customer's
  photo (`task_cover.CUSTOMER_FIELD`): the same picture may be attached a second time without the mark. Passed over: what
  is no image or too large (as for a cover), a File of somebody who neither asked for the task nor changed its brief, and
  what any round holds as a result or a mockup, by its URL: a result of the same bytes as a picture of the brief has the
  same URL, and that picture is then a result.
- `shown(versions)`: of a set of tasks with the version of the copy each has, those whose copy is of the File `sources` names.
- `withhold(tasks)` keeps that a task has a File marked as the customer's (`brief_picture_withheld`), for good, drops its copy
  and tells the open boards. Called by the task when a File is attached to it or taken off
  (`VETDesignTask.add_comment`), by `make` and by the backfill.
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
- `copy_of(doc)`: that File, when the task has its copy; `content_of(task)`: the content of the copy.
- `backfill()` records the marks there are, then runs `make` for the tasks whose copy is not of the File `sources` names,
  `BATCH` tasks at a time; `enqueue_backfill()` runs it on the long queue:
  `bench --site <site> execute vet_design_board.brief_image.enqueue_backfill`. A second run goes on where one stopped: what
  is right already is only compared.
"""

import base64
import hashlib

import frappe
from frappe.utils.file_manager import get_content_hash
from vet_erp.contract.storage import StorageUnavailable

from vet_design_board import design_task, design_task_notice, task_cover
from vet_design_board.design_board_setup import BRIEF, BRIEF_WRITE, TASK, writing

# How many tasks the backfill reads at a time.
BATCH = 200
# The pages of the backfill: the tasks with a mark they do not keep yet, and those with a copy or a File without a field.
MARKED = """select distinct t.name from `tabFile` f inner join `tabVET Design Task` t on t.name = f.attached_to_name
	where f.attached_to_doctype = %(task)s and f.attached_to_name > %(after)s and f.attached_to_field = %(customer)s
		and t.brief_picture_withheld = 0
	order by t.name limit %(batch)s"""
IN_PLAY = """(select name from `tabVET Design Brief Picture` where name > %(after)s order by name limit %(batch)s)
	union
	(select distinct attached_to_name from `tabFile` where attached_to_doctype = %(task)s
		and attached_to_name > %(after)s and ifnull(attached_to_field, '') = ''
		order by attached_to_name limit %(batch)s)
	order by 1 limit %(batch)s"""


def sources(tasks) -> dict[str, frappe._dict]:
	"""By task, the File of the reference picture a card of it shows, the oldest that may be; a task that shows none is left
	out. Beside it what the copy of the task was made from (`held_file`, `held_hash`), None without one. One read, whatever
	their number."""
	if not tasks:
		return {}
	# A result two edits took out of its round is in none of its lists: it is its designer's, not of who wrote the brief.
	rows = frappe.db.sql(
		"""select t.name as task, f.name, f.file_url, f.file_size, f.content_hash,
			b.source_file as held_file, b.source_hash as held_hash
		from `tabVET Design Task` t
		inner join `tabFile` f on f.attached_to_doctype = %(task)s and f.attached_to_name = t.name
		left join `tabVET Design Brief Picture` b on b.name = t.name
		where t.name in %(names)s and t.work_type in %(types)s and t.is_legacy = 0 and t.personalized = 0
			and t.brief_picture_withheld = 0
			and not exists (select 1 from `tabVET Design SKU` s where s.name = t.sku_ref and s.personalized = 1)
			and not exists (select 1 from `tabFile` c where c.attached_to_doctype = %(task)s
				and c.attached_to_name = t.name and c.attached_to_field = %(customer)s)
			and f.is_folder = 0 and ifnull(f.attached_to_field, '') = ''
			and (f.owner = t.requested_by or exists (select 1 from `tabVET Design Task Event` e
				where e.parent = t.name and e.event = %(update)s and e.by_user = f.owner))
			and not exists (select 1 from `tabVET Design Task Round` r where r.parent = t.name
				and locate(concat(char(10), f.file_url, char(10)), concat(char(10), concat_ws(char(10),
					r.result_files, r.previous_files, r.mockup_files), char(10))) > 0)
		order by f.creation, f.name""",
		{
			"task": TASK,
			"names": tuple(tasks),
			"types": design_task.WORK_TYPES,
			"customer": task_cover.CUSTOMER_FIELD,
			"update": design_task.EVENT_OF["update"],
		},
		as_dict=True,
	)
	found = {}
	for row in rows:
		if task_cover._is_image(row.file_url) and (row.file_size or 0) <= task_cover.MAX_BYTES:
			found.setdefault(row.task, row)
	return found


def shown(versions: dict[str, str | None]) -> dict[str, frappe._dict]:
	"""Of the tasks of `versions`, each with its `brief_picture_version`, those whose copy may be shown: it is there,
	and both it and the version are of the File `sources` names. By task, that File."""
	return {
		task: found
		for task, found in sources(versions).items()
		if (found.held_file, found.held_hash or "") == _made_from(found)
		and _version(found) == versions.get(task)
	}


def withhold(tasks) -> set[str]:
	"""Keep on those of `tasks` that have a File marked as the customer's photo, for good, that they do; drop the copies they
	had, and tell the open boards of these after the commit. The tasks a copy was dropped of."""
	marked = frappe.db.sql_list(
		"""select distinct t.name from `tabFile` f inner join `tabVET Design Task` t on t.name = f.attached_to_name
		where f.attached_to_doctype = %s and f.attached_to_name in %s and f.attached_to_field = %s
			and t.brief_picture_withheld = 0""",
		(TASK, tuple(tasks), task_cover.CUSTOMER_FIELD),
	)
	if not marked:
		return set()
	design_task.withhold_brief_pictures(marked)
	# After the lock of the tasks that write took, and `for update`: a copy a job committed meanwhile is seen too.
	had = frappe.db.sql_list(
		"select name from `tabVET Design Brief Picture` where name in %s for update", (tuple(marked),)
	)
	if had:
		frappe.db.delete(BRIEF, {"name": ["in", had]})
	for task in had:
		design_task_notice.tell_board(task)
	return set(had)


def _made_from(found: frappe._dict | None) -> tuple[str, str] | None:
	"""What tells the picture of one File from any other: a URL may come back with other bytes."""
	return (found.name, found.content_hash or "") if found else None


def _version(found: frappe._dict) -> str:
	"""A short text that changes with the picture, and says nothing of it."""
	return hashlib.sha256(":".join(_made_from(found)).encode()).hexdigest()[:12]


def _held(tasks) -> dict[str, tuple[str, str]]:
	"""By task, what the copy of each of `tasks` that has one was made from."""
	rows = frappe.get_all(
		BRIEF,
		filters={"name": ["in", list(tasks)]},
		fields=["name", "source_file", "source_hash"],
		limit_page_length=0,
	)
	return {row.name: (row.source_file, row.source_hash or "") for row in rows}


def copy_of(doc) -> frappe._dict | None:
	"""The File of the picture a card of the task shows, None when there is none or its copy is not of it. The content is
	not read: most openings only ask whether it changed."""
	return shown({doc.name: doc.brief_picture_version}).get(doc.name)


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
	if withhold([task]):
		return "cleared"
	found = sources([task]).get(task)
	if _held([task]).get(task) == _made_from(found):
		return "unchanged"
	small = _small(task, found) if found else None
	# The time to read and draw is over: a new transaction, so that what others committed meanwhile is seen, and the lock
	# of the task, so that a second job for it waits and then finds this one's row.
	task_cover._commit()
	there = frappe.db.sql("select name from `tabVET Design Task` where name = %s for update", task)
	if there and _made_from(sources([task]).get(task)) != _made_from(found):
		return "stale"
	held = _held([task]).get(task)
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


def _batches(page: str):
	"""The names `page` gives, `BATCH` at a time, each batch read when the one before is done with."""
	after = ""
	values = {"task": TASK, "customer": task_cover.CUSTOMER_FIELD, "batch": BATCH}
	while names := frappe.db.sql_list(page, {**values, "after": after}):
		yield names
		after = names[-1]


def backfill() -> dict:
	"""Keep every mark there is on its task, whether or not it has a copy, then `make` for each task whose copy is not of the
	File `sources` names; a batch at a time, and each task `make` ran for is committed, so a run that was stopped is gone on
	with by the next. A task that fails is logged and passed, and tried again by the next run; storage that is down stops
	the run. Counts only."""
	counts = dict.fromkeys(("checked", "made", "cleared", "failed", "stale", "unchanged"), 0)
	for names in _batches(MARKED):
		counts["cleared"] += len(withhold(names))
		task_cover._commit()
	for names in _batches(IN_PLAY):
		found, held = sources(names), _held(names)
		for name in names:
			if _made_from(found.get(name)) != held.get(name):
				counts["checked"] += 1
				counts[_backfill_one(name)] += 1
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
