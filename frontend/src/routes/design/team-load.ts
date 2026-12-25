import { dueGroup, type DueGroup } from '../../lib/due'
import { workStatusOf } from '../../lib/task-look'
import type { DesignBoardOptions, DesignTaskRow } from '../../types/design-board'

/** Where a task a designer holds stands: by its deadline, or with somebody else (handed in, or paused). */
export type LoadColumn = DueGroup | 'waiting'
export const LOAD_COLUMNS: readonly LoadColumn[] = ['late', 'today', 'tomorrow', 'later', 'none', 'waiting']

/** What one person holds now, the earliest deadline first in every column. */
export interface PersonLoad {
  designer: string
  name: string
  /** Holds work but may be given none any more. */
  gone: boolean
  held: Record<LoadColumn, DesignTaskRow[]>
  late: number
  today: number
  /** Everything still to do: all but what waits for somebody else. */
  todo: number
}

const waits = (row: DesignTaskRow) => ['submitted', 'paused'].includes(workStatusOf(row))
export const columnOfLoad = (row: DesignTaskRow, now: Date): LoadColumn => (waits(row) ? 'waiting' : dueGroup(row.deadline, now))

const NOBODY = (): PersonLoad['held'] => ({ late: [], today: [], tomorrow: [], later: [], none: [], waiting: [] })
const pressing = (load: PersonLoad) => load.late + load.today
const byName = (a: PersonLoad, b: PersonLoad) => a.name.localeCompare(b.name, 'vi')

/**
 * The open tasks (`rows`, the earliest deadline first) by who holds them and by when they are due. Every designer who may be given
 * a task has a row, also with nothing to do; someone no longer among them has one after those, while they hold work.
 */
export function matrixOf(rows: readonly DesignTaskRow[], designers: DesignBoardOptions['designers'], now: Date): PersonLoad[] {
  const none = { late: 0, today: 0, todo: 0 }
  const team = new Map<string, PersonLoad>(designers.map(({ name, full_name }) => [name, { designer: name, name: full_name || name, gone: false, held: NOBODY(), ...none }]))
  for (const row of rows) {
    if (!row.designer) continue
    const load = team.get(row.designer) ?? { designer: row.designer, name: row.designer_name || row.designer, gone: true, held: NOBODY(), ...none }
    const column = columnOfLoad(row, now)
    load.held[column].push(row)
    if (column === 'late' || column === 'today') load[column] += 1
    if (column !== 'waiting') load.todo += 1
    team.set(row.designer, load)
  }
  return [...team.values()].sort((a, b) => Number(a.gone) - Number(b.gone) || pressing(b) - pressing(a) || b.todo - a.todo || byName(a, b))
}

/** Who has clearly the most late and due today; null when nobody stands out. */
export function hotOf(matrix: readonly PersonLoad[]): PersonLoad | null {
  const [first, second] = matrix.filter((load) => !load.gone).sort((a, b) => pressing(b) - pressing(a))
  return first && pressing(first) > 0 && pressing(first) > (second ? pressing(second) : 0) ? first : null
}

/** Who may be given a task, the least pressed first. */
export const receiversOf = (matrix: readonly PersonLoad[]): PersonLoad[] =>
  matrix.filter((load) => !load.gone).sort((a, b) => pressing(a) - pressing(b) || a.todo - b.todo || byName(a, b))

/** The tasks of a person that can be given to another: a task handed in stays with who made it. */
export const movableOf = (load: PersonLoad): DesignTaskRow[] => LOAD_COLUMNS.flatMap((column) => load.held[column]).filter((row) => row.status !== 'submitted' && (load.gone || !waits(row)))

/** "9 việc: 3 trễ, 4 xong hôm nay". */
export const loadText = ({ todo, late, today }: Pick<PersonLoad, 'todo' | 'late' | 'today'>): string => (todo ? `${todo} việc: ${late} trễ, ${today} xong hôm nay` : 'Chưa có việc nào')
