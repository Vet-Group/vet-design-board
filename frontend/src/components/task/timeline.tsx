import { useState, type ReactNode } from 'react'
import { cn, formatServerDatetime } from '@vet/ui'
import { DESIGN_EVENT_LABEL, historyNote } from '../../lib/design-board-api'
import { shortDue } from '../../lib/due'
import type { DesignTaskComment, DesignTaskEvent, DesignTaskEventKind, DesignTaskRound } from '../../types/design-board'
import type { NameOf } from '../design-task-decide-dialogs'

/** What a move is, said after the name of who made it. */
const DID: Partial<Record<DesignTaskEventKind, string>> = {
  created: 'tạo yêu cầu',
  updated: 'sửa yêu cầu',
  assigned: 'giao việc',
  claimed: 'nhận việc',
  unclaimed: 'trả việc về danh sách',
  submitted: 'gửi',
  approved: 'duyệt',
  approval_withdrawn: 'rút duyệt',
  submission_edited: 'sửa file',
  submission_recalled: 'rút về làm tiếp',
  returned: 'trả lại',
  paused: 'tạm ngưng',
  resumed: 'mở lại',
  voided: 'huỷ task',
  sku_voided: 'huỷ SKU',
  revised: 'tạo task sửa',
  category_changed: 'đổi loại thiết kế',
  points_locked: 'chốt điểm',
  annotated: 'cập nhật đánh giá',
  prioritized: 'đổi mức ưu tiên',
  withdrawn: 'rút yêu cầu',
  imported: 'nhập từ Lark',
  fix_requested: 'dặn sửa',
  fix_cancelled: 'bỏ yêu cầu sửa file',
}

/** The dot of a move that puts work in someone's hands to look at, and of one that sends it back; the rest are grey. */
const TONE: Partial<Record<DesignTaskEventKind, string>> = {
  submitted: 'bg-success-dot',
  approved: 'bg-success-dot',
  file_taken_in: 'bg-success-dot',
  file_waits: 'bg-success-dot',
  file_kept: 'bg-success-dot',
  file_linked: 'bg-success-dot',
  returned: 'bg-critical',
  approval_withdrawn: 'bg-critical',
  fix_requested: 'bg-critical',
}

interface Item {
  key: string
  at: string
  says: ReactNode
  tone?: string
}

/** The moves that end a version with a reason, which the server keeps on the round. */
const REASONED = new Set<DesignTaskEventKind>(['returned', 'approval_withdrawn'])

/** What follows the move: the person's reason, or what changed, without the words the move itself says. */
function moreOf({ event, note }: DesignTaskEvent, nameOf: NameOf): { to?: string; words?: string | null } {
  const words = historyNote(event, note, nameOf)
  if (event === 'claimed') return {}
  if (event === 'assigned') {
    const [, to] = /^Designer: .* → ([^→,]+)$/.exec(words ?? '') ?? []
    return to && nameOf(null) !== to && to !== 'Chưa giao' ? { to: ` cho ${to}` } : { words }
  }
  if (event === 'prioritized') {
    const [, to] = /→ (.+)$/.exec(words ?? '') ?? []
    return to ? { to: `: ${to}` } : { words }
  }
  return { words }
}

/** A move as a sentence. The server notes one made on a version as "Lần 2", the page calls it V2, and its reason stands on the round. */
function eventItem(event: DesignTaskEvent, rounds: readonly DesignTaskRound[], nameOf: NameOf): Item {
  const [, no, rest] = /^Lần (\d+)(?:: (.*))?$/s.exec(event.note ?? '') ?? []
  const sent = event.event === 'submitted' ? rounds.find((round) => round.submitted_at === event.at) : undefined
  const version = no ?? sent?.round_no
  const reason = REASONED.has(event.event) ? rounds.find((round) => round.round_no === Number(no))?.return_reason : null
  const { to = '', words } = no ? { words: rest ?? reason } : moreOf(event, nameOf)
  const did = DID[event.event]
  const who = event.by_user ? nameOf(event.by_user) : ''
  const said = did && who ? `${who} ${did}` : (DESIGN_EVENT_LABEL[event.event] ?? event.event)
  return {
    key: `event-${event.idx}`,
    at: event.at ?? '',
    says: `${said}${version ? ` V${version}` : event.event === 'submitted' ? ' file' : ''}${to}${words ? `: ${words}` : ''}`,
    tone: TONE[event.event],
  }
}

/** What people wrote and what was done, in one line of time, newest first. */
function timelineItems({ comments, events, rounds, nameOf }: Said): Item[] {
  const items: Item[] = [
    ...events.map((event) => eventItem(event, rounds, nameOf)),
    ...comments.map((comment) => ({
      key: `comment-${comment.name}`,
      at: comment.creation,
      says: (
        <>
          <b className="font-semibold">{comment.author_name}</b>: {comment.body}
        </>
      ),
    })),
  ]
  // The sort is stable: of two at one moment, the one written later comes first once turned around.
  return items.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).reverse()
}

interface Said {
  comments: readonly DesignTaskComment[]
  events: readonly DesignTaskEvent[]
  rounds: readonly DesignTaskRound[]
  nameOf: NameOf
}

const FIRST = 4

/** Messages and history in one line of time, the newest few until the person asks for all. */
export function Timeline(said: Said) {
  const [all, setAll] = useState(false)
  const items = timelineItems(said)
  if (!items.length) return <p className="m-0 text-[13.5px] text-muted">Chưa có trao đổi nào.</p>
  const shown = all ? items : items.slice(0, FIRST)
  return (
    <>
      <ol aria-label="Trao đổi và lịch sử" className="m-0 list-none p-0">
        {shown.map((item, index) => (
          <li key={item.key} className="relative pb-3 pl-[18px] text-[13.5px] leading-5 last:pb-0">
            <span aria-hidden className={cn('absolute left-[3px] top-[7px] size-[7px] rounded-full', item.tone ?? 'bg-line-strong')} />
            {index < shown.length - 1 ? <span aria-hidden className="absolute -bottom-1 left-1.5 top-[17px] w-px bg-line" /> : null}
            <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.says}</span>
            {item.at ? (
              <time title={formatServerDatetime(item.at)} className="block text-[12.5px] tabular-nums text-muted">
                {shortDue(item.at)}
              </time>
            ) : null}
          </li>
        ))}
      </ol>
      {items.length > shown.length ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mt-2.5 cursor-pointer border-0 bg-transparent p-0 text-[13px] font-medium text-fg underline decoration-line-strong underline-offset-2 hover:decoration-ink mobile:min-h-11"
        >
          Xem cả {items.length} mục
        </button>
      ) : null}
    </>
  )
}
