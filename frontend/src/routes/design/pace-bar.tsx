import type { ReactNode } from 'react'
import { cn, formatNumber } from '@vet/ui'

const share = (value: number, most: number) => `${Math.min(100, (value / most) * 100)}%`

interface Bar {
  /** Whose points, for a reader of the screen. */
  label: string
  points: number
  need: number
  /** What the pace asks for by now; null when there is none to keep. */
  due: number | null
  /** The end of the track. */
  most: number
}

const wordsOf = ({ points, need, due }: Bar) => `${formatNumber(points)} trên ${formatNumber(need)} điểm${due === null ? '' : `, nhịp cần tới hết hôm qua ${formatNumber(due)}`}`

function Track({ bar, className, children }: { bar: Bar; className: string; children: ReactNode }) {
  return (
    <span role="meter" aria-label={bar.label} aria-valuemin={0} aria-valuemax={Math.max(bar.need, bar.points)} aria-valuenow={bar.points} aria-valuetext={wordsOf(bar)} className={cn('relative block bg-divider', className)}>
      <span className="block h-full rounded-[inherit] bg-success-dot" style={{ width: share(bar.points, bar.most) }} />
      {children}
    </span>
  )
}

/** The points of a row against what its month asks for: a dark mark for the whole month, a red one for the pace. */
export function MiniPace(bar: Bar) {
  return (
    <Track bar={bar} className="h-2 w-full rounded-[2px]">
      {bar.due === null ? null : <i aria-hidden className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-danger-strong" style={{ left: share(bar.due, bar.most) }} />}
      <i aria-hidden className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-fg" style={{ left: share(bar.need, bar.most) }} />
    </Track>
  )
}

/** A mark with its words, kept inside the track where it stands near an end. */
function Mark({ at, most, above = false, className, children }: { at: number; most: number; above?: boolean; className: string; children: ReactNode }) {
  const part = at / most
  return (
    <span aria-hidden className={cn('absolute -inset-y-1.5 w-0.5 -translate-x-1/2', className)} style={{ left: share(at, most) }}>
      <span
        className={cn(
          'absolute whitespace-nowrap text-[13px] leading-4 text-fg',
          above ? 'bottom-full mb-1' : 'top-full mt-1',
          part < 0.15 ? 'left-0' : part > 0.8 ? 'right-0' : 'left-1/2 -translate-x-1/2',
        )}
      >
        {children}
      </span>
    </span>
  )
}

/** The same, large, each mark named: the pace above the track, the whole month under it. */
export function PaceBar(bar: Bar) {
  return (
    <div className="pb-6 pt-7">
      <Track bar={bar} className="h-5 rounded-[4px]">
        {bar.due === null ? null : (
          <Mark at={bar.due} most={bar.most} above className="bg-danger-strong">
            nhịp cần, {formatNumber(bar.due)}
          </Mark>
        )}
        <Mark at={bar.need} most={bar.most} className="bg-fg">
          đủ tháng, {formatNumber(bar.need)}
        </Mark>
      </Track>
    </div>
  )
}
