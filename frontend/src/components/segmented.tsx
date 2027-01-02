import type { LucideIcon } from 'lucide-react'
import { cn, trayClass, trayItemClass } from '@vet/ui'

/** One choice out of a few, side by side: the tray of the library, with an icon and a reason for a choice that is off. */
export function Segmented<K extends string>({
  label,
  value,
  onChange,
  options,
  textClassName,
  className,
}: {
  label: string
  value: K
  onChange: (key: K) => void
  /** `off`: why the option cannot be chosen now; it stays in sight, and in reach of the keyboard, with that reason. */
  options: readonly { key: K; label: string; icon?: LucideIcon; off?: string }[]
  /** On the words of an option that has an icon too: where the room is short they may leave the sight. */
  textClassName?: string
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn(trayClass, className)}>
      {options.map(({ key, label: text, icon: Icon, off }) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          aria-disabled={off ? true : undefined}
          title={off ?? (Icon && textClassName ? text : undefined)}
          onClick={() => (off ? undefined : onChange(key))}
          className={trayItemClass(false, cn('flex-auto', off && 'cursor-not-allowed opacity-60'))}
        >
          {Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
          <span className={Icon ? textClassName : undefined}>{text}</span>
          {off ? <span className="sr-only">: {off}</span> : null}
        </button>
      ))}
    </div>
  )
}
