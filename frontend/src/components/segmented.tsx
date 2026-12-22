import type { LucideIcon } from 'lucide-react'
import { cn } from '@vet/ui'

/** One choice out of a few, side by side: the look of `PrioritySegments`, as buttons. */
export function Segmented<K extends string>({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string
  value: K
  onChange: (key: K) => void
  options: readonly { key: K; label: string; icon?: LucideIcon }[]
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex h-9 max-w-full gap-0.5 rounded-control border border-line bg-app p-0.5 mobile:h-11', className)}>
      {options.map(({ key, label: text, icon: Icon }) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          onClick={() => onChange(key)}
          className={cn(
            'inline-flex flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] border px-2.5 text-[13px] font-medium',
            key === value ? 'border-line bg-surface text-fg shadow-raised' : 'border-transparent bg-transparent text-muted hover:text-fg',
          )}
        >
          {Icon ? <Icon className="size-4" aria-hidden /> : null}
          {text}
        </button>
      ))}
    </div>
  )
}
