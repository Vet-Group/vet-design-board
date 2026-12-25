import type { ReactNode } from 'react'
import { cn } from '@vet/ui'

/** The heading `DataTable` marks as sorted: ink words on a deeper ground, with a line under them. */
const HEAD =
  '[&_th[aria-sort]]:bg-[color-mix(in_srgb,var(--vet-ink)_9%,var(--vet-bg-selected))] [&_th[aria-sort]]:text-fg [&_th[aria-sort]]:shadow-[inset_0_-2px_0_var(--vet-ink)] [&_th[aria-sort]_button]:font-semibold'

/** The cells under it, by the place of the column: Tailwind reads each class whole, so they are written out. */
const CELLS = [
  '[&_td:nth-child(1)]:bg-[color-mix(in_srgb,var(--vet-ink)_3%,transparent)]',
  '[&_td:nth-child(2)]:bg-[color-mix(in_srgb,var(--vet-ink)_3%,transparent)]',
  '[&_td:nth-child(3)]:bg-[color-mix(in_srgb,var(--vet-ink)_3%,transparent)]',
  '[&_td:nth-child(4)]:bg-[color-mix(in_srgb,var(--vet-ink)_3%,transparent)]',
  '[&_td:nth-child(5)]:bg-[color-mix(in_srgb,var(--vet-ink)_3%,transparent)]',
  '[&_td:nth-child(6)]:bg-[color-mix(in_srgb,var(--vet-ink)_3%,transparent)]',
  '[&_td:nth-child(7)]:bg-[color-mix(in_srgb,var(--vet-ink)_3%,transparent)]',
  '[&_td:nth-child(8)]:bg-[color-mix(in_srgb,var(--vet-ink)_3%,transparent)]',
]

/** The frame of a `DataTable` that tints the column it is sorted by. `columns`: the ids of its columns, in their order. */
export function SortedTable({ columns, sort, className, children }: { columns: readonly string[]; sort: string; className?: string; children: ReactNode }) {
  const at = columns.indexOf(sort.split(' ')[0] ?? '')
  return <div className={cn(HEAD, CELLS[at], className)}>{children}</div>
}
