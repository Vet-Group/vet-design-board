import { describe, expect, it } from 'vitest'
import { options } from '../../test-support/design-board-fixtures'
import { filterChips, type FilterScope, type FilterUrl } from './board-filter-defs'
import { condToUrl, parseCond, type FreeCond } from './board-free-filter'

const NONE: FilterUrl = { store: null, designer: null, unassigned: null, mine: null, assigned: null, asked: null, open: null, type: null, due: null, priority: null, legacy: null, status: null, done: null, category: null, product: null, by: null, theme: null }
const scope = (url: Partial<FilterUrl> = {}, rest: Partial<Omit<FilterScope, 'url'>> = {}): FilterScope => ({
  url: { ...NONE, ...url },
  options: options(),
  free: null,
  list: false,
  queueOn: false,
  reviewPreset: false,
  askedButton: false,
  doneRanged: false,
  inSheet: false,
  mineToggle: false,
  ...rest,
})
const texts = (given: FilterScope) => filterChips(given).map((chip) => chip.text)

describe('filterChips', () => {
  it('has none when nothing is on, and none for the filters the row shows in place', () => {
    expect(filterChips(scope())).toEqual([])
  })

  it('has a chip for each filter of the panel, in the order of its sections, each dropping its own key', () => {
    const chips = filterChips(scope({ theme: 'Tết', type: 'video', category: 'CAT-WRAP', product: 'PRD-1', by: 'seller@example.test', due: 'overdue', priority: '2', legacy: 1 }, { list: false }))
    expect(chips.map((chip) => chip.key)).toEqual(['theme', 'type', 'category', 'product', 'by', 'due', 'priority', 'legacy'])
    expect(chips.map((chip) => Object.keys(chip.clear))).toEqual([['theme'], ['type'], ['category'], ['product'], ['by'], ['due'], ['priority'], ['legacy']])
    expect(chips.every((chip) => Object.values(chip.clear).every((value) => value === null))).toBe(true)
    const words = chips.map((chip) => chip.text)
    expect(words[0]).toBe('Chủ đề: Tết')
    expect(words).toContain('Hạn: Quá hạn')
    expect(words).toContain('Nguồn: Lịch sử Lark')
    expect(words).toContain('Loại việc: Video')
  })

  it('counts the filters the panel holds that had no chip before: source, status, work type, design type, theme', () => {
    expect(texts(scope({ legacy: 0 }))).toEqual(['Nguồn: Task ERP'])
    expect(texts(scope({ status: 'done' }, { list: true }))).toEqual(['Trạng thái: Xong'])
    // The status of the board's views is the column, and the lead's "Chờ duyệt" is the view itself.
    expect(texts(scope({ status: 'done' }))).toEqual([])
    expect(texts(scope({ status: 'submitted' }, { list: true, reviewPreset: true }))).toEqual([])
  })

  it('says "Xong 30 ngày" off only where its toggle can turn it on', () => {
    expect(texts(scope({ done: 'all' }))).toEqual(['Xong 30 ngày: Tắt'])
    expect(texts(scope({ done: 'all' }, { list: true }))).toEqual([])
    expect(texts(scope({ done: 'all' }, { queueOn: true }))).toEqual([])
    expect(texts(scope({ done: 'all' }, { doneRanged: true }))).toEqual([])
  })

  it('keeps a chip for the queue filters of an address while the queue is off, and for "asked" unless its button is in the row', () => {
    expect(texts(scope({ assigned: 'me', open: 1 }))).toEqual(['Giao cho tôi', 'Chưa xong'])
    expect(texts(scope({ assigned: 'me', open: 1 }, { queueOn: true }))).toEqual([])
    expect(texts(scope({ asked: 'me' }))).toEqual(['Do tôi yêu cầu'])
    expect(texts(scope({ asked: 'me' }, { askedButton: true }))).toEqual([])
  })

  it('names the store, the designer and "Của tôi" only where a sheet hides them', () => {
    const url = { store: 'E2EDS', designer: 'designer@example.test', mine: 1 }
    expect(texts(scope(url, { mineToggle: true }))).toEqual([])
    expect(filterChips(scope(url, { inSheet: true, mineToggle: true })).map((chip) => [chip.text, chip.clear])).toEqual([
      ['Store: Demo design store', { store: null }],
      ['Designer: Designer One', { designer: null }],
      ['Của tôi', { mine: null }],
    ])
    expect(texts(scope({ unassigned: 1, mine: 1 }, { inSheet: true }))).toEqual(['Chưa giao'])
  })

  const COND: FreeCond = {
    match: 'any',
    rows: [
      { field: 'theme', op: 'contains', value: 'Tết' },
      { field: 'has_sales', op: 'yes', value: '' },
      { field: 'deadline', op: 'is_empty', value: '' },
    ],
  }

  it('ends with a chip for each condition, and each drops just its row from the address, the last one the whole filter', () => {
    const chips = filterChips(scope({ due: 'week' }, { free: COND }))
    expect(chips.map((chip) => chip.text)).toEqual(['Hạn: 7 ngày tới', 'Chủ đề chứa Tết', 'Có Sales: Có', 'Hạn để trống'])
    const dropSecond = chips[2]?.clear.cond ?? null
    expect(parseCond(dropSecond)?.rows).toEqual([COND.rows[0], COND.rows[2]])
    expect(parseCond(dropSecond)?.match).toBe('any')
    const one = filterChips(scope({}, { free: { match: 'all', rows: [COND.rows[0] as FreeCond['rows'][number]] } }))
    expect(one[0]?.clear).toEqual({ cond: null })
    expect(condToUrl(COND)).not.toBeNull()
  })
})
