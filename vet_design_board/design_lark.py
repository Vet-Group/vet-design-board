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
- `send_overdue_digests` is the daily job (hooks.py, 09:00): to the store group of each live store, one card listing the
  tasks past their deadline (the board's `due=overdue`, ERP tasks only), through the same `_post`. A store that fails
  never stops the next one, and a failure is logged with the store and the kind of error only.
"""

import json
from urllib.parse import quote

import frappe
import requests
from frappe import _
from frappe.utils import cint, get_url, getdate, now_datetime
from redis.exceptions import RedisError

from vet_erp.core import design_lark_card, egress
from vet_erp.error_log import log_error_without_locals
from vet_erp.integrations import http
from vet_erp.secrets import SecretBackendUnavailable, get_secret
from vet_erp.vet_connect import shadow
from vet_erp.vet_design.design_board_setup import CATEGORY, STORE, TASK
from vet_erp.vet_workspace import notifications

API = "https://open.larksuite.com/open-apis"
TOKEN_PATH = "/auth/v3/tenant_access_token/internal"
MESSAGE_PATH = "/im/v1/messages?receive_id_type=chat_id"
TIMEOUT = 10
SECRET_REF_KEY = "vet_design_lark_secret_ref"
TEST_CHATS_KEY = "vet_design_lark_test_chats"
JOB = "vet_erp.vet_design.design_lark.send"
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
	if http.environment() != egress.PRODUCTION and not frappe.conf.get(TEST_CHATS_KEY):
		found.append(_("Ngoài production chưa có nhóm Lark thử ({0}).").format(TEST_CHATS_KEY))
	return found


def _missing_chats(store: str) -> list[str]:
	code, new_chat, return_chat = frappe.db.get_value(
		STORE, store, ["store_code", "new_task_chat_id", "return_chat_id"]
	) or (store, None, None)
	if new_chat and return_chat:
		return []
	return [_("Store {0} chưa có đủ hai nhóm Lark (task mới, trả bài).").format(code)]


def send(task: str, kind: str, round_no: int = 0) -> None:
	title = f"design lark card {task} {kind}"
	if shadow.kill_switch_on():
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
			link=get_url(f"/workspace{notifications.design_task_link(task)}")
			+ ("&decide=1" if kind == design_lark_card.SUBMITTED else ""),
		)
	except (frappe.ValidationError, ValueError) as e:
		_error(f"{title} not sent: {type(e).__name__}")
		return
	_post(title, chat_id, content)


def send_overdue_digests() -> None:
	"""The 09:00 job: one card of the late tasks to the store group of each live store that has some. A store that
	fails is logged by its code and never stops the next one."""
	for store in frappe.get_all(STORE, filters={"status": "live"}, pluck="name", order_by="store_code"):
		try:
			_send_overdue_digest(store)
		except Exception as e:
			_error(f"design lark overdue digest {store} not sent: {type(e).__name__}")


def _send_overdue_digest(store: str) -> None:
	title = f"design lark overdue digest {store}"
	if shadow.kill_switch_on():
		frappe.logger("vet_design").warning(f"{title} not sent: kill switch")
		return
	if missing_for(store):
		return
	store_code, chat_id = frappe.db.get_value(STORE, store, ["store_code", "return_chat_id"])
	# The board's own definition of late (`due=overdue`). Tasks taken over from Lark are read-only history. Imported here:
	# the board imports `design_task`, which reaches this module.
	from vet_erp.vet_workspace.screens.design_board import overdue_filters

	rows = frappe.get_all(
		TASK,
		filters=[["design_store", "=", store], ["is_legacy", "=", 0], *overdue_filters(now_datetime())],
		fields=["sku", "work_type", "category", "deadline", "rounds_count"],
		order_by="deadline asc, name asc",
	)
	if not rows:
		return
	today = getdate()
	names = dict(frappe.get_all(CATEGORY, fields=["name", "category_name"], as_list=True))
	try:
		content = design_lark_card.overdue_digest(
			store_code=store_code,
			tasks=[
				{
					"sku": row.sku,
					"work_type": row.work_type,
					"category": names.get(row.category) or "",
					"deadline": getdate(row.deadline).strftime("%d/%m/%Y"),
					"days_late": (today - getdate(row.deadline)).days,
					"round_no": cint(row.rounds_count),
				}
				for row in rows
			],
			link=get_url(f"/workspace/design/board?store={quote(store, safe='')}&due=overdue"),
		)
	except (frappe.ValidationError, ValueError) as e:
		_error(f"{title} not sent: {type(e).__name__}")
		return
	_post(title, chat_id, content)


def _post(title: str, chat_id: str, content: dict) -> None:
	"""The bot's token and the card to `chat_id`, both through the egress guard; outside production only to a chat of
	`TEST_CHATS_KEY`."""
	gates = {"feature_enabled": True, "host_allowed": chat_id in (frappe.conf.get(TEST_CHATS_KEY) or [])}
	try:
		secret_bot = get_secret(frappe.conf.get(SECRET_REF_KEY) or "")
		if (
			not isinstance(secret_bot, dict)
			or not secret_bot.get("app_id")
			or not secret_bot.get("secret_app")
		):
			raise SecretBackendUnavailable("not an app id and secret")
		response = http.request(
			"POST",
			API + TOKEN_PATH,
			target_kind=egress.LARK_IM,
			gates=gates,
			headers={"Content-Type": "application/json; charset=utf-8"},
			data=http.HiddenBytes(
				json.dumps({"app_id": secret_bot["app_id"], "app_secret": secret_bot["secret_app"]}).encode()
			),
			timeout=TIMEOUT,
			allow_redirects=False,
		)
		secret_tenant_token = _answer(response).get("tenant_access_token") if response.ok else None
		if not secret_tenant_token:
			_log(title, response)
			return
		secret_headers = {
			"Authorization": f"Bearer {secret_tenant_token}",
			"Content-Type": "application/json; charset=utf-8",
		}
		response = http.request(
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
	except (http.EgressDenied, requests.RequestException) as e:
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
