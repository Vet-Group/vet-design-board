import { describe, expect, it } from 'vitest'
import { createdLabel, createdPresets, shiftRange, wholeMonths } from './board-created-filter'

const TODAY = '2026-12-09'

describe('createdPresets', () => {
  it('offers today, yesterday, the last 7 and 30 days, the week, the month, last month and the year', () => {
    // 2026-12-09 is a Wednesday: the week started on Monday the 7th.
    expect(createdPresets(TODAY).map((entry) => [entry.label, entry.from, entry.to])).toEqual([
      ['Hôm nay', '2026-12-09', '2026-12-09'],
      ['Hôm qua', '2026-12-08', '2026-12-08'],
      ['7 ngày qua', '2026-12-03', '2026-12-09'],
      ['30 ngày qua', '2026-11-10', '2026-12-09'],
      ['Tuần này', '2026-12-07', '2026-12-09'],
      ['Tháng này', '2026-12-01', '2026-12-09'],
      ['Tháng trước', '2026-11-01', '2026-11-30'],
      ['Năm nay', '2026-01-01', '2026-12-09'],
    ])
  })

  it('starts the week on the Monday before a Sunday and crosses a year end', () => {
    const sunday = createdPresets('2026-12-13').find((entry) => entry.label === 'Tuần này')
    expect([sunday?.from, sunday?.to]).toEqual(['2026-12-07', '2026-12-13'])
    const january = createdPresets('2027-01-15')
    expect(january.find((entry) => entry.label === 'Tháng trước')).toMatchObject({ from: '2026-12-01', to: '2026-12-31' })
    expect(january.find((entry) => entry.label === 'Năm nay')).toMatchObject({ from: '2027-01-01', to: '2027-01-15' })
  })
})

describe('createdLabel', () => {
  const presets = createdPresets(TODAY)
  const label = (from: string, to: string, name?: string) => createdLabel(from, to, presets, name, TODAY)

  it('names no range "Ngày tạo" and a preset by its label', () => {
    expect(label('', '')).toBe('Ngày tạo')
    expect(label('', '', 'Ngày duyệt')).toBe('Ngày duyệt')
    expect(label('2026-12-09', '2026-12-09')).toBe('Hôm nay')
    expect(label('2026-12-03', '2026-12-09')).toBe('7 ngày qua')
    expect(label('2026-11-01', '2026-11-30')).toBe('Tháng trước')
    expect(label('2026-01-01', '2026-12-09')).toBe('Năm nay')
  })

  it('names another whole month by its month and year', () => {
    expect(label('2026-10-01', '2026-10-31')).toBe('Tháng 10/2026')
    expect(label('2026-02-01', '2026-02-28')).toBe('Tháng 02/2026')
    expect(label('2024-02-01', '2024-02-29')).toBe('Tháng 02/2024')
  })

  it('names other ranges by their days, adding the year once an end is not in this one', () => {
    expect(label('2026-12-02', '2026-12-05')).toBe('02/12 – 05/12')
    expect(label('2026-12-05', '2026-12-05')).toBe('05/12')
    expect(label('2025-11-01', '2025-11-20')).toBe('01/11/2025 – 20/11/2025')
    expect(label('2025-12-20', '2026-01-10')).toBe('20/12/2025 – 10/01/2026')
    expect(label('2025-03-04', '2025-03-04')).toBe('04/03/2025')
  })

  it('says a range open at one end by the end it has', () => {
    expect(label('2026-12-02', '')).toBe('Từ 02/12')
    expect(label('', '2026-12-05')).toBe('Đến 05/12')
    expect(label('2025-12-02', '')).toBe('Từ 02/12/2025')
  })
})

