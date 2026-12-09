import { useState } from 'react'
import { DESIGN_COLUMNS } from '../../lib/design-board-api'
import type { DesignColumnStatus } from '../../types/design-board'

const COLLAPSED_KEY = 'vet.design-collapsed:'

function readCollapsed(user: string): DesignColumnStatus[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(COLLAPSED_KEY + user) ?? '[]')
    return Array.isArray(stored) ? DESIGN_COLUMNS.filter((status) => stored.includes(status)) : []
  } catch {
    return [] // storage blocked or not ours: every column open, for as long as the page is open
  }
}

/** The columns of the board `user` folded to a strip, remembered on this browser; all open until one is folded. */
export function useCollapsedColumns(user: string): [ReadonlySet<DesignColumnStatus>, (status: DesignColumnStatus) => void] {
  const [collapsed, setCollapsed] = useState(() => readCollapsed(user))
  const toggle = (status: DesignColumnStatus) => {
    const next = collapsed.includes(status) ? collapsed.filter((entry) => entry !== status) : [...collapsed, status]
    setCollapsed(next)
    try {
      window.localStorage.setItem(COLLAPSED_KEY + user, JSON.stringify(next))
    } catch {
      // A preference that cannot be saved is not worth an error message.
    }
  }
  return [new Set(collapsed), toggle]
}
