import { useId } from 'react'
import { cn } from '@vet/ui'
import { DESIGN_PRIORITIES, DESIGN_PRIORITY_LABEL } from '../lib/design-board-api'
import type { DesignPriority } from '../types/design-board'

/** The tones the cards of the board give to a high and an urgent task (`PriorityChip`), on the chosen segment. */
const CHOSEN: Record<DesignPriority, string> = {
  0: 'has-[:checked]:border-fg has-[:checked]:bg-surface has-[:checked]:text-fg',
  1: 'has-[:checked]:border-attention-dot has-[:checked]:bg-attention-bg has-[:checked]:text-attention',
  2: 'has-[:checked]:border-critical-line has-[:checked]:bg-critical-bg has-[:checked]:text-critical',
}

/**
 * "Mức ưu tiên" as three segments side by side, one tap each: native radio buttons, so the arrow keys and the screen
 * reader work as in any radio group; the chosen segment takes the tone of the priority chip of the board.
 */
export function PrioritySegments({ value, onChange, labelledBy }: { value: DesignPriority; onChange: (priority: DesignPriority) => void; labelledBy: string }) {
  const name = useId()
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className="grid h-9 grid-cols-3 gap-0.5 rounded-control border border-line bg-app p-0.5 mobile:h-11">
      {DESIGN_PRIORITIES.map((level) => (
        <label
          key={level}
          className={cn(
            'flex min-w-0 cursor-pointer items-center justify-center rounded-[6px] border border-transparent px-1.5 text-[13px] text-fg-2 transition-colors hover:text-fg motion-reduce:transition-none',
            'has-[:checked]:font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-fg',
            CHOSEN[level],
          )}
        >
          <input type="radio" name={name} value={level} checked={value === level} onChange={() => onChange(level)} className="sr-only" />
          <span className="truncate">{DESIGN_PRIORITY_LABEL[level]}</span>
        </label>
      ))}
    </div>
  )
}
