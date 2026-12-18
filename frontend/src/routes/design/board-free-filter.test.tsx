// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockViewport } from '@vet/ui/test-support'
import { choose, listed } from '../../test-support/combobox'
import { options } from '../../test-support/design-board-fixtures'
import { pickDay } from '../../test-support/pickers'
import { condFilter, condFits, condToUrl, describeRow, ConditionBuilder, MAX_ROWS, parseCond, rowComplete, valueChoices, type FreeCond } from './board-free-filter'

const COND: FreeCond = {
  match: 'any',
  rows: [
    { field: 'theme', op: 'contains', value: 'Tết' },
    { field: 'status', op: 'is', value: 'done' },
    { field: 'deadline', op: 'is_empty', value: '' },
  ],
}

beforeEach(() => mockViewport(1440))
afterEach(cleanup)

describe('the free filter in the address', () => {
  it('writes the conditions as one short text and reads them back', () => {
    const text = condToUrl(COND)
    expect(text).toBe('["any",["theme","contains","Tết"],["status","is","done"],["deadline","is_empty"]]')
    expect(parseCond(text)).toEqual(COND)
    expect(condToUrl(null)).toBeNull()
    expect(condToUrl({ match: 'all', rows: [] })).toBeNull()
  })

  it.each([
    ['nothing', null],
    ['an empty text', ''],
    ['text that is no JSON', 'theme'],
    ['an object', '{"match":"all","rows":[]}'],
    ['no condition', '["all"]'],
    ['a join that is neither', '["some",["theme","contains","a"]]'],
    ['a field that is not offered', '["all",["name","is","x"]]'],
    ['a name of Object itself', '["all",["__proto__","is","x"]]'],
    ['an operator the field has not', '["all",["theme","is","x"]]'],
    ['a value that is missing', '["all",["theme","contains"]]'],
    ['a value that is blank', '["all",["theme","contains","  "]]'],
    ['a value that is no text', '["all",["theme","contains",5]]'],
    ['a day that is none', '["all",["deadline","on","2026-13"]]'],
    ['a number that is not whole', '["all",["quantity","eq","1.5"]]'],
    ['a status of nobody', '["all",["status","is",""]]'],
    ['a row that is no list', '["all","theme"]'],
    ['too many rows', JSON.stringify(['all', ...Array.from({ length: MAX_ROWS + 1 }, () => ['theme', 'contains', 'a'])])],
  ])('is no filter for %s', (_name, text) => {
    expect(parseCond(text)).toBeNull()
  })

  it('takes the most rows the server takes', () => {
    const text = JSON.stringify(['all', ...Array.from({ length: MAX_ROWS }, () => ['theme', 'contains', 'a'])])
    expect(parseCond(text)?.rows).toHaveLength(MAX_ROWS)
  })

  it('asks the server with a value only for an operator that takes one', () => {
    expect(condFilter(COND)).toEqual({
      match: 'any',
      rows: [
        { field: 'theme', op: 'contains', value: 'Tết' },
        { field: 'status', op: 'is', value: 'done' },
        { field: 'deadline', op: 'is_empty' },
      ],
    })
    expect(condFilter({ match: 'all', rows: [{ field: 'has_sales', op: 'yes', value: '' }] })).toEqual({ match: 'all', rows: [{ field: 'has_sales', op: 'yes' }] })
  })

  it('knows when a row says all it needs', () => {
    expect(rowComplete({ field: 'theme', op: 'contains', value: '' })).toBe(false)
    expect(rowComplete({ field: 'theme', op: 'is_empty', value: '' })).toBe(true)
    expect(rowComplete({ field: 'deadline', op: 'before', value: '2026-12-10' })).toBe(true)
    expect(rowComplete({ field: 'deadline', op: 'before', value: '10/12/2026' })).toBe(false)
    expect(rowComplete({ field: 'quantity', op: 'gt', value: '12' })).toBe(true)
    expect(rowComplete({ field: 'quantity', op: 'gt', value: '-1' })).toBe(false)
    expect(rowComplete({ field: 'theme', op: 'contains', value: 'x'.repeat(101) })).toBe(false)
  })
})

