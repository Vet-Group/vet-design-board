import { describe, expect, it } from 'vitest'
import { dayLabel, dueGroup, dueNote, isDueSoon, shortDue } from './due'

const DEADLINE = '2026-12-21 17:00:00'
/** The moment `minutes` before the deadline, after it when negative. */
const before = (minutes: number) => new Date(new Date('2026-12-21T17:00:00+07:00').getTime() - minutes * 60_000)

describe('dueNote', () => {
  it.each([
    [0, 'đến hạn'],
    [59, 'còn 59 phút'],
    [60, 'còn 1 giờ'],
    [6 * 60, 'còn 6 giờ'],
    [23 * 60 + 59, 'còn 23 giờ'],
    [47 * 60, 'còn 47 giờ'],
    [48 * 60, 'còn 2 ngày'],
    [-5, 'trễ 5 phút'],
    [-34 * 60, 'trễ 34 giờ'],
    [-3 * 24 * 60, 'trễ 3 ngày'],
  ])('%s minutes before the deadline: %s', (minutes, said) => {
    expect(dueNote(DEADLINE, before(minutes))).toBe(said)
  })

  it('says nothing without a deadline', () => {
    expect(dueNote(null)).toBe('')
  })
})

describe('dueGroup', () => {
  const now = new Date('2026-12-24T10:20:00+07:00')
  it.each([
    [null, 'none'],
    ['2026-12-24 10:19:59', 'late'],
    ['2026-12-24 10:20:00', 'today'],
    ['2026-12-24 23:59:59', 'today'],
    ['2026-12-25 00:00:00', 'tomorrow'],
    ['2026-12-25 23:59:59', 'tomorrow'],
    ['2026-12-26 00:00:00', 'later'],
  ])('%s is %s', (deadline, group) => {
    expect(dueGroup(deadline, now)).toBe(group)
  })

  it('takes the days of Vietnam, also while it is still yesterday elsewhere', () => {
    // 00:30 of the 25th in Vietnam, 17:30 of the 24th in UTC.
    const night = new Date('2026-12-25T00:30:00+07:00')
    expect(dueGroup('2026-12-25 09:00:00', night)).toBe('today')
    expect(dueGroup('2026-12-26 09:00:00', night)).toBe('tomorrow')
  })
})

describe('a deadline in short', () => {
  const now = new Date('2026-12-24T10:20:00+07:00')
  it('names the day of the week, and the year only when it is another one', () => {
    expect([dayLabel('2026-12-24'), dayLabel('2026-12-27')]).toEqual(['T5 24/12', 'CN 27/12'])
    expect([shortDue('2026-12-24 15:00:00', now), shortDue('2027-01-02 09:00:00', now)]).toEqual(['24/12 15:00', '02/01/2027 09:00'])
  })

  it('stands out in the six hours before it, not after', () => {
    expect(['2026-12-24 16:20:00', '2026-12-24 16:21:00', '2026-12-24 10:19:00', null].map((deadline) => isDueSoon(deadline, now))).toEqual([true, false, false, false])
  })
})
