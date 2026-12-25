"""Cards to a store's Lark groups about a design task: the designers group (`new_task_chat_id`) when a task is created,
the store group (`return_chat_id`) when the designer hands in a round, with a link to the decision. Approval and
revision stay on the ERP (bell and Web Push, `design_task_notice`).

- `queue` runs in the move's transaction and queues one job after the commit, only when the bot and the store are
  configured (`missing_for`). The round is fixed then, so two fast submissions make "Lần 1" and "Lần 2".
- `send` is the job: the kill switch first, then the bot's secret (site config `vet_design_lark_secret_ref`, an
  OpenBao ref of `{app_id, secret_app}`), a tenant token, and the card, both through the egress guard as `LARK_IM`.
  Outside production the chat must be in site config `vet_design_lark_test_chats`. A failure goes to the Error Log
  with the task, the event and the status or the kind of error, never the card, the body or a token. No retry: the
  task and its in-app notices exist, a missed card is no lost work.
- `queue_comment` and `send_comment` are the card of a comment on a task, to the designers group (`new_task_chat_id`):
  at most one a task in `COMMENT_WINDOW` seconds, taken as a claim in the cache just before the card goes (`_claim_comment`),
  so the kill switch or a missing bot never uses up the window. The card names the SKU and who wrote, never the text of
  the comment (`design_lark_card.commented`), and goes through `send_to_chat` like every card of the designers group.
- `queue_designer` and `send_designer` are the message to a designer when a task is given to them (`assigned`) or sent
  back for fixes (`fix`): one job a task, event, round and designer (`job_id`, after the commit), through `send_to_chat`.
  The site decides where it goes (`_designer_chats`): unless site config `LIVE_KEY` is on, only to the chats of
  `TEST_CHATS_KEY`, as a trial card that names the designer it is meant for, and nothing when none is set; live, to the
  designers group of the task's store (`new_task_chat_id`), naming the designer: there is no Lark id per designer to
  message one person. Default: not live. The task's free text never reaches the card (`design_lark_card.for_designer`).
- `send_digests` is the daily job (hooks.py, 09:00): to the store group of each live store, one card of the ERP tasks
  that need a look, through the same `_post`: past their deadline (the board's `due=overdue`), without work for
  `STALE_DAYS` days, or returned `RETURNED_ROUNDS` times or more. A store with none gets no card; a store that fails
  never stops the next one, and a failure is logged with the store, the frames and the class of the error (its message
  only when the app wrote it), never the card or a token. The bot's token is asked once for the run.
"""

import hashlib
import json
from datetime import timedelta
from urllib.parse import quote

import frappe
import requests
from frappe import _
from frappe.utils import cint, get_url, getdate, now_datetime
from redis.exceptions import RedisError
from rq.timeouts import JobTimeoutException
from vet_erp.contract import egress
from vet_erp.contract.egress import SecretBackendUnavailable, get_secret
from vet_erp.contract.ops import log_error_without_locals, traceback_without_message

from vet_design_board import design_board_hooks
from vet_design_board.core import board_free_filter as free_filter
from vet_design_board.core import design_lark_card
from vet_design_board.core import design_task_flow as flow
from vet_design_board.design_board_setup import CATEGORY, STORE, TASK

API = "https://open.larksuite.com/open-apis"
TOKEN_PATH = "/auth/v3/tenant_access_token/internal"
MESSAGE_PATH = "/im/v1/messages?receive_id_type=chat_id"
TIMEOUT = 10
SECRET_REF_KEY = "vet_design_lark_secret_ref"
TEST_CHATS_KEY = "vet_design_lark_test_chats"
JOB = "vet_design_board.design_lark.send"
COMMENT_JOB = "vet_design_board.design_lark.send_comment"
DESIGNER_JOB = "vet_design_board.design_lark.send_designer"
LIVE_KEY = "vet_design_lark_designer_live"
COMMENT_CLAIM_PREFIX = "design_comment_card:"
COMMENT_WINDOW = 15 * 60
# What the card calls a person who has no name: never the e-mail address that is their user id.
NO_NAME = "Designer"
CHAT_OF = {design_lark_card.CREATED: "new_task_chat_id", design_lark_card.SUBMITTED: "return_chat_id"}


