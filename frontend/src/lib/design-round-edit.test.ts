import { describe, expect, it } from 'vitest'
import { round } from '../test-support/design-board-fixtures'
import { lastEditDiff } from './design-round-edit'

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