describe('the words of the conditions', () => {
  it('says a condition as its chip does, with the labels of the lists the board loaded', () => {
    const loaded = options({ products: [{ name: 'MUG', label: 'Mug 11oz' }] })
    expect(describeRow({ field: 'theme', op: 'contains', value: 'Tết' }, loaded)).toBe('Chủ đề chứa Tết')
    expect(describeRow({ field: 'deadline', op: 'is_empty', value: '' }, loaded)).toBe('Hạn để trống')
    expect(describeRow({ field: 'deadline', op: 'before', value: '2026-12-12' }, loaded)).toBe('Hạn trước ngày 12/12/2026')
    expect(describeRow({ field: 'has_sales', op: 'yes', value: '' }, loaded)).toBe('Có Sales: Có')
    expect(describeRow({ field: 'status', op: 'is_not', value: 'done' }, loaded)).toBe('Trạng thái không phải Xong')
    expect(describeRow({ field: 'priority', op: 'is', value: '2' }, loaded)).toBe('Mức ưu tiên là Khẩn')
    expect(describeRow({ field: 'category', op: 'is', value: 'CAT-WRAP' }, loaded)).toBe('Loại thiết kế là Mug wrap')
    expect(describeRow({ field: 'product', op: 'is', value: 'MUG' }, loaded)).toBe('Sản phẩm là MUG · Mug 11oz')
    // A list that has not arrived yet leaves the value as it is.
    expect(describeRow({ field: 'design_store', op: 'is', value: 'E2EDS' }, null)).toBe('Store là E2EDS')
    expect(valueChoices('theme', loaded)).toEqual([])
  })
})