def queue(name: str, event: str, round_no: int = 0) -> None:
	store = frappe.db.get_value(TASK, name, "design_store")
	if not store or missing_for(store):
		return
	try:
		# `kind`, not `event`: `frappe.enqueue` keeps an `event` argument for itself and never hands it to the job.
		frappe.enqueue(
			JOB, queue="short", task=name, kind=event, round_no=round_no, enqueue_after_commit=True
		)
	except (RedisError, OSError, frappe.exceptions.QueueOverloaded):
		# The queue is reached (and its size checked) at once, even for a job queued after the commit; as a push, a card
		# never fails the move.
		log_error_without_locals(f"design lark card {name} {event} not queued")


def name_of(user) -> str:
	"""The name a card or a list shows for `user` (a row with `name`, `full_name` and `email`): the full name, unless it
	is empty or is derived from the e-mail address (the sign-in sets the first name to the part before the `@` when the
	identity provider gives none), which is `NO_NAME`."""
	name = (user.full_name or "").strip()
	local = (user.email or user.name).split("@")[0].strip().lower()
	return NO_NAME if not name or "@" in name or name.lower() == local else name


def queue_comment(name: str, commenter: str) -> None:
	"""Queue the card of a comment by `commenter` on task `name`, after the commit; nothing when the bot or the group of
	the task's store is not set, nor for a general design task nobody was given (the group never heard of it: it waits
	for the Creative Lead)."""
	store, work_type, designer = frappe.db.get_value(
		TASK, name, ["design_store", "work_type", "designer"]
	) or (
		None,
		None,
		None,
	)
	if work_type == "design" and not designer:
		return
	if not store or _missing_bot() or not frappe.db.get_value(STORE, store, "new_task_chat_id"):
		return
	try:
		frappe.enqueue(COMMENT_JOB, queue="short", task=name, commenter=commenter, enqueue_after_commit=True)
	except (RedisError, OSError, frappe.exceptions.QueueOverloaded):
		# As a push, a card never fails the comment.
		log_error_without_locals(f"design lark comment card {name} not queued")


def _designer_chats(store: str) -> list[str]:
	"""Where a message to a designer of `store` goes: the designers group when the site is live for designers, else the
	test chats; an empty list when that place is not set."""
	if cint(frappe.conf.get(LIVE_KEY)):
		chat = frappe.db.get_value(STORE, store, "new_task_chat_id")
		return [chat] if chat else []
	chats = frappe.conf.get(TEST_CHATS_KEY)
	return list(chats) if isinstance(chats, list | tuple) else []


def queue_designer(name: str, event: str, round_no: int = 0) -> None:
	"""Queue the message to the designer of task `name` for `event` (`design_lark_card.ASSIGNED` or `FIX`), after the
	commit; nothing without a designer, the bot or a place to send to, and nothing to the person who made the move (a
	task they gave themselves). Two requests for one task, event, round and designer queue one job (`job_id`, the
	designer hashed: Frappe logs job ids); the dedupe holds across requests only, as the job is queued after the commit,
	so two calls in one request queue two."""
	designer, store = frappe.db.get_value(TASK, name, ["designer", "design_store"]) or (None, None)
	if (
		not designer
		or designer == frappe.session.user
		or not store
		or _missing_bot()
		or not _designer_chats(store)
	):
		return
	try:
		frappe.enqueue(
			DESIGNER_JOB,
			queue="short",
			task=name,
			kind=event,
			designer=designer,
			round_no=round_no,
			job_id=f"design_lark_designer:{name}:{event}:{round_no}:{hashlib.sha1(designer.encode()).hexdigest()[:12]}",
			deduplicate=True,
			enqueue_after_commit=True,
		)
	except (RedisError, OSError, frappe.exceptions.QueueOverloaded):
		# As a push, a message never fails the move.
		log_error_without_locals(f"design lark designer message {name} {event} not queued")


