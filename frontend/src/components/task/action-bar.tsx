import { Fragment, type ReactNode } from 'react'
import { Ellipsis, Lock } from 'lucide-react'
import { Button, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@vet/ui'
import type { DesignActionState, DesignTaskStatus } from '../../types/design-board'
import { BUTTONS, foldActions, mainActions, MORE, pageActions, sameReasonNext, type ButtonKey } from './actions'

/**
 * The buttons of the sheet. `pinned` is the bar of the main moves a phone keeps at the foot of the sheet (the last thing
 * in the body, so that it sticks to the bottom of the scrolling dialog); every button is at least 44px high there.
 */
export function ActionBar({
  barRef,
  entries,
  states,
  busy,
  onPress,
  pinned = false,
  fold,
  onCopyLink,
  foot,
  tail,
}: {
  barRef: React.RefObject<HTMLDivElement | null>
  entries: typeof BUTTONS
  states: Record<ButtonKey, DesignActionState | null>
  busy: boolean
  onPress: (key: ButtonKey) => void
  pinned?: boolean
  /** Past the main moves, the others wait in a "Thêm" menu: by `foldActions` on a phone, by `mainActions` on a computer. */
  fold?: 'phone' | 'desktop'
  /** The link of the task, as the last item of the "Thêm" menu when the bar has one. */
  onCopyLink?: () => void
  /** At the foot of the page of a task in this status: larger, at the end of the line, the menu first and the main move last (`pageActions`). */
  foot?: DesignTaskStatus
  /** The button of the hand-in open on the page: it stands at the end of the bar, for the one of the move. */
  tail?: ReactNode
}) {
  if (!entries.length && !tail) return null
  const { shown: kept, more } = foot ? pageActions(entries, states, foot) : fold === 'phone' ? foldActions(entries, states) : fold === 'desktop' ? mainActions(entries, states) : { shown: entries, more: [] }
  if (!kept.length && !more.length && !tail) return null
  const main = (entry: (typeof BUTTONS)[number]) => entry.variant === 'primary'
  const drawn = tail ? kept.filter((entry) => entry.key !== 'submit') : kept
  const shown = foot ? [...drawn.filter((entry) => !main(entry)), ...drawn.filter(main)] : drawn
  const size = foot ? 'lg' : 'sm'
  const menu = more.length ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size={size} variant="secondary" className={cn('mobile:min-h-11', foot && 'mobile:px-3')} data-action={MORE} disabled={busy}>
          <Ellipsis aria-hidden className="size-4" />
          Thêm
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-[min(340px,calc(100vw-24px))]">
        {more.map((entry, index) => {
          const state = states[entry.key] as DesignActionState
          return (
            <Fragment key={entry.key}>
              {index > 0 && entry.variant === 'danger' && more[index - 1]?.variant !== 'danger' ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem
                // A refused move is muted and has a lock, never faded: its reason has to stay readable.
                className={cn('mobile:min-h-11', !state.allowed ? 'text-muted' : entry.variant === 'danger' && 'text-danger-strong')}
                // Not `disabled`: the keyboard and a screen reader reach the item and read the reason.
                aria-disabled={!state.allowed}
                onSelect={(event) => (state.allowed ? onPress(entry.key) : event.preventDefault())}
              >
                {/* A move refused with its reason keeps the reason beside it, as a disabled button does; refused moves in
                    a row for the same reason show it once, under the last. */}
                {state.allowed ? (
                  entry.label
                ) : (
                  <span className="flex min-w-0 flex-col">
                    <span className="inline-flex items-center gap-1.5">
                      <Lock aria-hidden className="size-3 shrink-0" />
                      {entry.label}
                    </span>
                    {/* Each item is read alone by a screen reader, so one the shared line sits under still speaks it. */}
                    <span className={sameReasonNext(more, states, index) ? 'sr-only' : 'text-[12px] font-normal text-muted'}>{state.reason}</span>
                  </span>
                )}
              </DropdownMenuItem>
            </Fragment>
          )
        })}
        {onCopyLink ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="mobile:min-h-11" onSelect={onCopyLink}>
              Chép link task
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null
  return (
    <div
      ref={barRef}
      role="group"
      aria-label={pinned ? 'Thao tác chính' : 'Thao tác'}
      className={cn(
        'flex flex-wrap items-start gap-2',
        foot && 'items-center justify-end mobile:w-full mobile:justify-start',
        pinned && 'sticky bottom-0 z-10 -mx-[18px] -mb-4 border-t border-divider bg-surface px-[18px] pt-3 pb-[calc(12px+env(safe-area-inset-bottom))]',
      )}
    >
      {foot ? menu : null}
      {shown.map((entry, index) => {
        const state = states[entry.key] as DesignActionState
        return (
          <span key={entry.key} className={cn('inline-flex max-w-full flex-wrap items-center gap-1.5', pinned && 'flex-1', foot && 'justify-end mobile:flex-auto')}>
            <Button
              size={size}
              className={cn(
                'mobile:min-h-11',
                foot && 'mobile:flex-auto mobile:px-3',
                pinned && 'w-full',
                // A refused move reads as one in both themes: no fill, a dashed edge, muted words and a lock, not only
                // the kit's half opacity, which on the dark surface looks like an enabled button.
                !state.allowed && 'disabled:border-dashed disabled:border-line-strong disabled:bg-transparent disabled:text-muted disabled:opacity-100',
              )}
              data-action={entry.key}
              variant={state.allowed ? (entry.variant ?? 'secondary') : 'secondary'}
              disabled={!state.allowed || busy}
              onClick={() => onPress(entry.key)}
            >
              {state.allowed ? null : <Lock aria-hidden className="size-3" />}
              {entry.label}
            </Button>
            {state.allowed || sameReasonNext(shown, states, index) ? null : <span className="text-[12.5px] text-muted">{state.reason}</span>}
          </span>
        )
      })}
      {tail}
      {foot ? null : menu}
    </div>
  )
}
