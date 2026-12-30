import type { ReactNode } from 'react'
import { cn, FieldRow } from '@vet/ui'

export type Fact = readonly [label: string, value: ReactNode]

/**
 * Label on the left, value on the right, a line under each row: `FieldRow` without its box. A null row is left out.
 * `plain`: no lines, for a list that has a name of its own above it.
 */
export function FactList({ rows, plain = false, className }: { rows: readonly (Fact | null)[]; plain?: boolean; className?: string }) {
  return (
    <div className={cn('text-[13.5px]', className)}>
      {rows
        .filter((row) => row !== null)
        .map(([label, value]) => (
          <FieldRow
            key={label}
            label={label}
            className={cn('rounded-none border-0 px-0', plain ? 'grid-cols-[92px_minmax(0,1fr)] py-[3.5px]' : 'grid-cols-[104px_minmax(0,1fr)] border-b border-divider py-[7px] last:border-b-0')}
          >
            {value}
          </FieldRow>
        ))}
    </div>
  )
}