def send_designer(task: str, kind: str, designer: str, round_no: int = 0) -> None:
	"""The job of `queue_designer`: the card to `_designer_chats`, nothing while the kill switch is on or when the task
	has moved to another designer since."""
	title = f"design lark designer message {task} {kind}"
	if egress.kill_switch_on():
		frappe.logger("vet_design").warning(f"{title} not sent: kill switch")
		return
	row = frappe.db.get_value(
		TASK,
		task,
		["design_store", "sku", "work_type", "category", "deadline", "designer"],
		as_dict=True,
	)
	person = frappe.db.get_value("User", designer, ["name", "full_name", "email"], as_dict=True)
	if not row or row.designer != designer or not person:
		return
	chats = _designer_chats(row.design_store)
	if not chats:
		return
	try:
		content = design_lark_card.for_designer(
			kind,
			sku=row.sku,
			store_code=frappe.db.get_value(STORE, row.design_store, "store_code"),
			work_type=row.work_type,
			category=frappe.db.get_value(CATEGORY, row.category, "category_name") if row.category else "",
			deadline=getdate(row.deadline).strftime("%d/%m/%Y") if row.deadline else "",
			round_no=cint(round_no),
			designer=name_of(person),
			trial=not cint(frappe.conf.get(LIVE_KEY)),
			link=get_url(f"/workspace{design_board_hooks.task_link(task)}"),
		)
	except (frappe.ValidationError, ValueError) as e:
		_error(f"{title} not sent: {type(e).__name__}")
		return
	tokens: dict = {}
	for chat in chats:
		send_to_chat(title, chat, content, tokens)


def _claim_comment(task: str) -> bool:
	"""True for the first call in `COMMENT_WINDOW` seconds for `task`, False for the others; False too when the cache
	cannot say."""
	key = frappe.cache.make_key(f"{COMMENT_CLAIM_PREFIX}{task}")
	try:
		# `key` comes from `make_key`: the site's own; set_value has no NX option.
		return bool(frappe.cache.set(name=key, value=1, nx=True, ex=COMMENT_WINDOW))  # nosemgrep
	except RedisError:
		log_error_without_locals("design lark comment card: claim not taken, cache unreachable")
		return False


def send_comment(task: str, commenter: str) -> None:
	"""The job of `queue_comment`: one card to the designers group of the task's store, at most one in a window."""
	title = f"design lark comment card {task}"
	if egress.kill_switch_on():
		frappe.logger("vet_design").warning(f"{title} not sent: kill switch")
		return
	row = frappe.db.get_value(TASK, task, ["design_store", "sku"], as_dict=True)
	if not row:
		return
	store = frappe.db.get_value(STORE, row.design_store, ["store_code", "new_task_chat_id"], as_dict=True)
	author = frappe.db.get_value("User", commenter, ["name", "full_name", "email"], as_dict=True)
	if not store or not store.new_task_chat_id or not author or _missing_bot() or not _claim_comment(task):
		return
	try:
		content = design_lark_card.commented(
			sku=row.sku,
			store_code=store.store_code,
			commenter=name_of(author),
			link=get_url(f"/workspace{design_board_hooks.task_link(task)}"),
		)
	except ValueError as e:
		_error(f"{title} not sent: {type(e).__name__}")
		return
	send_to_chat(title, store.new_task_chat_id, content, {})


def missing() -> list[str]:
	"""What keeps the cards from being sent: the bot, outside production a test group, and per live store its two
	groups."""
	found = _missing_bot()
	for store in frappe.get_all(STORE, filters={"status": "live"}, pluck="name", order_by="store_code"):
		found += _missing_chats(store)
	return found


def missing_for(store: str) -> list[str]:
	return _missing_bot() + _missing_chats(store)


