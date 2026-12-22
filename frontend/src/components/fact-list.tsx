import type { ReactNode } from 'react'
import { cn, FieldRow } from '@vet/ui'

export type Fact = readonly [label: string, value: ReactNode]

/** Label on the left, value on the right, a line under each row: `FieldRow` without its box. A null row is left out. */
export function FactList({ rows, className }: { rows: readonly (Fact | null)[]; className?: string }) {
  return (
    <div className={cn('text-[13.5px]', className)}>
      {rows
        .filter((row) => row !== null)
        .map(([label, value]) => (
          <FieldRow key={label} label={label} className="grid-cols-[104px_minmax(0,1fr)] rounded-none border-0 border-b border-divider px-0 py-[7px] last:border-b-0">
            {value}
          </FieldRow>
        ))}
    </div>
  )
}
