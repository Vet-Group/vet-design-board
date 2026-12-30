import { cn } from '@vet/ui'

/** A filter or a view option that is on or off: a pill, dark while it is on. */
export function Toggle({ pressed, onChange, keys, children }: { pressed: boolean; onChange: (next: boolean) => void; keys?: string; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-keyshortcuts={keys}
      onClick={() => onChange(!pressed)}
      className={cn(
        'inline-flex min-h-9 shrink-0 items-center rounded-pill border px-3 text-[13px] transition-colors mobile:min-h-11',
        pressed ? 'border-ink bg-ink font-medium text-on-ink' : 'border-line bg-surface text-fg hover:bg-selected',
      )}
    >
      {children}
    </button>
  )
}