def _missing_bot() -> list[str]:
	found = []
	if not frappe.conf.get(SECRET_REF_KEY):
		found.append(_("Chưa cài bot Lark gửi thẻ ({0}).").format(SECRET_REF_KEY))
	if egress.environment() != egress.PRODUCTION and not frappe.conf.get(TEST_CHATS_KEY):
		found.append(_("Ngoài production chưa có nhóm Lark thử ({0}).").format(TEST_CHATS_KEY))
	return found


def _missing_chats(store: str) -> list[str]:
	code, new_chat, return_chat = frappe.db.get_value(
		STORE, store, ["store_code", "new_task_chat_id", "return_chat_id"]
	) or (store, None, None)
	if new_chat and return_chat:
		return []
	return [_("Store {0} chưa có đủ hai nhóm Lark (task mới, thiết kế đã gửi).").format(code)]


def send(task: str, kind: str, round_no: int = 0) -> None:
	title = f"design lark card {task} {kind}"
	if egress.kill_switch_on():
		frappe.logger("vet_design").warning(f"{title} not sent: kill switch")
		return
	row = frappe.db.get_value(
		TASK, task, ["design_store", "sku", "work_type", "category", "deadline"], as_dict=True
	)
	if not row:
		return
	store_code, chat_id = frappe.db.get_value(STORE, row.design_store, ["store_code", CHAT_OF[kind]]) or (
		None,
		None,
	)
	if not chat_id:
		return
	try:
		content = design_lark_card.card(
			kind,
			sku=row.sku,
			store_code=store_code,
			work_type=row.work_type,
			category=frappe.db.get_value(CATEGORY, row.category, "category_name") if row.category else "",
			deadline=getdate(row.deadline).strftime("%d/%m/%Y") if row.deadline else "",
			round_no=cint(round_no),
			link=get_url(f"/workspace{design_board_hooks.task_link(task)}")
			+ ("&decide=1" if kind == design_lark_card.SUBMITTED else ""),
		)
	except (frappe.ValidationError, ValueError) as e:
		_error(f"{title} not sent: {type(e).__name__}")
		return
	_post(title, chat_id, content)


def send_digests() -> None:
	"""The 09:00 job: one card to the store group of each live store that has tasks to look at. A store that fails is
	logged by its code and never stops the next one; the category names and the bot's token are read once for the run."""
	names = dict(frappe.get_all(CATEGORY, fields=["name", "category_name"], as_list=True))
	tokens: dict = {}
	for store in frappe.get_all(STORE, filters={"status": "live"}, pluck="name", order_by="store_code"):
		try:
			_send_digest(store, names, tokens)
		except JobTimeoutException:
			raise  # the job stops, it is not one more failed store
		except Exception as e:
			# The frames and the class, the message only when the app wrote it: a library error may quote a request.
			log_error_without_locals(
				f"design lark digest {store} not sent: {type(e).__name__}", trace=traceback_without_message(e)
			)


