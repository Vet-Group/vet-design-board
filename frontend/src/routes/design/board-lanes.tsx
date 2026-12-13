import { ChevronDown } from 'lucide-react'
import type { CSSProperties } from 'react'
import { cn, formatNumber } from '@vet/ui'
import { DESIGN_STATUS_LABEL } from '../../lib/design-board-api'
import { laneKey } from './board-drag'
import type { DesignBoardOptions, DesignColumnStatus, DesignTaskCard } from '../../types/design-board'

/** The lane of the cards no designer holds. */
export const UNASSIGNED_LANE = 'Chưa giao'
/** What a lane's counts are made of: the board loads a column in pages, so they are not the tasks of the filters. */
export const LANES_HINT = 'Số trong làn tính trên các thẻ đang hiện'

export interface Lane {
  /** The designer's id; empty for the cards nobody holds (`laneKey`). */
  key: string
  label: string
  /** The cards loaded for this designer, per column. */
  cards: Partial<Record<DesignColumnStatus, DesignTaskCard[]>>
  total: number
  inProgress: number
}

/**
 * One lane per designer holding a loaded card, by the designer's name (the options' name, else the card's), then the lane
 * of the cards nobody holds. Worked out from the cards the board already shows: no read of its own.
 */
export function groupLanes(columns: { status: DesignColumnStatus; cards: DesignTaskCard[] }[], designers: DesignBoardOptions['designers']): Lane[] {
  const lanes = new Map<string, Lane>()
  for (const column of columns) {
    for (const card of column.cards) {
      const key = laneKey(card)
      let lane = lanes.get(key)
      if (!lane) {
        const label = key ? designers.find((designer) => designer.name === key)?.full_name || card.designer_name || key : UNASSIGNED_LANE
        lane = { key, label, cards: {}, total: 0, inProgress: 0 }
        lanes.set(key, lane)
      }
      ;(lane.cards[column.status] ??= []).push(card)
      lane.total += 1
      if (column.status === 'in_progress') lane.inProgress += 1
    }
  }
  return [...lanes.values()].sort((a, b) => Number(a.key === '') - Number(b.key === '') || a.label.localeCompare(b.label, 'vi') || a.key.localeCompare(b.key))
}

/** The bar over a lane's cells: its designer, the cards loaded in it and how many of them are being designed; the button shuts the lane. */
export function LaneHeader({ lane, open, controls, onToggle, style }: { lane: Lane; open: boolean; controls?: string; onToggle: () => void; style?: CSSProperties }) {
  return (
    <h3 style={style} className="m-0 flex min-w-0 items-center gap-3 text-[13px] font-semibold">
      <button type="button" aria-expanded={open} aria-controls={controls} onClick={onToggle} className="inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-control px-1 hover:bg-selected">
        <ChevronDown aria-hidden className={cn('size-4 flex-none transition-transform duration-150 ease-out motion-reduce:transition-none', !open && '-rotate-90')} />
        <span className="truncate">{lane.label}</span>
      </button>
      <span className="flex-none font-normal tabular-nums text-muted">{formatNumber(lane.total)} task</span>
      <span className="flex-none font-normal tabular-nums text-muted">
        {DESIGN_STATUS_LABEL.in_progress}: {formatNumber(lane.inProgress)}
      </span>
    </h3>
  )
}
