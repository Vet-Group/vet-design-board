import type { ReactNode, RefObject } from 'react'
import { Check, Ellipsis, Lock, Play, Undo2, UserPlus, type LucideIcon } from 'lucide-react'
import { Button, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@vet/ui'
import type { DesignActionState, DesignTaskStatus } from '../../types/design-board'
import { BUTTONS, MORE, pageActions, type ButtonKey } from './actions'

const ICONS: Partial<Record<ButtonKey, LucideIcon>> = { approve: Check, recall: Undo2, resume: Play, assign: UserPlus }

/** Every button at the foot of the page: large, and on a phone they share the width. */
export const FOOT_BUTTON = 'mobile:min-h-11 mobile:flex-auto mobile:px-3'

/**
 * The moves at the foot of the task page (`pageActions`): the menu of the rest first, the main move last. A move refused
 * with its reason keeps the reason beside its disabled button.
 */
export function ActionBar({
  barRef,
  entries,
  states,
  status,
  words,
  unheld,
  main,
  busy,
  onPress,
  onCopyLink,
  tail,
}: {
  barRef: RefObject<HTMLDivElement | null>
  entries: typeof BUTTONS
  states: Record<ButtonKey, DesignActionState | null>
  status: DesignTaskStatus
  /** The words of a move on this task, for the plain ones (`wordsOf`). */
  words: Partial<Record<ButtonKey, string>>
  /** Nobody holds the task: giving it to somebody is what it waits for. */
  unheld: boolean
  /** The move to lead with, where it is not the one the state waits for. */
  main?: ButtonKey
  busy: boolean
  onPress: (key: ButtonKey) => void
  /** The link of the task, in the menu of whoever may open it. */
  onCopyLink?: () => void
  /** The button of the hand-in open on the page: it stands at the end of the bar, for the one of the move. */
  tail?: ReactNode
}) {
  const { shown, more } = pageActions(entries, states, status)
  const drawn = tail ? shown.filter((entry) => entry.key !== 'submit') : shown
  if (!drawn.length && !more.length && !onCopyLink && !tail) return null
  const label = (entry: (typeof BUTTONS)[number]) => words[entry.key] ?? entry.label
  const calm = more.filter((entry) => entry.variant !== 'danger')
  const ending = more.filter((entry) => entry.variant === 'danger')
  const item = (entry: (typeof BUTTONS)[number]) => (
    <DropdownMenuItem key={entry.key} className={cn('min-h-9', entry.variant === 'danger' && 'text-danger-strong')} onSelect={() => onPress(entry.key)}>
      {label(entry)}
    </DropdownMenuItem>
  )
  return (
    <div ref={barRef} role="group" aria-label="Thao tác" className="flex flex-wrap items-center justify-end gap-2 mobile:w-full">
      {more.length || onCopyLink ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="lg" className={FOOT_BUTTON} data-action={MORE} disabled={busy}>
              <Ellipsis aria-hidden className="size-4" />
              Việc khác
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" className="min-w-[230px] max-w-[calc(100vw-24px)]">
            {calm.map(item)}
            {onCopyLink ? (
              <DropdownMenuItem className="min-h-9" onSelect={onCopyLink}>
                Chép link task
              </DropdownMenuItem>
            ) : null}
            {ending.length && (calm.length || onCopyLink) ? <DropdownMenuSeparator /> : null}
            {ending.map(item)}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {drawn.map((entry) => {
        const state = states[entry.key] as DesignActionState
        const Icon = state.allowed ? ICONS[entry.key] : Lock
        const leads = main ? entry.key === main : entry.variant === 'primary' || (entry.key === 'assign' && unheld && drawn.length === 1)
        return (
          <span key={entry.key} className="inline-flex max-w-full flex-wrap items-center justify-end gap-1.5 mobile:flex-auto">
            <Button
              size="lg"
              className={cn(
                FOOT_BUTTON,
                // A refused move reads as one in both themes: no fill, a dashed edge, muted words and a lock, not only
                // the kit's half opacity, which on the dark surface looks like an enabled button.
                !state.allowed && 'disabled:border-dashed disabled:border-line-strong disabled:bg-transparent disabled:text-muted disabled:opacity-100',
              )}
              data-action={entry.key}
              variant={state.allowed && leads ? 'primary' : 'secondary'}
              disabled={!state.allowed || busy}
              onClick={() => onPress(entry.key)}
            >
              {Icon ? <Icon aria-hidden className={state.allowed ? 'size-4' : 'size-3'} /> : null}
              {label(entry)}
            </Button>
            {state.allowed ? null : <span className="text-[12.5px] text-muted">{state.reason}</span>}
          </span>
        )
      })}
      {tail}
    </div>
  )
}
