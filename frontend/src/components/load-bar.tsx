import { cn, formatNumber } from '@vet/ui'

/** How many tasks a person works on: the number, and a bar against the person who works on the most (`most`). It is a count, not a limit. */
export function LoadBar({ value, most, label, className }: { value: number; most: number; label: string; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5 whitespace-nowrap', className)}>
      <span role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={Math.max(most, value, 1)} className="block h-1.5 w-24 shrink-0 overflow-hidden rounded-pill bg-line">
        <span className="block h-full rounded-pill bg-ink" style={{ width: `${most > 0 ? Math.min(100, (value / most) * 100) : 0}%` }} />
      </span>
      <span className={cn('tabular-nums', value ? 'font-semibold' : 'text-muted')}>{formatNumber(value)}</span>
    </span>
  )
}