def _send_digest(store: str, names: dict, tokens: dict) -> None:
	title = f"design lark digest {store}"
	if egress.kill_switch_on():
		frappe.logger("vet_design").warning(f"{title} not sent: kill switch")
		return
	if missing_for(store):
		return
	store_code, chat_id = frappe.db.get_value(STORE, store, ["store_code", "return_chat_id"])
	# The board's own definition of late (`due=overdue`). Tasks taken over from Lark are read-only history. Imported here:
	# the board imports `design_task`, which reaches this module.
	from vet_design_board.screens.design_board import overdue_filters

	now, rows = now_datetime(), design_lark_card.DIGEST_ROWS
	own = [["design_store", "=", store], ["is_legacy", "=", 0]]
	fields = ["name", "sku", "work_type", "category", "status", "fix_requested", "deadline", "rounds_count"]
	# Each section reads the rows it lists and counts the rest: a store with hundreds of late tasks costs the same.
	# An order task done with a fix asked of it is late like any open one (`fixes`): its filters hold a nested group, so
	# they are joined with "and", and counted by a read, which takes one (`frappe.db.count` does not).
	late_filters = free_filter.joined([*own, *overdue_filters(now, fixes=True)], "and")
	late = frappe.get_all(
		TASK, filters=late_filters, fields=fields, order_by="deadline asc, name asc", limit_page_length=rows
	)
	late_total = (
		len(late)
		if len(late) < rows
		else frappe.get_all(TASK, filters=late_filters, fields=[{"COUNT": "*", "as": "total"}])[0].total
	)
	cutoff = now - timedelta(days=design_lark_card.STALE_DAYS)
	activity = _activity(store, cutoff)
	still = sorted(
		(r for r in activity if r[1] and r[1] < cutoff), key=lambda r: (r[1], r[0])
	)  # longest first
	often = sorted(
		(r for r in activity if r[2] >= design_lark_card.RETURNED_ROUNDS), key=lambda r: (-r[2], r[0])
	)
	listed = {name for name, _last, _returns in [*still[:rows], *often[:rows]]}
	detail = {}
	if listed:
		detail = {
			task.name: task
			for task in frappe.get_all(TASK, filters=[["name", "in", sorted(listed)]], fields=fields)
		}

	def row(task, **extra) -> dict:
		return {
			"sku": task.sku,
			"work_type": task.work_type,
			"category": names.get(task.category) or "",
			"status": flow.column_of(task.status, task.fix_requested),
			**extra,
		}

	sections = {
		design_lark_card.OVERDUE: (
			[
				row(
					task,
					deadline=getdate(task.deadline).strftime("%d/%m/%Y"),
					days_late=design_lark_card.late_days(task.deadline, now),
					round_no=cint(task.rounds_count),
				)
				for task in late
			],
			late_total,
		),
		design_lark_card.STILL: (
			[row(detail[name], days_idle=(now - last_work).days) for name, last_work, _ in still[:rows]],
			len(still),
		),
		design_lark_card.RETURNED: (
			[row(detail[name], returns=returns) for name, _, returns in often[:rows]],
			len(often),
		),
	}
	if not any(total for _tasks, total in sections.values()):
		return
	try:
		link = get_url(f"/workspace/design/board?store={quote(store, safe='')}&legacy=0")
		content = design_lark_card.digest(
			store_code=store_code,
			sections=sections,
			store_link=link,
			overdue_link=link + design_lark_card.OVERDUE_SUFFIX,
		)
	except (frappe.ValidationError, ValueError) as e:
		_error(f"{title} not sent: {type(e).__name__}")
		return
	_post(title, chat_id, content, tokens)


# What counts as work on a task is an event of it, never `modified`, which any save bumps. `design_task.write` adds one
# event to every move, so the newest of these is the last claim, give-back, submission, return, approval or resume (a
# task given back waits for a taker again from then); the creation (or the revision a task starts with) starts the
# clock of a task nobody has taken. Assigning and editing the brief are
# the seller's, not work on the task, and a comment is no event of the task. The same rows count the returns.
WORK_EVENTS = (
	"created",
	"revised",
	"claimed",
	"unclaimed",
	"submitted",
	"returned",
	"approval_withdrawn",
	"approved",
	"fix_requested",
	"resumed",
	"submission_recalled",
)


def _activity(store: str, cutoff) -> list[tuple]:
	"""(task, time of its last work, times it was returned) of the open ERP tasks of `store` (an order task done with a fix
	asked of it too, whose clock starts at the ask) with no work since `cutoff` or returned `RETURNED_ROUNDS` times: one
	query for the store, whatever the number of its tasks."""
	rows = frappe.db.sql(
		"""select t.name, max(case when e.event in %(work)s then e.`at` end) as last_work,
			sum(e.event in ('returned', 'approval_withdrawn')) as times_returned
		from `tabVET Design Task` t
		join `tabVET Design Task Event` e on e.parent = t.name and e.parenttype = %(task)s
		where t.design_store = %(store)s and t.is_legacy = 0
			and (t.status not in %(inactive)s or t.fix_requested = 1)
		group by t.name
		having last_work < %(cutoff)s or times_returned >= %(rounds)s""",
		{
			"work": WORK_EVENTS,
			"task": TASK,
			"store": store,
			"inactive": tuple(flow.NOT_ACTIVE),
			"cutoff": cutoff,
			"rounds": design_lark_card.RETURNED_ROUNDS,
		},
	)
	return [(name, last_work, cint(times)) for name, last_work, times in rows]


