import { describe, expect, it } from 'vitest'
import { dueNote, dueText } from './due'

const DEADLINE = '2026-12-21 17:00:00'
/** The moment `minutes` before the deadline, after it when negative. */
const before = (minutes: number) => new Date(new Date('2026-12-21T17:00:00+07:00').getTime() - minutes * 60_000)

describe('dueText', () => {
  it('is the day and the hour in Vietnam, without the year', () => {
    expect(dueText(DEADLINE)).toBe('21/12 17:00')
    expect(dueText('2027-01-05 09:05:00')).toBe('05/01 09:05')
  })
})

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
