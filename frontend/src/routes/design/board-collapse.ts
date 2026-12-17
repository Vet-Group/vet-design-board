import { useState } from 'react'
import { DESIGN_COLUMNS } from '../../lib/design-board-api'
import type { DesignColumnStatus } from '../../types/design-board'

const COLLAPSED_KEY = 'vet.design-collapsed:'

/** The folded columns of `user` on a screen (one key a screen; the board of every task keeps the first key); `fallback` when none was ever saved. */
function readCollapsed(key: string, fallback: readonly DesignColumnStatus[]): DesignColumnStatus[] {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === null) return [...fallback]
    const stored: unknown = JSON.parse(raw)
    return Array.isArray(stored) ? DESIGN_COLUMNS.filter((status) => stored.includes(status)) : []
  } catch {
    return [] // storage blocked or not ours: every column open, for as long as the page is open
  }
}

/** The columns of the board `user` folded to a strip, remembered on this browser; the screen's own (`fallback`) until one is folded or opened. */
export function useCollapsedColumns(user: string, scope?: string, fallback: readonly DesignColumnStatus[] = []): [ReadonlySet<DesignColumnStatus>, (status: DesignColumnStatus) => void] {
  // The order screen's key is a version on: it once folded "Cần sửa", which now holds the fixes Fulfillment asked, so that choice is not carried over.
  const key = COLLAPSED_KEY + user + (scope ? `:${scope}` : '') + (scope === 'order' ? ':v2' : '')
  const [collapsed, setCollapsed] = useState(() => readCollapsed(key, fallback))
  const toggle = (status: DesignColumnStatus) => {
    const next = collapsed.includes(status) ? collapsed.filter((entry) => entry !== status) : [...collapsed, status]
    setCollapsed(next)
    try {
      window.localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // A preference that cannot be saved is not worth an error message.
    }
  }
  return [new Set(collapsed), toggle]
}

const LARK_KEY = 'vet.design-lark-folded:'
/** The columns whose Lark group starts folded: the ones people work in, where the read-only history only gets in the way. */
const LARK_FOLDED_BY_DEFAULT: readonly DesignColumnStatus[] = ['todo', 'in_progress']

function readLarkChoices(user: string): Partial<Record<DesignColumnStatus, boolean>> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(LARK_KEY + user) ?? '{}')
    if (typeof stored !== 'object' || stored === null) return {}
    // Only the columns of the board, each with a plain yes or no: anything else is not ours and falls back to the default.
    const choices = stored as Record<string, unknown>
    return Object.fromEntries(DESIGN_COLUMNS.flatMap((status) => (typeof choices[status] === 'boolean' ? [[status, choices[status]]] : [])))
  } catch {
    return {} // storage blocked or not ours: the defaults, for as long as the page is open
  }
}

/** Whether the Lark group of a column is folded, and the toggle: the default per column until the person chooses, then their choice, remembered on this browser. */
export function useLarkFolds(user: string): [(status: DesignColumnStatus) => boolean, (status: DesignColumnStatus) => void] {
  const [choices, setChoices] = useState(() => readLarkChoices(user))
  const folded = (status: DesignColumnStatus) => choices[status] ?? LARK_FOLDED_BY_DEFAULT.includes(status)
  const toggle = (status: DesignColumnStatus) => {
    const next = { ...choices, [status]: !folded(status) }
    setChoices(next)
    try {
      window.localStorage.setItem(LARK_KEY + user, JSON.stringify(next))
    } catch {
      // A preference that cannot be saved is not worth an error message.
    }
  }
  return [folded, toggle]
}
