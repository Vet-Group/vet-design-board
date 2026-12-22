import type { ReactNode } from 'react'
import { cn, formatNumber, tabBarClass, tabClass } from '@vet/ui'

/** A copy of the words in the weight of the tab in view, of no height: the tab is as wide before it is chosen as after. */
const STEADY = 'after:invisible after:block after:h-0 after:overflow-hidden after:font-semibold after:content-[attr(data-label)]'

/** Tabs that narrow the list under them, each with how many it holds; choosing one moves none of the others. */
export function SteadyTabs<K extends string>({
  label,
  tabs,
  value,
  onChange,
  children,
}: {
  label: string
  /** `count`: null while it is being read, which keeps its place; left out for a tab that counts nothing. */
  tabs: readonly { key: K; label: string; count?: number | null }[]
  value: K
  onChange: (key: K) => void
  /** At the end of the bar. */
  children?: ReactNode
}) {
  return (
    <div className={cn(tabBarClass, 'items-center [scrollbar-width:none]')}>
      <div role="group" aria-label={label} className="flex gap-1">
        {tabs.map(({ key, label: text, count }) => (
          <button key={key} type="button" aria-pressed={key === value} onClick={() => onChange(key)} className={cn(tabClass(key === value), 'bg-transparent')}>
            <span data-label={text} className={STEADY}>
              {text}
            </span>
            {count === undefined ? null : <span className="min-w-[1ch] font-normal text-muted">{count === null ? '' : formatNumber(count)}</span>}
          </button>
        ))}
      </div>
      {children ? <div className="ml-auto shrink-0">{children}</div> : null}
    </div>
  )
}
