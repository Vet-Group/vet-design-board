import type { ReactNode } from 'react'
import { cn } from '@vet/ui'

/** One of the parts of the card beside the work: its name, then what it holds, with a line above all but the first. */
export function Panel({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={cn('min-w-0 border-t border-divider px-4 py-3.5 first:border-t-0', className)}>
      <h2 className="m-0 mb-2 text-[15px] font-semibold">{title}</h2>
      {children}
    </section>
  )
}
