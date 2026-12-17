import { describe, expect, it } from 'vitest'
import { createdLabel, createdPresets, createdText } from './board-created-filter'

describe('createdLabel', () => {
  const presets = createdPresets('2026-12-09')

  it('names no range "Ngày tạo" and a preset by its label', () => {
    expect(createdLabel('', '', presets)).toBe('Ngày tạo')
    expect(createdLabel('2026-12-09', '2026-12-09', presets)).toBe('Hôm nay')
    expect(createdLabel('2026-12-03', '2026-12-09', presets)).toBe('7 ngày qua')
    expect(createdLabel('2026-11-01', '2026-11-30', presets)).toBe('Tháng trước')
  })

  it('has a preset for each of the last months before the one before, named by its month', () => {
    expect(createdLabel('2026-10-01', '2026-10-31', presets)).toBe('Tháng 10/2026')
    expect(createdLabel('2026-09-01', '2026-09-30', presets)).toBe('Tháng 09/2026')
    // Over a year's end, and a short month.
    const january = createdPresets('2027-01-15')
    expect(january.map((entry) => [entry.label, entry.from, entry.to]).slice(-3)).toEqual([
      ['Tháng trước', '2026-12-01', '2026-12-31'],
      ['Tháng 11/2026', '2026-11-01', '2026-11-30'],
      ['Tháng 10/2026', '2026-10-01', '2026-10-31'],
    ])
  })

  it('names the day the range counts when none is set, and in its chip', () => {
    expect(createdLabel('', '', presets, 'Ngày duyệt')).toBe('Ngày duyệt')
    expect(createdText('2026-12-02', '2026-12-05')).toBe('Ngày tạo: 02/12 – 05/12')
    expect(createdText('2026-12-02', '2026-12-05', 'done')).toBe('Ngày duyệt: 02/12 – 05/12')
    expect(createdText('2026-12-02', '2026-12-05', 'done', 'order')).toBe('Ngày xong: 02/12 – 05/12')
    expect(createdText('2026-12-02', '2026-12-05', 'done', 'video')).toBe('Ngày duyệt: 02/12 – 05/12')
    expect(createdText('2026-12-02', '2026-12-05', 'created', 'order')).toBe('Ngày tạo: 02/12 – 05/12')
  })

  it('names other ranges by their days, and a range open at one end by the end it has', () => {
    expect(createdLabel('2026-12-02', '2026-12-05', presets)).toBe('02/12 – 05/12')
    expect(createdLabel('2026-12-05', '2026-12-05', presets)).toBe('05/12')
    expect(createdLabel('2026-12-02', '', presets)).toBe('Từ 02/12')
    expect(createdLabel('', '2026-12-05', presets)).toBe('Đến 05/12')
  })
})
