import { describe, expect, it } from 'vitest'
import { categorySums, countedOf, daysOf, paceOf } from './points-month'

const work = (month: string) => daysOf(month).reduce((sum, day) => sum + day.work, 0)

describe('daysOf', () => {
  it('counts a Saturday whole before November 2026 and half from then on, as the server does', () => {
    expect(daysOf('2026-12')).toHaveLength(31)
    expect(work('2026-12')).toBe(25)
    expect(work('2026-11')).toBe(23)
    expect(work('2026-10')).toBe(27)
  })
})

describe('paceOf', () => {
  // 23 weekdays at 7.5 and 4 Saturdays at 4.
  const row = { required_points: 188.5, workdays: 25, override_workdays: 0 }
  // Late in the evening of the 23rd in UTC it is the 24th in Vietnam.
  const now = new Date('2026-12-23T18:00:00Z')

  it('asks for the workdays before today, and leaves today among the days to go', () => {
    expect(paceOf('2026-12', row, now)).toEqual({ perDay: expect.closeTo(7.5), due: 139.5, daysLeft: 6.5 })
    const saturday = daysOf('2026-12').find(({ day }) => day === '2026-12-05')!
    expect(paceOf('2026-12', row, now).perDay * saturday.share).toBeCloseTo(4)
  })

  it('has no pace in another month, nor where nothing is required', () => {
    expect(paceOf('2026-11', row, now).due).toBeNull()
    expect(paceOf('2026-12', { ...row, required_points: 0 }, now)).toEqual({ perDay: 0, due: null, daysLeft: 0 })
    expect(paceOf('2026-12', { ...row, workdays: 0 }, now).perDay).toBe(0)
  })

  it('never asks for more than the month does, whatever workdays were set by hand', () => {
    expect(paceOf('2026-12', { required_points: 75, workdays: 10, override_workdays: 1 }, now)).toEqual({ perDay: 7.5, due: 75, daysLeft: 6.5 })
  })
})

describe('what a month counts', () => {
  const task = (name: string, extra = {}) => ({ name, sku: `SKU-${name}`, work_type: 'design', category: 'C', category_name: 'Vẽ mới', points: 2, day: '2026-12-02', rounds: 1, is_legacy: 0, ...extra })
  const counted = countedOf({
    tasks: [task('A', { work_type: 'video', points: 4 }), task('B'), task('C', { work_type: 'order', day: '2026-12-02' }), task('D', { day: '2026-12-01' })],
    requests: [{ name: 'R', design: 'TEE', category: null, category_name: null, points: 0.1, day: '2026-12-02' }],
  })

  it('goes by day, and in a day by the kind of work, the requests last', () => {
    expect(counted.map((one) => one.key)).toEqual(['D', 'C', 'B', 'A', 'R'])
  })

  it('sums the design types, and names what each is worth only when all are worth the same', () => {
    expect(categorySums(counted)).toEqual([
      { name: 'Vẽ mới', count: 4, points: 10, each: null },
      { name: 'Chưa có loại thiết kế', count: 1, points: 0.1, each: 0.1 },
    ])
  })
})
