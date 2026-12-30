import { useId, useState, type ReactNode } from 'react'
import { addDays, Button, cn, formatClock, formatNumber, todayInVietnam } from '@vet/ui'
import { dayLabel, dueGroup, type DueGroup } from '../lib/due'

/** The cells a group shows at first. */
const SHOWN = 12
const GROUPS: readonly DueGroup[] = ['late', 'today', 'tomorrow', 'later', 'none']
const TILES = 'grid-cols-[repeat(auto-fill,minmax(164px,1fr))] gap-x-3.5 gap-y-4 mobile:grid-cols-2'

const tasks = (count: number) => `${formatNumber(count)} việc`

/** What a group is called, and the day under it; the days after tomorrow start with the first one, whatever has work. */
export function wordsOf(group: DueGroup, now: Date): { title: string; day?: string } {
  const today = todayInVietnam(now)
  switch (group) {
    case 'late':
      return { title: 'Trễ' }
    case 'today':
      return { title: 'Hôm nay', day: dayLabel(today) }
    case 'tomorrow':
      return { title: 'Mai', day: dayLabel(addDays(today, 1)) }
    case 'later':
      return { title: `Từ ${dayLabel(addDays(today, 2))}` }
    case 'none':
      return { title: 'Chưa có hạn' }
  }
}

interface Cells<T> {
  rows: readonly T[]
  /** The rows a filter keeps; the others stay in their place, faint. Absent: no filter. */
  kept?: (row: T) => boolean
  /** One cell. `faint`: a filter leaves it out, so nothing in it may take the focus. */
  cell: (row: T, faint: boolean) => ReactNode
  /** The columns of the cells, in place of those for small pictures. */
  columns?: string
}

/** The first cells of a group, and past them the first that a filter keeps, so a search never finds a task and hides it. */
function firstOf<T>(rows: readonly T[], kept?: (row: T) => boolean): readonly T[] {
  if (!kept) return rows.slice(0, SHOWN)
  const found = new Set(rows.filter(kept).slice(0, SHOWN))
  return rows.filter((row, index) => index < SHOWN || found.has(row))
}

/** One row of the axis: its heading beside the line, its cells after it. On a phone the heading stays on top while they scroll. */
export function AxisSection<T extends { name: string }>({ title, day, look = 'plain', lead, count, empty, rows, kept, cell, columns = TILES }: Cells<T> & {
  title: string
  day?: string
  look?: 'plain' | 'late' | 'dashed'
  /** A larger card before the cells, already in `count`. */
  lead?: ReactNode
  count: number
  empty?: string
}) {
  const id = useId()
  const [all, setAll] = useState(false)
  const shown = all ? rows : firstOf(rows, kept)
  const rest = rows.length - shown.length
  const late = look === 'late'
  return (
    <section aria-labelledby={id} className="grid grid-cols-[136px_minmax(0,1fr)] mobile:block">
      <div
        className={cn(
          'relative border-r-2 border-line-strong pb-5 pr-3.5 pt-3.5 text-right after:absolute after:-right-[7px] after:top-5 after:size-3 after:rounded-full after:border-2 after:border-line-strong after:bg-app',
          'mobile:sticky mobile:top-(--vet-header-h-mobile) mobile:z-[2] mobile:mt-3.5 mobile:flex mobile:items-baseline mobile:gap-2 mobile:border-0 mobile:bg-app mobile:py-1.5 mobile:pl-3.5 mobile:text-left',
          'mobile:after:inset-y-1.5 mobile:after:left-0 mobile:after:right-auto mobile:after:top-1.5 mobile:after:h-auto mobile:after:w-[3px] mobile:after:rounded-none mobile:after:border-0 mobile:after:bg-line-strong',
          late && 'border-danger-strong after:border-danger-strong after:bg-danger-strong mobile:after:bg-danger-strong',
          look === 'dashed' && 'border-dashed',
        )}
      >
        <h2 id={id} className={cn('m-0 text-[16px] font-semibold leading-snug', late && 'text-danger-strong')}>
          {title}
        </h2>
        <p className="m-0 text-[13px] text-muted">{day ? `${day}, ${tasks(count)}` : tasks(count)}</p>
      </div>
      <div className="grid min-w-0 content-start gap-[18px] pb-5 pl-5.5 pt-3 mobile:gap-3.5 mobile:pb-1 mobile:pl-0 mobile:pt-1.5">
        {lead}
        {shown.length ? (
          <ul role="list" className={cn('m-0 grid list-none p-0', columns)}>
            {shown.map((row) => {
              const faint = kept !== undefined && !kept(row)
              return (
                <li key={row.name} aria-hidden={faint || undefined} className={cn('min-w-0 transition-opacity duration-150 motion-reduce:transition-none', faint && 'opacity-[.22] hover:opacity-100')}>
                  {cell(row, faint)}
                </li>
              )
            })}
          </ul>
        ) : null}
        {!count && empty ? <p className="m-0 py-1 text-[14px] text-muted">{empty}</p> : null}
        {rest > 0 ? (
          <Button size="touch" className="justify-self-start mobile:justify-self-stretch" onClick={() => setAll(true)}>
            Xem thêm {tasks(rest)}
          </Button>
        ) : null}
      </div>
    </section>
  )
}

/**
 * Tasks on a line of time: late, now, today, tomorrow, later, and last those with no deadline. `rows` come with the earliest
 * deadline first; `now` moves the line, and with it a task that has just gone late. A group with nothing in it is left out, but
 * for today.
 */
export function TimeAxis<T extends { name: string; deadline: string | null }>({ now, lead, empty, children, rows, ...cells }: Cells<T> & {
  now: Date
  /** The one task drawn as a larger card, at the head of its group. */
  lead?: { name: string; card: ReactNode } | null
  /** What today says with no task in it. */
  empty: string
  /** More rows of the axis, under its last group. */
  children?: ReactNode
}) {
  const by = new Map<DueGroup, T[]>(GROUPS.map((group) => [group, []]))
  for (const row of rows) by.get(dueGroup(row.deadline, now))?.push(row)
  const sectionOf = (group: DueGroup) => {
    const held = by.get(group) ?? []
    if (!held.length && group !== 'today') return null
    const leads = lead && held.some((row) => row.name === lead.name) ? lead : null
    return (
      <AxisSection<T>
        key={group}
        {...wordsOf(group, now)}
        {...cells}
        look={group === 'late' ? 'late' : 'plain'}
        lead={leads?.card}
        count={held.length}
        empty={empty}
        rows={leads ? held.filter((row) => row.name !== leads.name) : held}
      />
    )
  }
  return (
    <div className="grid grid-cols-1">
      {sectionOf('late')}
      <p className="relative z-[1] m-0 ml-15 flex h-5.5 items-center text-[12px] font-semibold after:h-0.5 after:flex-1 after:bg-accent mobile:ml-0 mobile:mt-3.5">
        <span className="whitespace-nowrap rounded-full bg-accent px-2.5 py-px text-on-accent">Bây giờ {formatClock(now)}</span>
      </p>
      {GROUPS.slice(1).map(sectionOf)}
      {children}
    </div>
  )
}
