import type { DesignBoardOptions, DesignOverviewCell } from '../../types/design-board'

/** What one designer holds now, over every store the reader sees. */
export interface DesignerLoad {
  designer: string
  name: string
  /** In progress. */
  doing: number
  /** Given to them, not claimed yet. */
  waiting: number
  /** Sent back, and done with a fix asked. */
  fix: number
  late: number
  review: number
}

const NOTHING = { doing: 0, waiting: 0, fix: 0, late: 0, review: 0 }

/**
 * The cells of the overview (a designer in a store) added up per designer. Every designer who may be given a task has a row, also
 * with nothing to do; someone no longer among them has one only while they hold work.
 */
export function teamLoad(cells: readonly DesignOverviewCell[], designers: DesignBoardOptions['designers']): DesignerLoad[] {
  const team = new Map<string, DesignerLoad>(designers.map(({ name, full_name }) => [name, { designer: name, name: full_name || name, ...NOTHING }]))
  for (const cell of cells) {
    if (!cell.designer) continue
    const sum = team.get(cell.designer) ?? { designer: cell.designer, name: cell.designer_name || cell.designer, ...NOTHING }
    team.set(cell.designer, {
      ...sum,
      doing: sum.doing + cell.in_progress,
      waiting: sum.waiting + cell.todo,
      fix: sum.fix + cell.returned + (cell.fixing ?? 0),
      late: sum.late + cell.overdue,
      review: sum.review + cell.submitted,
    })
  }
  const known = new Set(designers.map(({ name }) => name))
  return [...team.values()].filter((row) => known.has(row.designer) || row.doing + row.waiting + row.fix + row.late + row.review > 0)
}

/** By the tasks in progress, then by name. */
export const byLoad = (rows: readonly DesignerLoad[], up: boolean): DesignerLoad[] =>
  [...rows].sort((a, b) => (up ? a.doing - b.doing : b.doing - a.doing) || a.name.localeCompare(b.name, 'vi'))

/** "đang làm 2, chờ nhận 1". */
export const loadText = ({ doing, waiting }: Pick<DesignerLoad, 'doing' | 'waiting'>): string => `đang làm ${doing}${waiting ? `, chờ nhận ${waiting}` : ''}`