describe('wholeMonths', () => {
  it('is true for calendar months, and for this month counted from its first day to today', () => {
    expect(wholeMonths('2026-11-01', '2026-11-30', TODAY)).toBe(true)
    expect(wholeMonths('2026-09-01', '2026-11-30', TODAY)).toBe(true)
    expect(wholeMonths('2026-12-01', '2026-12-09', TODAY)).toBe(true)
    expect(wholeMonths('2026-11-02', '2026-11-30', TODAY)).toBe(false)
    expect(wholeMonths('2026-11-01', '2026-11-29', TODAY)).toBe(false)
    expect(wholeMonths('2026-11-01', '', TODAY)).toBe(false)
  })
})

describe('a range from the 1st to today that a preset of days names', () => {
  it('is the day of the 1st, not a month, on the 1st', () => {
    expect(wholeMonths('2026-12-01', '2026-12-01', '2026-12-01')).toBe(false)
    expect(shiftRange('2026-12-01', '2026-12-01', -1, '2026-12-01')).toEqual({ from: '2026-11-30', to: '2026-11-30' })
  })

  it('is the last 7 days on the 7th, and steps by 7 days', () => {
    expect(wholeMonths('2026-12-01', '2026-12-07', '2026-12-07')).toBe(false)
    expect(shiftRange('2026-12-01', '2026-12-07', -1, '2026-12-07')).toEqual({ from: '2026-11-24', to: '2026-11-30' })
  })

  it('is the month so far on any other day', () => {
    expect(wholeMonths('2026-12-01', '2026-12-08', '2026-12-08')).toBe(true)
    expect(shiftRange('2026-12-01', '2026-12-08', -1, '2026-12-08')).toEqual({ from: '2026-11-01', to: '2026-11-30' })
  })
})

describe('shiftRange', () => {
  it('moves whole months by whole months, over month ends, a leap day and a year end', () => {
    expect(shiftRange('2026-11-01', '2026-11-30', -1, TODAY)).toEqual({ from: '2026-10-01', to: '2026-10-31' })
    expect(shiftRange('2026-03-01', '2026-03-31', -1, TODAY)).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(shiftRange('2024-03-01', '2024-03-31', -1, TODAY)).toEqual({ from: '2024-02-01', to: '2024-02-29' })
    expect(shiftRange('2026-01-01', '2026-01-31', -1, TODAY)).toEqual({ from: '2025-12-01', to: '2025-12-31' })
    expect(shiftRange('2025-12-01', '2025-12-31', 1, TODAY)).toEqual({ from: '2026-01-01', to: '2026-01-31' })
  })

  it('moves a run of months by as many months, and this month to last month whole', () => {
    expect(shiftRange('2026-09-01', '2026-11-30', -1, TODAY)).toEqual({ from: '2026-06-01', to: '2026-08-31' })
    expect(shiftRange('2026-12-01', '2026-12-09', -1, TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-30' })
  })

  it('moves any other range by its own length', () => {
    expect(shiftRange('2026-12-03', '2026-12-09', -1, TODAY)).toEqual({ from: '2026-11-26', to: '2026-12-02' })
    expect(shiftRange('2026-11-26', '2026-12-02', 1, TODAY)).toEqual({ from: '2026-12-03', to: '2026-12-09' })
    expect(shiftRange('2026-12-05', '2026-12-05', -1, TODAY)).toEqual({ from: '2026-12-04', to: '2026-12-04' })
  })

  it('never passes today: it cuts the range there, and gives none past it', () => {
    expect(shiftRange('2026-10-01', '2026-11-30', 1, TODAY)).toEqual({ from: '2026-12-01', to: '2026-12-09' })
    expect(shiftRange('2026-12-03', '2026-12-09', 1, TODAY)).toBeNull()
    expect(shiftRange('2026-12-05', '2026-12-08', 1, TODAY)).toEqual({ from: '2026-12-09', to: '2026-12-09' })
    expect(shiftRange('2026-12-07', '2026-12-09', 1, TODAY)).toBeNull()
  })

  it('has no period for a range open at one end', () => {
    expect(shiftRange('2026-12-03', '', -1, TODAY)).toBeNull()
    expect(shiftRange('', '2026-12-03', 1, TODAY)).toBeNull()
  })
})
