import { describe, expect, it } from 'vitest'
import { DESIGNER, options, OTHER_DESIGNER, row } from '../../test-support/design-board-fixtures'
import type { DesignTaskRow } from '../../types/design-board'
import { hotOf, matrixOf, movableOf, receiversOf } from './team-load'

const { designers } = options()
// 23:30 of the 24th in Vietnam.
const NOW = new Date('2026-12-24T16:30:00Z')
let made = 0
const task = (deadline: string | null, extra: Partial<DesignTaskRow> = {}) => row({ name: `DT-${(made += 1)}`, designer: DESIGNER, status: 'in_progress', deadline, ...extra })
const matrix = (rows: DesignTaskRow[]) => matrixOf(rows, designers, NOW)
const countsOf = (rows: DesignTaskRow[], who = DESIGNER) => Object.fromEntries(Object.entries(matrix(rows).find((load) => load.designer === who)!.held).map(([column, held]) => [column, held.length]))

describe('matrixOf', () => {
  it('goes by the day of Vietnam on both sides of midnight', () => {
    expect(countsOf([task('2026-12-24 23:00:00'), task('2026-12-24 23:59:00'), task('2026-12-25 00:00:00'), task('2026-12-25 23:59:00'), task('2026-12-26 00:00:00')])).toEqual({
      late: 1,
      today: 1,
      tomorrow: 2,
      later: 1,
      none: 0,
      waiting: 0,
    })
  })

  it('keeps a task with no deadline in a column of its own', () => {
    expect(countsOf([task(null)])).toMatchObject({ none: 1, later: 0 })
  })

  it('never has a paused or a handed-in task late, and an order task with a fix asked is work to do', () => {
    const [load] = matrix([task('2026-12-20 09:00:00', { status: 'paused' }), task('2026-12-20 09:00:00', { status: 'submitted' }), task('2026-12-20 09:00:00', { status: 'done', work_type: 'order', fix_requested: 1 })])
    expect(load).toMatchObject({ late: 1, todo: 1 })
    expect(load!.held.waiting).toHaveLength(2)
  })

  it('has a row for who holds nothing, and leaves out the tasks nobody holds', () => {
    expect(matrix([task('2026-12-24 23:59:00', { designer: null })]).map((load) => [load.name, load.todo])).toEqual([
      ['Designer One', 0],
      ['Designer Two', 0],
    ])
  })

  it('has a row of its own for each person who left, after the team, and gives them nothing', () => {
    const rows = [task('2026-12-20 09:00:00', { designer: 'gone@example.test', designer_name: 'Gone' }), task(null, { designer: 'left@example.test', status: 'paused' }), task(null, { designer: 'left@example.test', status: 'submitted' })]
    const loads = matrix(rows)
    expect(loads.map((load) => [load.name, load.gone])).toEqual([
      ['Designer One', false],
      ['Designer Two', false],
      ['Gone', true],
      ['left@example.test', true],
    ])
    expect(receiversOf(loads).map((load) => load.designer)).toEqual([DESIGNER, OTHER_DESIGNER])
    // What they paused has to go to somebody too; what they handed in is decided first.
    expect(movableOf(loads[3]!).map((one) => one.status)).toEqual(['paused'])
    expect(hotOf(loads)).toBeNull()
  })
})

describe('hotOf', () => {
  const late = '2026-12-20 09:00:00'
  it('names one person only when they stand out', () => {
    expect(hotOf(matrix([task(late), task('2026-12-24 23:59:00')]))?.designer).toBe(DESIGNER)
    expect(hotOf(matrix([task(late), task(late, { designer: OTHER_DESIGNER })]))).toBeNull()
    expect(hotOf(matrix([]))).toBeNull()
    expect(hotOf([])).toBeNull()
  })
  it('takes no notice of what is due later', () => {
    expect(hotOf(matrix([task('2027-01-20 09:00:00'), task(null)]))).toBeNull()
  })
})