describe('ConditionBuilder', () => {
  const open = (cond: FreeCond | null = null, partner = false) => {
    const onApply = vi.fn()
    render(<ConditionBuilder cond={cond} options={options()} partner={partner} onApply={onApply} />)
    return onApply
  }

  const rowsOf = () => screen.getAllByRole('listitem').filter((entry) => within(entry).queryByRole('combobox', { name: 'Trường' }))

  it('builds conditions of a field, an operator and a value, joined by any, and hands them over', async () => {
    const onChange = open()
    const apply = screen.getByRole('button', { name: 'Áp dụng' }) as HTMLButtonElement
    // A condition with no value is not one yet.
    expect(apply.disabled).toBe(true)
    await userEvent.type(screen.getByRole('textbox', { name: 'Giá trị' }), 'Tết')
    expect(apply.disabled).toBe(false)
    expect(screen.queryByRole('group', { name: 'Cách ghép điều kiện' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm điều kiện' }))
    await choose(rowsOf()[1] as HTMLElement, 'Trường', 'Trạng thái')
    expect(apply.disabled).toBe(true)
    await choose(rowsOf()[1] as HTMLElement, 'Giá trị', 'Xong')
    await userEvent.click(screen.getByRole('button', { name: 'Bất kỳ điều kiện' }))
    await userEvent.click(apply)
    expect(onChange).toHaveBeenCalledWith({
      match: 'any',
      rows: [
        { field: 'theme', op: 'contains', value: 'Tết' },
        { field: 'status', op: 'is', value: 'done' },
      ],
    })
  })

  it('offers each field its own operators and the control of its value', async () => {
    open()
    const operators = () => listed(null, 'Điều kiện')
    expect(await operators()).toEqual(['chứa', 'không chứa', 'để trống', 'không để trống'])
    await choose(null, 'Trường', 'SKU')
    expect(await operators()).toEqual(['bắt đầu bằng', 'chứa'])
    await choose(null, 'Trường', 'Hạn')
    expect(await operators()).toEqual(['trước ngày', 'sau ngày', 'vào ngày', 'để trống', 'không để trống'])
    // A day is taken from the calendar of the board, not from the browser's own date input.
    expect(screen.getByRole('button', { name: /^Ngày/ }).getAttribute('type')).toBe('button')
    expect(document.querySelector('input[type="date"]')).toBeNull()
    await choose(null, 'Điều kiện', 'để trống')
    expect(screen.queryByRole('button', { name: /^Ngày/ })).toBeNull()
    await choose(null, 'Trường', 'Số lượng')
    expect(await operators()).toEqual(['bằng', 'lớn hơn', 'nhỏ hơn'])
    expect(screen.getByRole('spinbutton', { name: 'Giá trị' })).toBeTruthy()
    await choose(null, 'Trường', 'Có Sales')
    expect(await operators()).toEqual(['Có', 'Không'])
    expect(screen.queryByRole('textbox', { name: 'Giá trị' })).toBeNull()
    expect((screen.getByRole('button', { name: 'Áp dụng' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('hands over a day taken from the calendar, and shows it again when the filter reopens', async () => {
    const onChange = open()
    await choose(null, 'Trường', 'Ngày tạo')
    expect(screen.getByRole('button', { name: /^Ngày/ }).textContent).toBe('Chọn ngày')
    await pickDay('Ngày', '2026-12-10')
    // The button names the day as the other dates of the board do.
    expect(screen.getByRole('button', { name: /^Ngày/ }).textContent).toBe('T5 10/12/2026')
    await userEvent.click(screen.getByRole('button', { name: 'Áp dụng' }))
    expect(onChange).toHaveBeenCalledWith({ match: 'all', rows: [{ field: 'requested_at', op: 'before', value: '2026-12-10' }] })
    cleanup()
    open({ match: 'all', rows: [{ field: 'requested_at', op: 'before', value: '2026-12-10' }] })
    expect(screen.getByRole('button', { name: /^Ngày/ }).textContent).toBe('T5 10/12/2026')
  })

  it('clears a filter date without applying an empty condition and lets a day be chosen again', async () => {
    const onApply = open({ match: 'all', rows: [{ field: 'deadline', op: 'on', value: '2026-12-10' }] })
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ ngày' }))
    expect((screen.getByRole('button', { name: 'Áp dụng' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('button', { name: /^Ngày/ }).textContent).toBe('Chọn ngày')
    expect(onApply).not.toHaveBeenCalled()
    await pickDay('Ngày', '2026-12-11')
    await userEvent.click(screen.getByRole('button', { name: 'Áp dụng' }))
    expect(onApply).toHaveBeenCalledWith({ match: 'all', rows: [{ field: 'deadline', op: 'on', value: '2026-12-11' }] })
  })

  it('lists the values of a pick field in a box that is searched by typing, as the other filters of the board are', async () => {
    open({ match: 'all', rows: [{ field: 'status', op: 'is', value: '' }] })
    expect(document.querySelector('select')).toBeNull()
    expect(await listed(null, 'Giá trị')).toContain('Đang thiết kế')
    await userEvent.click(screen.getByRole('combobox', { name: 'Giá trị' }))
    await userEvent.keyboard('xong')
    expect(within(await screen.findByRole('listbox')).getAllByRole('option').map((entry) => entry.textContent)).toEqual(['Xong'])
    await userEvent.keyboard('zzz')
    expect(await screen.findByText('Không có giá trị khớp.')).toBeTruthy()
  })

  it('starts from what is applied, drops a row, and clears them all', async () => {
    const onChange = open(COND)
    expect(screen.getAllByRole('combobox', { name: 'Trường' })).toHaveLength(3)
    expect(screen.getByRole('button', { name: 'Bất kỳ điều kiện' }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ điều kiện 3' }))
    await userEvent.click(screen.getByRole('button', { name: 'Áp dụng' }))
    expect(onChange).toHaveBeenLastCalledWith({ match: 'any', rows: COND.rows.slice(0, 2) })
    await userEvent.click(screen.getByRole('button', { name: 'Xoá' }))
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('takes no more conditions than the server does', async () => {
    open(COND)
    for (let at = 3; at < MAX_ROWS; at += 1) await userEvent.click(screen.getByRole('button', { name: 'Thêm điều kiện' }))
    expect(screen.getAllByRole('combobox', { name: 'Trường' })).toHaveLength(MAX_ROWS)
    expect((screen.getByRole('button', { name: 'Thêm điều kiện' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('offers the requester to staff and not to a design partner', async () => {
    open()
    expect(await listed(null, 'Trường')).toContain('Người yêu cầu')
    cleanup()
    open(null, true)
    const names = await listed(null, 'Trường')
    expect(names).not.toContain('Người yêu cầu')
    expect(names).toContain('Designer')
  })
})

describe('condFits', () => {
  it('takes only conditions a saved view can store', () => {
    const row = (value: string) => ({ field: 'theme', op: 'contains', value })
    expect(condFits({ match: 'all', rows: [row('Tết'), row('Giáng sinh')] })).toBe(true)
    // Four rows of 100 plain characters pass the 500 characters of a saved value.
    expect(condFits({ match: 'any', rows: Array.from({ length: 4 }, () => row('a'.repeat(100))) })).toBe(false)
    // Accented text grows once encoded: under 500 characters, over what the saved address takes.
    expect(condFits({ match: 'any', rows: Array.from({ length: 3 }, () => row('Giáng sinh mèo đẹp '.repeat(4))) })).toBe(false)
  })
})
