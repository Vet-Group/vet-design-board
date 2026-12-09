import { describe, expect, it } from 'vitest'
import { createdLabel, createdPresets } from './board-created-filter'

describe('createdLabel', () => {
  const presets = createdPresets('2026-12-09')

  it('names no range "Ngày tạo" and a preset by its label', () => {
    expect(createdLabel('', '', presets)).toBe('Ngày tạo')
    expect(createdLabel('2026-12-09', '2026-12-09', presets)).toBe('Hôm nay')
    expect(createdLabel('2026-12-03', '2026-12-09', presets)).toBe('7 ngày qua')
    expect(createdLabel('2026-11-01', '2026-11-30', presets)).toBe('Tháng trước')
  })

  it('names other ranges by their days, and a range open at one end by the end it has', () => {
    expect(createdLabel('2026-12-02', '2026-12-05', presets)).toBe('02/12 – 05/12')
    expect(createdLabel('2026-12-05', '2026-12-05', presets)).toBe('05/12')
    expect(createdLabel('2026-12-02', '', presets)).toBe('Từ 02/12')
    expect(createdLabel('', '2026-12-05', presets)).toBe('Đến 05/12')
  })
})
