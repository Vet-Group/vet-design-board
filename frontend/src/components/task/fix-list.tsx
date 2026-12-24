import type { ReactNode } from 'react'
import { Check, RotateCcw } from 'lucide-react'
import { Button, cn } from '@vet/ui'
import type { DesignPin, DesignTaskRound } from '../../types/design-board'
import { pinItemId, pinPlace } from '../design-round-pins'
import { PIN_NUMBER, pinTone, type PinMark } from './compare-stage'

/** What the person marked as fixed so far. It stays on the page and goes with the next version. */
export interface Ticks {
  fixed: readonly string[]
  setFixed: (names: string[]) => void
}

/** The reason work came back with, in its own words, under who said it. */
export function SentBack({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="m-0 mb-2 text-[14px] font-semibold">{title}</h3>
      <div role="alert" className="flex items-start gap-2.5 rounded-control bg-critical-bg px-3.5 py-2.5 text-[14px]">
        <RotateCcw className="mt-0.5 size-4 shrink-0 text-critical" aria-hidden />
        <p className="m-0 min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</p>
      </div>
    </section>
  )
}

/** What was said of a version, one line a pin under the number it has on the picture. Pressing a line shows its spot up close. */
export function FixList({
  title,
  reason,
  round,
  zoomed,
  onZoom,
  onUnzoom,
  ticks,
  answered = false,
  onRemove,
  removing = false,
}: {
  title: string
  /** What was said of the version as a whole. */
  reason?: string | null
  round: DesignTaskRound
  /** The pin the picture is drawn up close at. */
  zoomed: string | null
  onZoom?: (mark: PinMark) => void
  onUnzoom: () => void
  ticks?: Ticks
  /** A newer version was sent for these: a line not marked as fixed says so. */
  answered?: boolean
  /** Set while the person may take back a pin of their own. */
  onRemove?: (pin: DesignPin) => void
  removing?: boolean
}) {
  const pins = round.pins ?? []
  const placeOf = pinPlace(round)
  const near = pins.some((pin) => pin.name === zoomed)
  return (
    <section aria-label={title}>
      <div className="mb-1.5 flex min-h-[30px] flex-wrap items-center gap-x-2.5 gap-y-1 mobile:min-h-11">
        <h3 className="m-0 text-[14px] font-semibold">{title}</h3>
        {near ? (
          <Button size="sm" className="mobile:h-11" onClick={onUnzoom}>
            Thu nhỏ lại
          </Button>
        ) : onZoom ? (
          <span className="text-[13px] text-muted">Bấm một dòng để phóng to đúng chỗ đó.</span>
        ) : null}
      </div>
      {reason ? <p className="m-0 mb-1.5 whitespace-pre-wrap text-[14px] text-fg-2 [overflow-wrap:anywhere]">{reason}</p> : null}
      <ol className="m-0 grid list-none gap-1 p-0">
        {pins.map((pin, index) => {
          const fixed = ticks ? ticks.fixed.includes(pin.name) : Boolean(pin.resolved_at)
          const place = placeOf(pin)
          const words = (
            <>
              <span className="sr-only">Chỗ {index + 1}: </span>
              {place ? <span className="text-muted">{`${place}: `}</span> : null}
              <span className={cn(fixed && 'text-muted line-through')}>{pin.note}</span>
            </>
          )
          return (
            <li
              key={pin.name}
              id={pinItemId(round, pin)}
              tabIndex={-1}
              className={cn('grid grid-cols-[26px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-control px-2 py-[9px] text-[14px]', pin.name === zoomed && 'bg-selected')}
            >
              <span aria-hidden className={cn(PIN_NUMBER, pinTone(fixed))}>
                {index + 1}
              </span>
              {onZoom && place !== 'Ảnh đã gỡ' ? (
                <button
                  type="button"
                  aria-pressed={pin.name === zoomed}
                  onClick={() => onZoom({ pin, n: index + 1 })}
                  className="min-w-0 cursor-pointer whitespace-pre-wrap border-0 bg-transparent p-0 text-left leading-5 [overflow-wrap:anywhere] mobile:min-h-11"
                >
                  {words}
                </button>
              ) : (
                <span className="min-w-0 whitespace-pre-wrap leading-5 [overflow-wrap:anywhere]">{words}</span>
              )}
              {ticks ? (
                <Button
                  size="sm"
                  className="mobile:h-11"
                  onClick={() => ticks.setFixed(fixed ? ticks.fixed.filter((name) => name !== pin.name) : [...ticks.fixed, pin.name])}
                >
                  {fixed ? null : <Check className="size-4" aria-hidden />}
                  {fixed ? 'Bỏ đánh dấu' : 'Đã sửa'}{' '}
                  <span className="sr-only">chỗ {index + 1}</span>
                </Button>
              ) : pin.mine && onRemove ? (
                <Button size="sm" className="mobile:h-11" disabled={removing} onClick={() => onRemove(pin)}>
                  Xoá{' '}
                  <span className="sr-only">chỗ {index + 1}</span>
                </Button>
              ) : fixed ? (
                <span className="text-[13px] text-muted">đã sửa</span>
              ) : answered ? (
                <span className="text-[13px] font-medium text-warn">chưa sửa</span>
              ) : null}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