def _tenant_token(title: str, gates: dict) -> str | None:
	"""A tenant token of the bot, through the egress guard; None (logged) when Lark refuses it."""
	secret_bot = get_secret(frappe.conf.get(SECRET_REF_KEY) or "")
	if not isinstance(secret_bot, dict) or not secret_bot.get("app_id") or not secret_bot.get("secret_app"):
		raise SecretBackendUnavailable("not an app id and secret")
	response = egress.request(
		"POST",
		API + TOKEN_PATH,
		target_kind=egress.LARK_IM,
		gates=gates,
		headers={"Content-Type": "application/json; charset=utf-8"},
		data=egress.HiddenBytes(
			json.dumps({"app_id": secret_bot["app_id"], "app_secret": secret_bot["secret_app"]}).encode()
		),
		timeout=TIMEOUT,
		allow_redirects=False,
	)
	secret_tenant_token = _answer(response).get("tenant_access_token") if response.ok else None
	if not secret_tenant_token:
		_log(title, response)
	return secret_tenant_token


def send_to_chat(title: str, chat_id: str, content: dict, tokens: dict) -> None:
	"""A card to a group that is not the one of a task, with the guards of every card: nothing while the kill switch is
	on or the bot is not set, and outside production only to a chat of `TEST_CHATS_KEY`. `tokens` is the dict of the run
	(`_post`); `title` names no chat, as it goes to the Error Log."""
	if egress.kill_switch_on():
		frappe.logger("vet_design").warning(f"{title} not sent: kill switch")
		return
	if _missing_bot():
		return
	_post(title, chat_id, content, tokens)


def _post(title: str, chat_id: str, content: dict, tokens: dict | None = None) -> None:
	"""The bot's token and the card to `chat_id`, both through the egress guard; outside production only to a chat of
	`TEST_CHATS_KEY`. A job that sends several cards passes `tokens`, a dict that keeps the token after the first."""
	gates = {"feature_enabled": True, "host_allowed": chat_id in (frappe.conf.get(TEST_CHATS_KEY) or [])}
	try:
		secret_tenant_token = (tokens or {}).get("tenant") or _tenant_token(title, gates)
		if not secret_tenant_token:
			return
		if tokens is not None:
			tokens["tenant"] = secret_tenant_token
		secret_headers = {
			"Authorization": f"Bearer {secret_tenant_token}",
			"Content-Type": "application/json; charset=utf-8",
		}
		response = egress.request(
			"POST",
			API + MESSAGE_PATH,
			target_kind=egress.LARK_IM,
			gates=gates,
			headers=secret_headers,
			data=json.dumps(
				{"receive_id": chat_id, "msg_type": "interactive", "content": json.dumps(content)}
			),
			timeout=TIMEOUT,
			allow_redirects=False,
		)
		if not response.ok or _answer(response).get("code") != 0:
			_log(title, response)
	except (frappe.ValidationError, SecretBackendUnavailable, ValueError) as e:
		_error(f"{title} not sent: {type(e).__name__}")
	except (egress.EgressDenied, requests.RequestException) as e:
		_error(f"{title} not sent: {type(e).__name__}")


def _answer(response) -> dict:
	try:
		body = response.json()
	except ValueError:
		return {}
	return body if isinstance(body, dict) else {}


def _log(title: str, response) -> None:
	_error(f"{title} not sent: HTTP {response.status_code} code {_answer(response).get('code')}")


def _error(title: str) -> None:
	frappe.log_error(title=title, message=title)
