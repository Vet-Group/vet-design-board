import type { ReactNode } from 'react'
import { Badge, Button, cn, formatServerDatetime } from '@vet/ui'
import { DESIGN_EVENT_LABEL, historyNote } from '../../lib/design-board-api'
import { dueText } from '../../lib/due'
import type { DesignPin, DesignTaskComment, DesignTaskEvent, DesignTaskEventKind, DesignTaskRound } from '../../types/design-board'
import { pinItemId } from '../design-round-pins'
import type { NameOf } from '../design-task-decide-dialogs'

/** The number of a pin, on the picture and on its line. */
export const PIN_NUMBER = 'grid size-5 place-items-center rounded-full bg-ink text-[11px] font-semibold leading-none text-on-ink'

/** The moves that put work in someone's hands to look at: a green dot, as the rest are grey. */
const HANDED_IN = new Set<DesignTaskEventKind>(['submitted', 'approved', 'file_taken_in', 'file_kept', 'file_linked'])

interface Item {
  key: string
  at: string
  who: string
  /** What happened; a comment or a pin says only its own words. */
  title?: string
  words?: string | null
  sent?: boolean
  pin?: { pin: DesignPin; n: number }
}

/** The moves that end a version with a reason, which the server keeps on the round. */
const REASONED = new Set<DesignTaskEventKind>(['returned', 'approval_withdrawn'])

/** A move of one version: the server notes it as "Lần 2", the page calls it V2, and the reason comes from the round. */
function eventWords(event: DesignTaskEvent, rounds: readonly DesignTaskRound[], nameOf: NameOf): Pick<Item, 'title' | 'words'> {
  const title = DESIGN_EVENT_LABEL[event.event] ?? event.event
  const [, no, rest] = /^Lần (\d+)(?:: (.*))?$/s.exec(event.note ?? '') ?? []
  if (!no) return { title, words: historyNote(event.event, event.note, nameOf) }
  const reason = REASONED.has(event.event) ? rounds.find((round) => round.round_no === Number(no))?.return_reason : null
  return { title: `${title} V${no}`, words: rest ?? reason }
}

/** Comments, moves and the pins of the newest round in one line of time, newest first. */
export function timelineItems({ comments, events, rounds, nameOf }: { comments: readonly DesignTaskComment[]; events: readonly DesignTaskEvent[]; rounds: readonly DesignTaskRound[]; nameOf: NameOf }): Item[] {
  const round = rounds.at(-1)
  const items: Item[] = [
    ...events.map((event) => ({
      key: `event-${event.idx}`,
      at: event.at ?? '',
      who: event.by_user ? nameOf(event.by_user) : '',
      ...eventWords(event, rounds, nameOf),
      sent: HANDED_IN.has(event.event),
    })),
    ...comments.map((comment) => ({ key: `comment-${comment.name}`, at: comment.creation, who: comment.author_name, words: comment.body })),
    ...(round?.pins ?? []).map((pin, index) => ({ key: `pin-${pin.name}`, at: pin.creation, who: pin.author_name || pin.author, words: pin.note, pin: { pin, n: index + 1 } })),
  ]
  // The sort is stable: of two at one moment, the one written later comes first once turned around.
  return items.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).reverse()
}

/** Feedback and history in one line of time. A numbered dot is the pin of the same number on the picture. */
export function Timeline({
  comments,
  events,
  rounds,
  nameOf,
  active,
  setActive,
  onRemovePin,
  removing,
}: {
  comments: readonly DesignTaskComment[]
  events: readonly DesignTaskEvent[]
  /** The pins of the newest one stand here. */
  rounds: readonly DesignTaskRound[]
  nameOf: NameOf
  active: string | null
  setActive: (name: string | null) => void
  /** Set while the person may take back a pin of their own. */
  onRemovePin?: (pin: DesignPin) => void
  removing: boolean
}) {
  const round = rounds.at(-1)
  const items = timelineItems({ comments, events, rounds, nameOf })
  if (!items.length) return <p className="m-0 text-[13px] text-muted">Chưa có góp ý nào.</p>
  return (
    <ol aria-label="Góp ý và lịch sử" className="m-0 list-none p-0">
      {items.map((item, index) => (
        <li
          key={item.key}
          className="relative grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5 pb-4 last:pb-0"
          {...(item.pin && round
            ? {
                id: pinItemId(round, item.pin.pin),
                tabIndex: -1,
                onFocus: () => setActive(item.pin!.pin.name),
                onBlur: () => setActive(null),
                onMouseEnter: () => setActive(item.pin!.pin.name),
                onMouseLeave: () => setActive(null),
              }
            : {})}
        >
          {index < items.length - 1 ? <span aria-hidden className="absolute bottom-0 left-[9.5px] top-5 w-px bg-line" /> : null}
          {item.pin ? <span aria-hidden className={PIN_NUMBER}>{item.pin.n}</span> : <span aria-hidden className={cn('mx-auto mt-1.5 size-2 rounded-full', item.sent ? 'bg-success-dot' : 'bg-line-strong')} />}
          <div className={cn('-mx-1.5 -my-0.5 rounded-[6px] px-1.5 py-0.5 text-[13.5px]', item.pin && active === item.pin.pin.name && 'bg-selected')}>
            {item.pin ? <span className="sr-only">{`Ghim ${item.pin.n}: `}</span> : null}
            {item.title ? <div>{item.title}</div> : null}
            {item.words ? <div className={cn('whitespace-pre-wrap [overflow-wrap:anywhere]', item.title ? 'text-[13px] text-fg-2' : 'font-medium')}>{item.words}</div> : null}
            <Meta at={item.at} who={item.who}>
              {item.pin?.pin.resolved_at ? <Badge tone="success">Đã sửa</Badge> : null}
            </Meta>
            {item.pin?.pin.mine && onRemovePin ? (
              <Button size="sm" variant="ghost" className="-ml-2.5 mobile:h-11" disabled={removing} onClick={() => onRemovePin(item.pin!.pin)}>
                Xoá ghim
              </Button>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  )
}

function Meta({ at, who, children }: { at: string; who: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-[12.5px] text-muted">
      <span>
        {at ? <time title={formatServerDatetime(at)}>{dueText(at)}</time> : null}
        {at && who ? ', ' : ''}
        {who}
      </span>
      {children}
    </div>
  )
}
