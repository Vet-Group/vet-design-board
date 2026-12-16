import { formatClock, formatServerDatetime, parseServerDatetime } from '@vet/ui'
import type { DesignTaskRound } from '../types/design-board'

type EditedRound = Pick<DesignTaskRound, 'result_links' | 'result_files' | 'edits' | 'edited_at' | 'previous_links' | 'previous_files'>

/** The latest edit of a round, before and after: its images then and now, the ones it added and the ones it took out. */
export interface RoundEditDiff {
  previous: string[]
  added: string[]
  removed: string[]
  previousLinks: string | null
  linksChanged: boolean
}

const lines = (text: string | null | undefined): string[] => (text ?? '').split('\n').filter(Boolean)

/**
 * What the latest edit of `round` changed, from the lists the server kept just before it (`previous_links`,
 * `previous_files`). Null for a round never edited, or edited before the server kept those lists.
 */
export function lastEditDiff(round: EditedRound): RoundEditDiff | null {
  if (!round.edits || (round.previous_files == null && round.previous_links == null)) return null
  const previous = lines(round.previous_files)
  const current = lines(round.result_files)
  return {
    previous,
    added: current.filter((url) => !previous.includes(url)),
    removed: previous.filter((url) => !current.includes(url)),
    previousLinks: round.previous_links ?? null,
    linksChanged: (round.previous_links || null) !== (round.result_links || null),
  }
}

/**
 * "Designer đã sửa 2 lần · lần cuối 14:05 · thêm 1 ảnh, gỡ 1 ảnh" for the decision (the day too when the last edit was
 * not today, "đổi link" when the links changed); null for a round never edited.
 */
export function editSummary(round: EditedRound, now: Date = new Date()): string | null {
  if (!round.edits) return null
  const parts = [`Designer đã sửa ${round.edits} lần`]
  if (round.edited_at) {
    const at = parseServerDatetime(round.edited_at)
    parts.push(`lần cuối ${at.toDateString() === now.toDateString() ? formatClock(at) : formatServerDatetime(round.edited_at)}`)
  }
  const diff = lastEditDiff(round)
  const counts = diff
    ? [diff.added.length ? `thêm ${diff.added.length} ảnh` : '', diff.removed.length ? `gỡ ${diff.removed.length} ảnh` : '', diff.linksChanged ? 'đổi link' : ''].filter(Boolean)
    : []
  if (counts.length) parts.push(counts.join(', '))
  return parts.join(' · ')
}
