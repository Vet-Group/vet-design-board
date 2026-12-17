import { useId, useState, type KeyboardEvent } from 'react'
import { cn, formatNumber, formatServerDatetime, tabBarClass, tabClass } from '@vet/ui'
import { DESIGN_EVENT_LABEL, historyNote } from '../lib/design-board-api'
import type { DesignTaskComment, DesignTaskEvent } from '../types/design-board'
import { TaskComments } from './design-task-comments'
import type { NameOf } from './design-task-decide-dialogs'

type Tab = 'comments' | 'history'

/**
 * The talk about a task and what happened to it, in one panel beside the work: "Bình luận" first, with its box to write
 * one always under the list, and "Lịch sử", newest first. Each tab says how many rows it holds. A task with no event
 * has no "Lịch sử" tab.
 */
export function TaskActivity({
  task,
  comments,
  events,
  closed,
  nameOf,
  onAdded,
  className,
}: {
  task: string
  comments: DesignTaskComment[]
  events: DesignTaskEvent[]
  closed: boolean
  nameOf: NameOf
  onAdded: (message: string) => void
  className?: string
}) {
  const id = useId()
  const [picked, setPicked] = useState<Tab>('comments')
  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: 'comments', label: 'Bình luận', count: comments.length },
    ...(events.length ? [{ key: 'history' as const, label: 'Lịch sử', count: events.length }] : []),
  ]
  const tab = tabs.some((entry) => entry.key === picked) ? picked : 'comments'
  // The ARIA tabs pattern: one stop in the Tab order, and the arrow keys, Home and End walk the tabs.
  const walk = (event: KeyboardEvent<HTMLButtonElement>, at: number) => {
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    const next = tabs[(to + tabs.length) % tabs.length]!.key
    setPicked(next)
    document.getElementById(`${id}-${next}`)?.focus()
  }
  return (
    <div className={cn('flex min-h-0 flex-col gap-3 rounded-card border border-line bg-app p-3', className)}>
      <div role="tablist" aria-label="Bình luận và lịch sử" className={cn(tabBarClass, 'shrink-0')}>
        {tabs.map((entry, at) => (
          <button
            key={entry.key}
            type="button"
            role="tab"
            id={`${id}-${entry.key}`}
            aria-selected={tab === entry.key}
            aria-controls={`${id}-panel-${entry.key}`}
            tabIndex={tab === entry.key ? 0 : -1}
            onClick={() => setPicked(entry.key)}
            onKeyDown={(event) => walk(event, at)}
            className={cn(tabClass(tab === entry.key), 'transition-colors duration-150 ease-out')}
          >
            {entry.label}{' '}
            <span className="font-mono text-[11.5px] tabular-nums">{formatNumber(entry.count)}</span>
          </button>
        ))}
      </div>
      {/* Both panels stay mounted: a comment typed, or a send that failed, survives a look at the history. */}
      {tabs.map((entry) => (
        <div
          key={entry.key}
          role="tabpanel"
          id={`${id}-panel-${entry.key}`}
          aria-labelledby={`${id}-${entry.key}`}
          hidden={tab !== entry.key}
          className="animate-fade-in min-h-0 flex-1 flex-col gap-3 [&:not([hidden])]:flex"
        >
          {entry.key === 'comments' ? <TaskComments task={task} comments={comments} closed={closed} onAdded={onAdded} /> : <History events={events} nameOf={nameOf} />}
        </div>
      ))}
    </div>
  )
}

/** The events of the task, newest first: what was done, who and when, then the change it made. */
function History({ events, nameOf }: { events: DesignTaskEvent[]; nameOf: NameOf }) {
  return (
    <ol aria-label="Lịch sử" tabIndex={0} className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0 pl-0.5 text-[13px]">
      {[...events].reverse().map((event) => {
        const note = historyNote(event.event, event.note, nameOf)
        return (
          <li key={event.idx} className="relative flex flex-col gap-px border-l border-line pb-3 pl-3.5 last:pb-0">
            <span aria-hidden className="absolute -left-[3px] top-[7px] size-[5px] rounded-full bg-line-strong" />
            <span className="font-medium">{DESIGN_EVENT_LABEL[event.event] ?? event.event}</span>
            <span className="text-[12.5px] text-muted">
              {nameOf(event.by_user)}
              {event.at ? ` · ${formatServerDatetime(event.at)}` : ''}
            </span>
            {note ? <span className="whitespace-pre-wrap text-[12.5px] [overflow-wrap:anywhere]">{note}</span> : null}
          </li>
        )
      })}
    </ol>
  )
}
