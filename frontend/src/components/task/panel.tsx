import type { ReactNode } from 'react'
import { cn } from '@vet/ui'

/** One of the parts of the task page: a card with its name and, beside it, what works on the whole of it. */
export function Panel({ title, aside, className, children }: { title: string; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={cn('min-w-0 rounded-card border border-line bg-surface', className)}>
      <div className="flex min-h-[53px] items-center justify-between gap-3 border-b border-divider px-4 py-2 mobile:flex-wrap">
        <h2 className="m-0 text-[15px] font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}
