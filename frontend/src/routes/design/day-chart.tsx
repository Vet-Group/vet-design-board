import { cn, formatNumber, todayInVietnam } from '@vet/ui'
import { dayLabel } from '../../lib/due'
import { daysOf, PART_LABEL, PARTS, points2, type Counted, type Part } from './points-month'

/** How tall the days are drawn, in pixels. */
const HEIGHT = 190
/** The gap a block leaves above it. */
const GAP = 2

/**
 * A colour for each kind of work. Two of them look alike to some eyes, so a video is hatched too, and a request, which is no task of
 * the board, is hollow.
 */
const LOOK: Record<Part, string> = {
  order: 'bg-(--vet-store-11)',
  design: 'bg-(--vet-store-9)',
  video: 'bg-(--vet-store-2) [background-image:repeating-linear-gradient(135deg,transparent_0_4px,color-mix(in_srgb,var(--color-surface)_55%,transparent)_4px_6px)]',
  request: 'border-2 border-muted bg-surface',
}

const nameOf = (day: string, counted: readonly Counted[], points: number) => `Ngày ${day.slice(8, 10)}/${day.slice(5, 7)}, ${formatNumber(counted.length)} thiết kế, ${formatNumber(points)} điểm`

/** A month day by day: a block for each thing counted, as tall as its points, over the line of what the day asks for. A day is pressed to see its work. */
export function DayChart({
  month,
  counted,
  totals,
  perDay,
  picked,
  onPick,
}: {
  month: string
  counted: readonly Counted[]
  /** The points of each day as the server adds them up. */
  totals: readonly { day: string; points: number }[]
  /** What a weekday asks for; 0 draws no line. */
  perDay: number
  picked: string | null
  onPick: (day: string | null) => void
}) {
  const today = todayInVietnam()
  const total = new Map(totals.map(({ day, points }) => [day, points]))
  const byDay = new Map<string, Counted[]>()
  for (const one of counted) byDay.set(one.day, [...(byDay.get(one.day) ?? []), one])
  const days = daysOf(month).map(({ day, share }) => ({ day, need: perDay * share, points: total.get(day) ?? 0, counted: byDay.get(day) ?? [] }))
  const top = Math.max(perDay * 1.25, 1, ...days.map((day) => day.points))
  const scale = HEIGHT / top
  const parts = PARTS.filter((part) => counted.some((one) => one.part === part))
  const columns = { gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }

  return (
    <>
      <ul aria-label="Chú thích" className="m-0 mb-3 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-sm text-fg-2">
        {parts.map((part) => (
          <li key={part} className="flex items-center gap-1.5">
            <i aria-hidden className={cn('size-3 rounded-sm', LOOK[part])} />
            {PART_LABEL[part]}
          </li>
        ))}
        {perDay ? (
          <li className="flex items-center gap-1.5">
            <i aria-hidden className="w-4 border-t-2 border-dashed border-muted" />
            {formatNumber(points2(perDay))} điểm cần mỗi ngày {month < '2026-12' ? 'công' : 'thứ 2 đến thứ 6'}
          </li>
        ) : null}
      </ul>
      <div className="grid gap-x-[3px] mobile:gap-x-px" style={columns}>
        {days.map(({ day, need, points, counted: held }) => {
          const line = need ? <span aria-hidden className="pointer-events-none absolute -inset-x-[2px] border-t-2 border-dashed border-muted mobile:-inset-x-px" style={{ bottom: need * scale }} /> : null
          const box = 'relative flex w-full flex-col-reverse justify-start gap-0.5 rounded-md p-0'
          return held.length ? (
            <button
              key={day}
              type="button"
              aria-pressed={picked === day}
              aria-label={nameOf(day, held, points)}
              title={`${dayLabel(day)}: ${formatNumber(points)} điểm`}
              onClick={() => onPick(picked === day ? null : day)}
              className={cn(box, 'border-0 bg-transparent transition-colors hover:bg-app', picked === day && 'bg-selected outline outline-2 outline-ink')}
              style={{ height: HEIGHT }}
            >
              {held.map((one) =>
                one.points > 0 ? <i key={one.key} aria-hidden className={cn('mx-auto block w-full max-w-7 shrink-0 rounded-sm', LOOK[one.part])} style={{ height: Math.max(2, one.points * scale - GAP) }} /> : null,
              )}
              {line}
            </button>
          ) : (
            <span key={day} className={box} style={{ height: HEIGHT }}>
              {line}
            </span>
          )
        })}
      </div>
      <div aria-hidden className="mt-1.5 grid gap-x-[3px] text-center text-sm tabular-nums text-muted mobile:gap-x-px mobile:text-xs" style={columns}>
        {days.map(({ day }, index) => (
          <span key={day} className={cn('whitespace-nowrap rounded-[4px] mobile:justify-self-center', day === today ? 'bg-accent font-semibold text-on-accent mobile:px-0.5' : index % 5 ? 'mobile:invisible' : null)}>
            {index + 1}
          </span>
        ))}
      </div>
      {/* Hidden by a box of its own: a table does not get narrower than its words, so hiding the table itself widens the page. */}
      <div className="sr-only">
        <table>
          <caption>Điểm từng ngày</caption>
          <thead>
            <tr>
              <th scope="col">Ngày</th>
              {parts.map((part) => (
                <th key={part} scope="col">
                  {PART_LABEL[part]}
                </th>
              ))}
              <th scope="col">Điểm đạt</th>
              <th scope="col">Điểm cần</th>
            </tr>
          </thead>
          <tbody>
            {days
              .filter((day) => day.counted.length || day.points)
              .map((day) => (
                <tr key={day.day}>
                  <th scope="row">{dayLabel(day.day)}</th>
                  {parts.map((part) => (
                    <td key={part}>{formatNumber(points2(day.counted.filter((one) => one.part === part).reduce((sum, one) => sum + one.points, 0)))}</td>
                  ))}
                  <td>{formatNumber(day.points)}</td>
                  <td>{formatNumber(points2(day.need))}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
