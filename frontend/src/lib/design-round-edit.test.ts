import { describe, expect, it } from 'vitest'
import { formatServerDatetime } from '@vet/ui'
import { round } from '../test-support/design-board-fixtures'
import { editSummary, lastEditDiff } from './design-round-edit'

const A = '/private/files/a.png'
const B = '/private/files/b.png'
const C = '/private/files/c.png'

describe('lastEditDiff', () => {
  it('gives the images the latest edit added and took out, and whether the links changed', () => {
    const edited = round({ edits: 2, result_files: `${A}\n${C}`, previous_files: `${A}\n${B}`, previous_links: 'https://example.test/old' })
    expect(lastEditDiff(edited)).toEqual({ previous: [A, B], added: [C], removed: [B], previousLinks: 'https://example.test/old', linksChanged: true })
  })

  it('counts a round whose images were all taken out or all new', () => {
    expect(lastEditDiff(round({ edits: 1, result_files: null, previous_files: A, previous_links: 'https://example.test/result-1' }))).toMatchObject({ added: [], removed: [A], linksChanged: false })
    expect(lastEditDiff(round({ edits: 1, result_files: A, previous_files: null, previous_links: 'https://example.test/result-1' }))).toMatchObject({ added: [A], removed: [] })
  })

  it('has nothing for a round never edited, or edited before the server kept the lists', () => {
    expect(lastEditDiff(round())).toBeNull()
    expect(lastEditDiff(round({ edits: 1, result_files: A }))).toBeNull()
  })
})

describe('editSummary', () => {
  const sameDay = new Date(2026, 11, 3, 18, 0)

  it('says how often and when the designer edited, and what the last edit did to the images and the links', () => {
    expect(editSummary(round({ edits: 2, edited_at: '2026-12-03 14:05:00', result_files: `${A}\n${C}`, previous_files: `${A}\n${B}`, previous_links: 'https://example.test/result-1' }), sameDay)).toBe(
      'Designer đã sửa 2 lần · lần cuối 14:05 · thêm 1 ảnh, gỡ 1 ảnh',
    )
    // A change of the links only says so; an edit before the lists were kept has nothing to count.
    expect(editSummary(round({ edits: 1, edited_at: '2026-12-03 09:41:00', previous_links: 'https://example.test/old' }), sameDay)).toBe('Designer đã sửa 1 lần · lần cuối 09:41 · đổi link')
    expect(editSummary(round({ edits: 3, edited_at: '2026-12-03 09:41:00', result_files: A }), sameDay)).toBe('Designer đã sửa 3 lần · lần cuối 09:41')
  })

  it('gives the day of a last edit made on another day than today', () => {
    expect(editSummary(round({ edits: 1, edited_at: '2026-12-03 09:41:00', result_files: A }), new Date(2026, 11, 4, 8, 0))).toBe(
      `Designer đã sửa 1 lần · lần cuối ${formatServerDatetime('2026-12-03 09:41:00')}`,
    )
  })

  it('says nothing of a round never edited', () => {
    expect(editSummary(round())).toBeNull()
  })
})
