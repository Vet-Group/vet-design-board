import type { LucideIcon } from 'lucide-react'
import { cn } from '@vet/ui'

/** One choice out of a few, side by side: the look of `PrioritySegments`, as buttons. `strong`: the one in force is filled. */
export function Segmented<K extends string>({
  label,
  value,
  onChange,
  options,
  strong = false,
  textClassName,
  className,
}: {
  label: string
  value: K
  onChange: (key: K) => void
  /** `off`: why the option cannot be chosen now; it stays in sight, and in reach of the keyboard, with that reason. */
  options: readonly { key: K; label: string; icon?: LucideIcon; off?: string }[]
  strong?: boolean
  /** On the words of an option that has an icon too: where the room is short they may leave the sight. */
  textClassName?: string
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex h-9 max-w-full gap-0.5 rounded-control border border-line bg-app p-0.5 mobile:h-11', strong && 'bg-surface', className)}>
      {options.map(({ key, label: text, icon: Icon, off }) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          aria-disabled={off ? true : undefined}
          title={off ?? (Icon && textClassName ? text : undefined)}
          onClick={() => (off ? undefined : onChange(key))}
          className={cn(
            'inline-flex flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] border px-2.5 text-[13px] font-medium',
            key === value
              ? strong
                ? 'border-transparent bg-ink text-on-ink'
                : 'border-line bg-surface text-fg shadow-raised'
              : cn('border-transparent bg-transparent text-muted', off ? 'cursor-not-allowed opacity-60' : 'hover:text-fg', strong && !off && 'text-fg-2'),
          )}
        >
          {Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
          <span className={Icon ? textClassName : undefined}>{text}</span>
          {off ? <span className="sr-only">: {off}</span> : null}
        </button>
      ))}
    </div>
  )
}
