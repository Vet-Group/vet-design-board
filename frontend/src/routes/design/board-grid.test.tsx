// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, todayInVietnam } from '@vet/ui'
import { mockViewport } from '@vet/ui/test-support'
import { DESIGNER, OTHER_DESIGNER, options, row } from '../../test-support/design-board-fixtures'
import { ROW, VIEWPORT, mockListSizes } from '../../test-support/list-sizes'
import { pickDayIn } from '../../test-support/pickers'
import type { DesignGrid } from '../../lib/design-board-api'
import type { DesignGridLock, DesignGridTotals, DesignTaskRow } from '../../types/design-board'
import { BoardGrid, type GridGroup, type GridSetup } from './board-grid'
import { describeChange, type GridChange, type GridEdit } from './board-grid-edit'

/** The name of a day on the calendar. */
const spoken = (day: string): string => `Ngày ${Number(day.slice(8))} tháng ${Number(day.slice(5, 7))} năm ${day.slice(0, 4)}`

let restoreSizes = () => {}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  restoreSizes()
})
beforeEach(() => {
  mockViewport(1440)
  window.localStorage.clear()
  restoreSizes = mockListSizes()
})

const ROWS: DesignTaskRow[] = [
  row({ name: 'DT-1', sku: 'MUG-A1', status: 'done', designer: DESIGNER, designer_name: 'Designer One', rounds_count: 2, points: 3, sales: 4, has_sales: 1 }),
  row({ name: 'DT-2', sku: 'MUG-B2', status: 'todo', rounds_count: 0, priority: 2 }),
  row({ name: 'DT-3', sku: 'MUG-C3', status: 'done', designer: OTHER_DESIGNER, designer_name: 'Designer Two', rounds_count: 1, points: 1.5 }),
]

const NO_SETUP: GridSetup = { cols: null, csize: null, rowh: null }

const keyOf = (group: GridGroup | null, row: DesignTaskRow): string => (group === null ? '' : String(row[group] ?? ''))

/** What the server answers for `rows` (all the rows the filters match, in the order it sorts them), as far as `loaded` reads of them. */
function serve(rows: DesignTaskRow[], group: GridGroup | null, withSales: boolean, extra: { total?: number; truncated?: boolean; loaded?: number }): Pick<DesignGrid, 'totals' | 'rows'> {
  const done = (found: DesignTaskRow[]) => found.reduce((all, one) => all + (one.status === 'done' ? (one.points ?? 0) : 0), 0)
  const label = group === 'designer' ? 'designer_name' : group === 'category' ? 'category_name' : null
  const keys = [...new Set(rows.map((one) => keyOf(group, one)))]
  const sums: DesignGridTotals['sums'] = { rounds_count: rows.reduce((all, one) => all + one.rounds_count, 0), points: done(rows) }
  // A SKU that several tasks share counts its orders once.
  if (withSales) sums.sales = [...new Map(rows.map((one) => [one.sku ?? one.name, one])).values()].reduce((all, one) => all + (one.sales ?? 0), 0)
  return {
    totals: {
      total: extra.total ?? rows.length,
      truncated: extra.truncated,
      sums,
      groups: group === null ? null : keys.map((key) => ({ key, label: (label && rows.find((one) => keyOf(group, one) === key)?.[label]) || null, count: rows.filter((one) => keyOf(group, one) === key).length, points: done(rows.filter((one) => keyOf(group, one) === key)) })),
    },
    rows: Object.fromEntries(keys.map((key) => [key, rows.filter((one) => keyOf(group, one) === key).slice(0, extra.loaded)])),
  }
}

/** The grid under a page that keeps its sort and setup in the address, as `board` does. */
function Page({ props, served, sort, setup, onSortChange, onSetupChange }: { props: Omit<Parameters<typeof BoardGrid>[0], 'grid' | 'sort' | 'setup' | 'onSort' | 'onSetup'>; served: DesignGrid; sort: string; setup: GridSetup; onSortChange: (sort: string) => void; onSetupChange: (setup: GridSetup) => void }) {
  const [address, setAddress] = useState({ sort, setup })
  return (
    <BoardGrid
      {...props}
      grid={served}
      sort={address.sort}
      setup={address.setup}
      onSort={(next) => {
        onSortChange(next)
        setAddress((now) => ({ ...now, sort: next }))
      }}
      onSetup={(next) => {
        onSetupChange(next)
        setAddress((now) => ({ ...now, setup: next }))
      }}
    />
  )
}

function renderGrid(extra: { rows?: DesignTaskRow[] | null; total?: number; truncated?: boolean; loaded?: number; done?: string[]; failed?: DesignGrid['failed']; loading?: string[]; group?: GridGroup | null; withSales?: boolean; user?: string; sort?: string; setup?: GridSetup } = {}) {
  const onOpen = vi.fn()
  const onGroup = vi.fn()
  const onSort = vi.fn<(sort: string) => void>()
  const onSetup = vi.fn<(setup: GridSetup) => void>()
  const save = vi.fn<GridEdit['save']>(() => Promise.resolve())
  const reload = vi.fn()
  const more = vi.fn<(key: string) => void>()
  const withSales = extra.withSales ?? true
  const group = extra.group ?? null
  // The rereads asked and answered: a save the grid shows stays until a read asked after it came (`DesignGrid.fresh`).
  const tree = (rows: DesignTaskRow[] | null, fresh = 0) => (
    <Page
      served={{ ...(rows === null ? { totals: null, rows: {} } : serve(rows, group, withSales, extra)), loading: new Set(extra.loading ?? []), failed: extra.failed ?? {}, done: new Set(extra.done ?? []), error: null, offline: false, reload: vi.fn(), more, asked: () => 1, fresh }}
      props={{
        user: extra.user ?? 'seller@example.test',
        options: options(),
        withSales,
        group,
        empty: <p>Không có task</p>,
        edit: { save, reload },
        onGroup,
        onOpen,
      }}
      sort={extra.sort ?? ''}
      setup={extra.setup ?? NO_SETUP}
      onSortChange={onSort}
      onSetupChange={onSetup}
    />
  )
  const view = render(tree(extra.rows === undefined ? ROWS : extra.rows))
  // The same grid with other rows, as when the rows were read again.
  const again = (rows: DesignTaskRow[], fresh = 0) => view.rerender(tree(rows, fresh))
  return { ...view, onOpen, onGroup, onSort, onSetup, more, save, reload, again }
}

const grid = () => screen.getByRole('grid', { name: 'Lưới task thiết kế' })
const headers = () => within(grid()).getAllByRole('columnheader').map((cell) => cell.textContent)
/** The bottom bar's cell under the column `header`. */
const footer = (header: string) => {
  const at = headers().indexOf(header)
  const cells = (within(grid()).getAllByRole('row').at(-1) as HTMLElement).querySelectorAll('td')
  return cells[at]?.textContent ?? null
}
const skus = () => within(grid()).getAllByRole('button').map((button) => button.textContent).filter((text) => text?.startsWith('MUG-'))
/** The cell of the column `col` (`#`: the button over the row number) in the row of the task `sku`. */
const cellOf = (sku: string, col: string) => (within(grid()).getByRole('button', { name: sku }).closest('tr') as HTMLElement).querySelector(`[data-cell="${col}"]`) as HTMLElement
/** The task and the column of the cell that holds the focus. */
const focused = () => {
  const at = document.activeElement as HTMLElement
  const task = at.closest<HTMLElement>('tr[data-row]')?.dataset.row
  return task === undefined ? null : [task, at.dataset.cell]
}
/** Every edit in place the server may allow. */
const EVERY_EDIT = { priority: true, assign: true, update: true, category: true, theme: true, quantity: true, deadline: true }

describe('BoardGrid', () => {
  it('fits the store, type, theme, designer, status and deadline beside the SKU in the 1,116px a 1400px window leaves, so "Hạn" is not cut', () => {
    renderGrid({ setup: { cols: ['sku', 'design_store', 'category', 'theme', 'designer', 'status', 'deadline'], csize: null, rowh: null } })
    const widths = [...grid().querySelectorAll('col')].map((col) => Number.parseInt((col as HTMLElement).style.width, 10))
    expect(widths).toHaveLength(8)
    // The window less the sidebar (236px) and the page's padding on both sides.
    expect(widths.reduce((sum, width) => sum + width, 0)).toBeLessThanOrEqual(1400 - 236 - 48)
    expect(headers()).toContain('Hạn')
  })

  it('clips a long designer name inside its cell, with the avatar before it', () => {
    renderGrid({ rows: [row({ name: 'DT-1', sku: 'MUG-A1', designer: DESIGNER, designer_name: 'A designer with a very long name that cannot fit its cell' })] })
    const name = within(grid()).getByText('A designer with a very long name that cannot fit its cell')
    expect(name.className).toContain('truncate')
    // A block that stops at its cell's edge: an inline box would be as wide as the whole name.
    expect(name.parentElement?.className).toContain('max-w-full')
    expect(name.parentElement?.className).not.toContain('inline-flex')
  })

  it('numbers the rows, shows the columns a Lark user saw first, and totals the rows, rounds, sales and points of done tasks', () => {
    renderGrid()
    expect(headers()).toEqual(['#Số thứ tự', 'SKU', 'Chủ đề', 'Trạng thái', 'Designer', 'Hạn', 'Ưu tiên', 'Store', 'Loại thiết kế', 'Lần gửi', 'Sales', 'Điểm'])
    expect(footer('SKU')).toBe('3 task')
    expect(footer('Lần gửi')).toBe('Tổng 3')
    expect(footer('Sales')).toBe('Tổng 4')
    expect(footer('Điểm')).toBe('Tổng 4,5')
    expect(footer('Chủ đề')).toBe('')
    expect(screen.queryByText(/Lưới hiện/)).toBeNull()
  })

  it('says how many of the rows are read, adds up all of them, and reads the next page from the button', async () => {
    const { more } = renderGrid({ total: 812 })
    expect(footer('SKU')).toBe('812 task')
    expect(screen.getByText('Đang hiện 3/812')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Xem thêm' }))
    expect(more).toHaveBeenCalledWith('')
  })

  it('draws the shape of the first rows while they are on their way, not a count of none', () => {
    renderGrid({ total: 7, loaded: 0, loading: [''] })
    expect(footer('SKU')).toBe('7 task')
    const waiting = screen.getByRole('status', { name: 'Đang tải dòng' })
    expect(waiting.getAttribute('aria-busy')).toBe('true')
    expect(waiting.children).toHaveLength(6)
    expect(screen.queryByText(/Đang hiện/)).toBeNull()
    expect(skus()).toEqual([])
  })

  it('opens a task from its SKU and from the button over its row number, never from a click elsewhere on its row or on a sort button', async () => {
    const { onOpen } = renderGrid()
    await userEvent.click(within(grid()).getAllByText('Mug wrap')[1] as HTMLElement)
    expect(onOpen).not.toHaveBeenCalled()
    await userEvent.click(within(grid()).getByRole('button', { name: 'MUG-C3' }))
    expect(onOpen).toHaveBeenLastCalledWith('DT-3', ['DT-1', 'DT-2', 'DT-3'])
    await userEvent.click(within(grid()).getByRole('button', { name: 'Mở task MUG-B2' }))
    expect(onOpen).toHaveBeenLastCalledWith('DT-2', ['DT-1', 'DT-2', 'DT-3'])
    expect(onOpen).toHaveBeenCalledTimes(2)
    await userEvent.click(within(grid()).getByRole('button', { name: 'SKU' }))
    expect(onOpen).toHaveBeenCalledTimes(2)
  })

  it('on a phone opens a task from a tap anywhere on its row, and edits nothing in place', async () => {
    mockViewport(390)
    const { onOpen } = renderGrid({ rows: [row({ name: 'DT-9', sku: 'MUG-Z9', status: 'todo', editable: EVERY_EDIT })] })
    expect(cellOf('MUG-Z9', 'priority').getAttribute('aria-readonly')).toBeNull()
    await userEvent.click(cellOf('MUG-Z9', 'priority'))
    expect(onOpen).toHaveBeenCalledWith('DT-9', ['DT-9'])
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('draws the rows in the order the server gave, and hands the sort a header asks for to the address', async () => {
    const { onSort } = renderGrid({ sort: 'points desc' })
    const points = () => within(grid()).getByRole('columnheader', { name: /Điểm/ })
    expect(points().getAttribute('aria-sort')).toBe('descending')
    expect(skus()).toEqual(['MUG-A1', 'MUG-B2', 'MUG-C3'])
    await userEvent.click(within(points()).getByRole('button'))
    expect(onSort).toHaveBeenLastCalledWith('points asc')
    expect(points().getAttribute('aria-sort')).toBe('ascending')
    await userEvent.click(within(points()).getByRole('button'))
    expect(onSort).toHaveBeenLastCalledWith('')
    expect(points().getAttribute('aria-sort')).toBeNull()
    expect(skus()).toEqual(['MUG-A1', 'MUG-B2', 'MUG-C3'])
  })

  it('sorts from the toolbar the way a header does: a new field starts its own way, the list stays open for the direction', async () => {
    const { onSort } = renderGrid()
    // An open menu hides the rest of the page from the accessibility tree.
    const sortButton = () => screen.getByRole('button', { name: /^Sắp xếp/, hidden: true })
    expect(sortButton().textContent).toBe('Sắp xếp')
    await userEvent.click(sortButton())
    // Points start high first, as a click on their header does; the list stays open to pick the direction.
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Điểm' }))
    expect(onSort).toHaveBeenLastCalledWith('points desc')
    expect(sortButton().textContent).toBe('Sắp xếp: Điểm ↓')
    expect(screen.getByRole('menuitemradio', { name: 'Điểm' }).getAttribute('aria-checked')).toBe('true')
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Tăng dần' }))
    expect(onSort).toHaveBeenLastCalledWith('points asc')
    // The direction closes the list. The same field again keeps the direction picked; another starts its own way.
    expect(screen.queryByRole('menu')).toBeNull()
    await userEvent.click(sortButton())
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Điểm' }))
    expect(onSort).toHaveBeenLastCalledWith('points asc')
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Ưu tiên' }))
    expect(onSort).toHaveBeenLastCalledWith('priority desc')
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Mặc định' }))
    expect(onSort).toHaveBeenLastCalledWith('')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('offers no sales to sort by for a partner, even when their address names it', async () => {
    renderGrid({ withSales: false, sort: 'sales desc' })
    expect(screen.getByRole('button', { name: /^Sắp xếp/ }).textContent).toBe('Sắp xếp')
    await userEvent.click(screen.getByRole('button', { name: /^Sắp xếp/ }))
    expect(screen.queryByRole('menuitemradio', { name: 'Sales' })).toBeNull()
  })

  it('says "Cần sửa" for an order task done with a fix asked of it, and "Xong" for a plain done one', () => {
    renderGrid({ rows: [row({ name: 'DT-1', sku: 'TEE-1', work_type: 'order', status: 'done', fix_requested: 1 }), row({ name: 'DT-2', sku: 'TEE-2', work_type: 'order', status: 'done', fix_requested: 0 })] })
    expect(screen.getAllByText('Cần sửa')).toHaveLength(1)
    expect(screen.getAllByText('Xong')).toHaveLength(1)
  })

  it('groups by status in the order of the board, nobody first by designer, with counts, and folds a group or all of them', async () => {
    const { unmount } = renderGrid({ group: 'status' })
    const groups = () => within(grid()).getAllByRole('button', { expanded: true }).map((button) => button.textContent)
    expect(groups()).toEqual(['Chờ làm1, 1 task', 'Xong2, 2 task· 4,5 điểm, 4,5 điểm đã xong'])
    await userEvent.click(within(grid()).getByRole('button', { name: /Xong/, expanded: true }))
    expect(skus()).toEqual(['MUG-B2'])
    await userEvent.click(screen.getByRole('button', { name: 'Thu hết nhóm' }))
    expect(skus()).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Mở hết nhóm' }))
    expect(skus()).toHaveLength(3)
    unmount()
    renderGrid({ group: 'designer' })
    expect(within(grid()).getAllByRole('button', { expanded: true }).map((button) => button.textContent)).toEqual(['Chưa giao1, 1 task', 'DODesigner One1, 1 task· 3 điểm, 3 điểm đã xong', 'DTDesigner Two1, 1 task· 1,5 điểm, 1,5 điểm đã xong'])
  })

  it('adds up the points of the done tasks in each group header, only when grouped and when there are some', () => {
    const { unmount } = renderGrid({ group: 'status' })
    expect(within(grid()).getByRole('button', { name: /^Xong/ }).textContent).toContain('4,5 điểm')
    // A group with no done task with points says nothing of points.
    expect(within(grid()).getByRole('button', { name: /^Chờ làm/ }).textContent).not.toContain('điểm')
    unmount()
    renderGrid()
    expect(within(grid()).queryByRole('button', { expanded: true })).toBeNull()
    expect(grid().textContent).not.toContain('điểm đã xong')
  })

  it('shows no notice when the sorted read is cut: the bar counts every task and marks the orders as of the first rows', () => {
    renderGrid({ total: 9000, truncated: true, setup: { cols: ['sku', 'rounds_count', 'sales'], csize: null, rowh: null } })
    expect(screen.queryByText(/Có quá nhiều task/)).toBeNull()
    expect(footer('SKU')).toBe('9.000 task')
    // The server adds the rounds up over every task, the orders over the rows it read.
    expect(footer('Lần gửi')).toMatch(/^Tổng \d+$/)
    expect(footer('Sales')).toMatch(/^Tổng \d+ \(Cộng đơn của 5\.000 task đầu: task trên bảng trước, rồi theo hạn\)$/)
    expect(grid().getAttribute('aria-rowcount')).toBe('9002')
  })

  it('says that the groups of a cut read count only its first rows, while the bar adds up every task', () => {
    const note = /Mỗi nhóm chỉ đếm và cộng điểm trên 5\.000 task đầu/
    const { unmount } = renderGrid({ total: 9000, truncated: true, group: 'status' })
    expect(screen.getByText(note)).toBeTruthy()
    unmount()
    renderGrid({ total: 9000, truncated: true })
    expect(screen.queryByText(note)).toBeNull()
  })

  it('says the read of a group is at its end, whatever the totals count, and offers no more of it', async () => {
    renderGrid({ total: 812, done: [''] })
    expect(screen.queryByText(/Đang hiện/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull()
  })

  it('tells the count of the rows read to a screen reader, and why a page did not come as an alert', () => {
    renderGrid({ total: 812, failed: { '': { kind: 'server', title: 'Máy chủ lỗi' } as never } })
    expect(screen.getByRole('status').textContent).toBe('Đang hiện 3/812')
    expect(screen.getByRole('alert').textContent).toBe('Máy chủ lỗi')
  })

  it('says each group has more rows than are read, reads them group by group, and none for a folded group', async () => {
    const { more } = renderGrid({ group: 'status', loaded: 1 })
    expect(within(grid()).getByRole('button', { name: /^Xong/ }).textContent).toContain('2')
    // "Xong" holds two tasks and one is read; "Chờ làm" is read whole.
    expect(screen.getAllByText(/Đang hiện/).map((entry) => entry.textContent)).toEqual(['Đang hiện 1/2'])
    await userEvent.click(screen.getByRole('button', { name: 'Xem thêm' }))
    expect(more).toHaveBeenCalledWith('done')
    await userEvent.click(within(grid()).getByRole('button', { name: /^Xong/ }))
    expect(screen.queryByText(/Đang hiện/)).toBeNull()
  })

  it('walks the cells with the arrow keys, Home and End in a row and Ctrl+Home and Ctrl+End across rows, opens the task on Space, and leaves group headers out', async () => {
    const { onOpen } = renderGrid({ group: 'status' })
    const stops = () => Array.from(grid().querySelectorAll<HTMLElement>('[data-cell]')).filter((entry) => entry.tabIndex === 0)
    // One stop for the Tab key: the SKU of the first row.
    expect(stops()).toEqual([cellOf('MUG-B2', 'sku')])
    cellOf('MUG-B2', 'sku').focus()
    await userEvent.keyboard('{ArrowDown}')
    // Past the group header, which holds no row of its own.
    expect(focused()).toEqual(['DT-1', 'sku'])
    expect(stops()).toEqual([cellOf('MUG-A1', 'sku')])
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    expect(focused()).toEqual(['DT-1', 'status'])
    await userEvent.keyboard('{Home}')
    expect(focused()).toEqual(['DT-1', '#'])
    await userEvent.keyboard('{End}')
    expect(focused()?.[1]).toBe('points')
    await userEvent.keyboard('{Control>}{End}{/Control}')
    expect(focused()).toEqual(['DT-3', 'points'])
    await userEvent.keyboard('{Control>}{Home}{/Control}{ArrowUp}')
    expect(focused()).toEqual(['DT-2', 'points'])
    await userEvent.keyboard(' ')
    expect(onOpen).toHaveBeenLastCalledWith('DT-2', ['DT-2', 'DT-1', 'DT-3'])
    // Enter on a cell that never edits opens the task too.
    await userEvent.keyboard('{Enter}')
    expect(onOpen).toHaveBeenCalledTimes(2)
  })

  it('leaves Enter on the button of a row to the button, and drops a folded group from the keyboard', async () => {
    const { onOpen } = renderGrid({ group: 'status' })
    await userEvent.click(within(grid()).getByRole('button', { name: /^Chờ làm/ }))
    const rows = () => within(grid()).getAllByRole('row').filter((entry) => entry.dataset.row)
    expect(rows()).toHaveLength(2)
    within(grid()).getByRole('button', { name: 'Mở task MUG-A1' }).focus()
    await userEvent.keyboard('{Enter}')
    // The button opens its task once; the grid did not open it a second time.
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('reads a broken or tampered saved grid as the grid it first comes as, and never hides SKU', () => {
    window.localStorage.setItem('vet.design.grid:seller@example.test', '{not json')
    const { unmount } = renderGrid()
    expect(headers().slice(1, 3)).toEqual(['SKU', 'Chủ đề'])
    unmount()
    window.localStorage.setItem('vet.design.grid:seller@example.test', JSON.stringify({ hidden: ['sku', 'theme'], order: ['status', 'sku'], sizes: { sku: 'wide', status: -5 }, height: 'toString' }))
    renderGrid()
    expect(headers().slice(1, 3)).toEqual(['SKU', 'Trạng thái'])
    expect(screen.getByRole('button', { name: /^Cao hàng/ }).textContent).toBe('Cao hàng: vừa')
  })

  it('hands the chosen group to the address', async () => {
    const { onGroup } = renderGrid()
    await userEvent.click(screen.getByRole('button', { name: /^Nhóm/ }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Designer' }))
    expect(onGroup).toHaveBeenCalledWith('designer')
  })

  it('asks the address first for a first click: down for a column that counts, and reads a sort the list wrote', async () => {
    const { onSort, unmount } = renderGrid()
    await userEvent.click(within(within(grid()).getByRole('columnheader', { name: /Điểm/ })).getByRole('button'))
    expect(onSort).toHaveBeenLastCalledWith('points desc')
    unmount()
    // The list's own sorts are columns of the grid; a name that is none, or no direction, still reads.
    renderGrid({ sort: 'priority' })
    expect(within(grid()).getByRole('columnheader', { name: /Ưu tiên/ }).getAttribute('aria-sort')).toBe('ascending')
    cleanup()
    renderGrid({ sort: 'nowhere desc' })
    expect(within(grid()).getAllByRole('columnheader').filter((cell) => cell.getAttribute('aria-sort'))).toHaveLength(0)
  })

  it('shows when a task entered its status as a column that waits in "Cột", empty for a task that has no such time', () => {
    const rows = [
      row({ name: 'DT-1', sku: 'MUG-1', status_since: '2026-12-03 09:30:00' }),
      row({ name: 'DT-2', sku: 'MUG-2', status_since: null }),
    ]
    renderGrid({ rows })
    expect(headers()).not.toContain('Lần cập nhật cuối')
    cleanup()
    renderGrid({ rows, setup: { cols: ['sku', 'status_since'], csize: null, rowh: null }, sort: 'status_since asc' })
    expect(headers().slice(1)).toEqual(['SKU', 'Lần cập nhật cuối'])
    const cells = within(grid()).getAllByRole('row').filter((entry) => entry.dataset.row).map((entry) => entry.textContent)
    expect(cells[0]).toContain('03/12/2026 09:30')
    expect(cells[1]).toContain('—')
    expect(within(grid()).getByRole('columnheader', { name: /Lần cập nhật cuối/ }).getAttribute('aria-sort')).toBe('ascending')
  })

  it('writes the setup it draws to the address, and draws the setup an address names before the person\'s own', async () => {
    const { onSetup, unmount } = renderGrid()
    // An address with none gets the grid as it first comes.
    expect(onSetup).toHaveBeenCalledTimes(1)
    expect(onSetup.mock.calls[0]?.[0]).toEqual({ cols: ['sku', 'theme', 'status', 'designer', 'deadline', 'priority', 'design_store', 'category', 'rounds_count', 'sales', 'points'], csize: null, rowh: null })
    await userEvent.click(screen.getByRole('button', { name: /^Cao hàng/ }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'cao' }))
    expect(onSetup).toHaveBeenLastCalledWith(expect.objectContaining({ rowh: 'tall' }))
    await userEvent.click(screen.getByRole('button', { name: /^Cột/ }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Cột của lưới' })).getByRole('checkbox', { name: 'Chủ đề' }))
    expect(onSetup.mock.lastCall?.[0].cols).not.toContain('theme')
    expect(onSetup.mock.lastCall?.[0].rowh).toBe('tall')
    unmount()
    // The person's own choices on this browser (tall rows, no theme) stand when the address has none; an address that has one wins.
    renderGrid({ setup: { cols: ['sku', 'rounds_count', 'status'], csize: ['status:200', 'theme:300', 'nowhere:50', 'sku:wide'], rowh: 'short' } })
    expect(headers().slice(1)).toEqual(['SKU', 'Lần gửi', 'Trạng thái'])
    expect(screen.getByRole('button', { name: /^Cao hàng/ }).textContent).toBe('Cao hàng: thấp')
    expect(grid().querySelectorAll('col')[3]?.style.width).toBe('200px')
  })

  it('writes the widths of the shown columns to the address, and puts the setup back to the first one', async () => {
    const { onSetup } = renderGrid({ setup: { cols: ['sku', 'status'], csize: ['status:200'], rowh: 'extra' } })
    await userEvent.click(screen.getByRole('button', { name: /^Cột/ }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Cột của lưới' })).getByRole('checkbox', { name: 'Hạn' }))
    expect(onSetup).toHaveBeenLastCalledWith({ cols: ['sku', 'status', 'deadline'], csize: ['status:200'], rowh: 'extra' })
    await userEvent.click(screen.getByRole('button', { name: 'Về mặc định' }))
    expect(onSetup.mock.lastCall?.[0].cols).toHaveLength(11)
    expect(onSetup.mock.lastCall?.[0]).toMatchObject({ csize: null, rowh: null })
  })

  it('writes only the widths that differ from the default, and draws the person\'s own widths for an address with columns and no widths', async () => {
    const { onSetup, unmount } = renderGrid({ setup: { cols: ['sku', 'status', 'deadline'], csize: ['status:200'], rowh: null } })
    const bar = grid().querySelectorAll('col')
    expect(bar[2]?.style.width).toBe('200px')
    await userEvent.click(screen.getByRole('button', { name: /^Cột/ }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Cột của lưới' })).getByRole('checkbox', { name: 'Hạn' }))
    // The width of the status column is the only one that was changed: SKU and the deadline keep theirs, which the address does not carry.
    expect(onSetup.mock.lastCall?.[0].csize).toEqual(['status:200'])
    unmount()
    // The person's own width (kept on this browser) shows for the columns an address with no widths lists.
    window.localStorage.setItem('vet.design.grid:seller@example.test', JSON.stringify({ sizes: { status: 200 } }))
    renderGrid({ setup: { cols: ['sku', 'status'], csize: null, rowh: null } })
    expect(grid().querySelectorAll('col')[2]?.style.width).toBe('200px')
  })

  it('resizes a column from the keyboard on the handle at its edge, by 16px within 60-600, and keeps the width as a drag does', async () => {
    const { onSetup } = renderGrid({ setup: { cols: ['sku', 'status'], csize: ['status:200'], rowh: null } })
    const handle = screen.getByRole('separator', { name: 'Độ rộng cột Trạng thái' })
    expect(handle.getAttribute('aria-orientation')).toBe('vertical')
    expect(handle.getAttribute('aria-valuenow')).toBe('200')
    expect([handle.getAttribute('aria-valuemin'), handle.getAttribute('aria-valuemax')]).toEqual(['60', '600'])
    handle.focus()
    expect(document.activeElement).toBe(handle)
    await userEvent.keyboard('{ArrowRight}')
    expect(handle.getAttribute('aria-valuenow')).toBe('216')
    expect(grid().querySelectorAll('col')[2]?.style.width).toBe('216px')
    expect(onSetup.mock.lastCall?.[0].csize).toEqual(['status:216'])
    expect(JSON.parse(window.localStorage.getItem('vet.design.grid:seller@example.test') ?? '{}').sizes.status).toBe(216)
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(handle.getAttribute('aria-valuenow')).toBe('184')
    // Held at the ends of the range.
    for (let press = 0; press < 40; press += 1) await userEvent.keyboard('{ArrowRight}')
    expect(handle.getAttribute('aria-valuenow')).toBe('600')
    for (let press = 0; press < 40; press += 1) await userEvent.keyboard('{ArrowLeft}')
    expect(handle.getAttribute('aria-valuenow')).toBe('60')
    // Other keys leave the width alone.
    await userEvent.keyboard('{ArrowDown}x')
    expect(handle.getAttribute('aria-valuenow')).toBe('60')
  })

  it('hides, shows and moves columns, keeps the choice for the next visit of this person, and puts it back', async () => {
    const { unmount } = renderGrid()
    await userEvent.click(screen.getByRole('button', { name: /^Cột/ }))
    const menu = screen.getByRole('dialog', { name: 'Cột của lưới' })
    await userEvent.click(within(menu).getByRole('checkbox', { name: 'Chủ đề' }))
    await userEvent.click(within(menu).getByRole('checkbox', { name: 'Sản phẩm' }))
    await userEvent.click(within(menu).getByRole('button', { name: 'Đưa Designer lên' }))
    expect(headers().slice(1, 5)).toEqual(['SKU', 'Designer', 'Trạng thái', 'Hạn'])
    expect(headers()).toContain('Sản phẩm')
    expect(screen.getByRole('button', { name: 'Cột · ẩn 7' })).toBeTruthy()
    unmount()
    renderGrid()
    expect(headers().slice(1, 3)).toEqual(['SKU', 'Designer'])
    expect(headers()).not.toContain('Chủ đề')
    cleanup()
    // Another person on the same browser has the grid as it first comes.
    renderGrid({ user: 'other@example.test' })
    expect(headers().slice(1, 3)).toEqual(['SKU', 'Chủ đề'])
    cleanup()
    renderGrid()
    await userEvent.click(screen.getByRole('button', { name: /^Cột/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Về mặc định' }))
    expect(headers().slice(1, 3)).toEqual(['SKU', 'Chủ đề'])
  })

  it('makes the cover bigger with a taller row', async () => {
    renderGrid({ rows: [row({ cover: 'https://thumb.example.test/c.webp' })] })
    const cover = () => grid().querySelector('img') as HTMLImageElement
    expect(cover().style.width).toBe('40px')
    await userEvent.click(screen.getByRole('button', { name: /^Cao hàng/ }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'rất cao' }))
    expect(cover().style.width).toBe('112px')
  })

  it('shows no sales to a design partner, and their saved order still works', async () => {
    renderGrid({ withSales: false })
    expect(headers()).not.toContain('Sales')
    await userEvent.click(screen.getByRole('button', { name: /^Cột/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Đưa Điểm lên' }))
    expect(headers().at(-1)).toBe('Lần gửi')
  })

  it('waits with a skeleton, and shows the empty state with its tools when nothing matches', () => {
    const { unmount } = renderGrid({ rows: null })
    expect(screen.getByRole('status', { name: 'Đang tải lưới' })).toBeTruthy()
    unmount()
    renderGrid({ rows: [] })
    expect(screen.getByText('Không có task')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Nhóm/ })).toBeTruthy()
  })

  describe('editing in place', () => {
    const popup = (field: string, sku: string) => screen.getByRole('dialog', { name: `Sửa ${field} của ${sku}` })
    const inPopup = (field: string, sku: string) => within(popup(field, sku))
    const tip = () => document.querySelector('[data-grid-tip]')?.textContent ?? null
    /** The reason a locked cell gives to whoever rests the pointer on it. */
    const reasonOf = (cell: HTMLElement) => cell.getAttribute('title')
    /** The reason a screen reader is told for a cell. */
    const spokenOf = (cell: HTMLElement) => document.getElementById(cell.getAttribute('aria-describedby') ?? '')?.textContent ?? null
    /** Whether a cell carries the mark of a cell that edits: a pencil, or a chevron for a field picked from a list. */
    const marked = (cell: HTMLElement) => cell.querySelector('svg.lucide-pencil, svg.lucide-chevron-down') !== null
    const locked = (keys: string[], code: DesignGridLock): Pick<DesignTaskRow, 'editable' | 'locked'> => ({
      editable: { ...EVERY_EDIT, ...Object.fromEntries(keys.map((key) => [key, false])) },
      locked: Object.fromEntries(keys.map((key) => [key, code])),
    })
    const BRIEF = ['update', 'category', 'theme', 'quantity', 'deadline']
    /** A todo task the server lets the person change in every way, unless `extra` says otherwise. */
    const todo = (extra: Partial<DesignTaskRow> = {}) => row({ name: 'DT-9', sku: 'MUG-Z9', status: 'todo', theme: 'Cats', quantity: 2, editable: EVERY_EDIT, ...extra })
    /** A save that answers when the test says. */
    const later = () => {
      let answer: (ok: boolean) => void = () => undefined
      const promise = new Promise<void>((resolve, reject) => {
        answer = (ok) => (ok ? resolve() : reject({ kind: 'server', status: 417, title: 'Không làm được', detail: 'Task đã đổi trạng thái, tải lại để xem.' }))
      })
      return { promise, answer }
    }

    it('edits exactly the cells the server lets the row change, and marks every other cell read only with the reason the server gives', () => {
      renderGrid({
        rows: [
          todo({ name: 'DT-1', sku: 'MUG-A1' }),
          todo({ name: 'DT-2', sku: 'MUG-B2', ...locked(['priority'], 'role') }),
          todo({ name: 'DT-3', sku: 'MUG-C3', status: 'in_progress', ...locked(BRIEF, 'status') }),
          todo({ name: 'DT-4', sku: 'MUG-D4', is_legacy: 1, ...locked(['priority', 'assign', ...BRIEF], 'legacy') }),
          todo({ name: 'DT-5', sku: 'MUG-E5', status: 'done', ...locked(['priority', 'assign', ...BRIEF], 'closed') }),
          todo({ name: 'DT-6', sku: 'MUG-F6', editable: undefined }),
          todo({ name: 'DT-7', sku: 'MUG-G7', ...locked(['assign', ...BRIEF], 'role') }),
        ],
        setup: { cols: ['sku', 'theme', 'status', 'designer', 'deadline', 'priority', 'category', 'quantity'], csize: null, rowh: null },
      })
      const FIELDS = ['priority', 'designer', 'deadline', 'category', 'theme', 'quantity']
      const edits = (sku: string) => FIELDS.map((field) => cellOf(sku, field).getAttribute('aria-readonly') === null)
      expect(edits('MUG-A1')).toEqual([true, true, true, true, true, true])
      expect(edits('MUG-B2')).toEqual([false, true, true, true, true, true])
      expect(edits('MUG-C3')).toEqual([true, true, false, false, false, false])
      expect(edits('MUG-D4')).toEqual([false, false, false, false, false, false])
      expect(edits('MUG-F6')).toEqual([false, false, false, false, false, false])
      // A column that never edits is read only, with nothing to explain.
      expect(cellOf('MUG-A1', 'status').getAttribute('aria-readonly')).toBe('true')
      expect(cellOf('MUG-A1', 'status').hasAttribute('title')).toBe(false)
      expect(cellOf('MUG-A1', 'status').hasAttribute('aria-describedby')).toBe(false)
      // The same words are spoken, in a span a sighted person never sees.
      expect(spokenOf(cellOf('MUG-B2', 'priority'))).toBe(reasonOf(cellOf('MUG-B2', 'priority')))
      expect(document.getElementById(cellOf('MUG-B2', 'priority').getAttribute('aria-describedby') ?? '')?.className).toContain('sr-only')
      expect(reasonOf(cellOf('MUG-B2', 'priority'))).toBe('Chỉ người tạo task, Creative Lead hoặc Ops Lead đổi được mức ưu tiên.')
      expect(reasonOf(cellOf('MUG-C3', 'theme'))).toBe('Task ở trạng thái Đang thiết kế: chỉ đổi được khi Chờ làm hoặc Tạm ngưng.')
      expect(reasonOf(cellOf('MUG-D4', 'designer'))).toBe('Task nhập từ Lark chỉ để xem.')
      // One whose role changes no task (a designer) is not told of stores.
      expect(reasonOf(cellOf('MUG-G7', 'theme'))).toBe('Bạn không có quyền đổi ô này.')
      expect(reasonOf(cellOf('MUG-E5', 'deadline'))).toBe('Task đã xong, không sửa được nữa.')
      // Rows the server said nothing of say nothing.
      expect(cellOf('MUG-F6', 'priority').hasAttribute('title')).toBe(false)
      expect(cellOf('MUG-F6', 'priority').hasAttribute('aria-describedby')).toBe(false)
    })

    it('marks the cells that edit, always and not only on hover, and draws a locked cell as plain text with no lock and no edit cursor', () => {
      renderGrid({
        rows: [todo({ name: 'DT-1', sku: 'MUG-A1' }), todo({ name: 'DT-3', sku: 'MUG-C3', status: 'in_progress', ...locked(BRIEF, 'status') })],
        setup: { cols: ['sku', 'theme', 'status', 'designer', 'deadline', 'priority', 'category', 'quantity'], csize: null, rowh: null },
      })
      for (const field of ['priority', 'designer', 'deadline', 'category', 'theme', 'quantity']) {
        const open = cellOf('MUG-A1', field)
        expect(open.querySelector(['theme', 'quantity'].includes(field) ? 'svg.lucide-pencil' : 'svg.lucide-chevron-down')).not.toBeNull()
        expect(open.className).toContain('cursor-pointer')
      }
      // The status column never edits; the locked cells of an edited row are plain.
      for (const field of ['status', 'theme', 'deadline', 'category', 'quantity']) {
        const plain = cellOf('MUG-C3', field)
        expect(marked(plain)).toBe(false)
        expect(plain.className).not.toMatch(/cursor-/)
      }
      expect(marked(cellOf('MUG-C3', 'priority'))).toBe(true)
      expect(document.querySelector('svg.lucide-lock')).toBeNull()
    })

    it('says nothing on a click, a hover or an arrow key on a locked cell, and gives its reason on its title and, quietly, on Enter or F2', async () => {
      const { save, onOpen } = renderGrid({ rows: [todo({ ...locked(['assign'], 'store') })] })
      const designer = cellOf('MUG-Z9', 'designer')
      const reason = 'Bạn không quản lý store này: chỉ người tạo task hoặc người quản lý store đổi được.'
      expect(designer.getAttribute('title')).toBe(reason)
      fireEvent.pointerOver(designer)
      expect(tip()).toBeNull()
      await userEvent.click(designer)
      await userEvent.dblClick(designer)
      expect(document.activeElement).toBe(designer)
      expect(tip()).toBeNull()
      expect(screen.queryByRole('alert')).toBeNull()
      await userEvent.keyboard('{Enter}')
      expect(tip()).toBe(reason)
      // Moving on clears it.
      await userEvent.keyboard('{ArrowRight}')
      expect(tip()).toBeNull()
      await userEvent.keyboard('{ArrowLeft}{F2}')
      expect(tip()).toBe(reason)
      // Escape takes it down.
      await userEvent.keyboard('{Escape}')
      expect(tip()).toBeNull()
      expect(screen.queryByRole('listbox')).toBeNull()
      expect(onOpen).not.toHaveBeenCalled()
      expect(save).not.toHaveBeenCalled()
    })

    it('takes the reason down on a key that moves nowhere, at the last cell of the row', async () => {
      renderGrid({ rows: [todo({ ...locked(['assign'], 'store') })], setup: { cols: ['sku', 'designer'], csize: null, rowh: null } })
      const designer = cellOf('MUG-Z9', 'designer')
      await userEvent.click(designer)
      await userEvent.keyboard('{Enter}')
      expect(tip()).not.toBeNull()
      await userEvent.keyboard('{ArrowRight}')
      expect(document.activeElement).toBe(designer)
      expect(tip()).toBeNull()
    })

    it('opens the list of a picked field on one click and saves a pick at once, showing it before the server answers', async () => {
      const { save, onOpen } = renderGrid({ rows: [todo({ priority: 0 })] })
      const answer = later()
      save.mockReturnValueOnce(answer.promise)
      await userEvent.click(cellOf('MUG-Z9', 'priority'))
      await userEvent.click(screen.getByRole('option', { name: 'Khẩn' }))
      expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: 'DT-9' }), { priority: 2 })
      expect(screen.queryByRole('listbox')).toBeNull()
      // The new value shows while the server answers, and the cell takes no other edit meanwhile.
      expect(within(cellOf('MUG-Z9', 'priority')).getByText('Ưu tiên khẩn')).toBeTruthy()
      expect(cellOf('MUG-Z9', 'priority').getAttribute('aria-busy')).toBe('true')
      await waitFor(() => expect(document.activeElement).toBe(cellOf('MUG-Z9', 'priority')))
      await act(async () => answer.answer(true))
      expect(cellOf('MUG-Z9', 'priority').hasAttribute('aria-busy')).toBe(false)
      expect(within(cellOf('MUG-Z9', 'priority')).getByText('Ưu tiên khẩn')).toBeTruthy()
      expect(onOpen).not.toHaveBeenCalled()
    })

    it('gives the task to another designer, offering the real designer when the list lacks them, and changes the category among those of its product', async () => {
      const { save } = renderGrid({ rows: [todo({ designer: 'gone@example.test', designer_name: 'Former Designer' })], setup: { cols: ['sku', 'designer', 'category'], csize: null, rowh: null } })
      await userEvent.click(cellOf('MUG-Z9', 'designer'))
      expect(screen.getByRole('option', { name: 'Former Designer' }).getAttribute('aria-selected')).toBe('true')
      await userEvent.click(screen.getByRole('option', { name: 'Designer Two' }))
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'DT-9' }), { designer: OTHER_DESIGNER })
      expect(within(cellOf('MUG-Z9', 'designer')).getByText('Designer Two')).toBeTruthy()
      await userEvent.click(cellOf('MUG-Z9', 'category'))
      // A design task keeps to the categories of its product.
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Mug wrapMUG', 'Mug full printMUG'])
      await userEvent.click(screen.getByRole('option', { name: /Mug full print/ }))
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'DT-9' }), { category: 'CAT-FULL' })
      expect(within(cellOf('MUG-Z9', 'category')).getByText('Mug full print')).toBeTruthy()
    })

    it('lets the Creative Lead change the category of a task the brief no longer takes', async () => {
      const lead = { ...EVERY_EDIT, update: false, category: false, rescore: true }
      const { save } = renderGrid({ rows: [todo({ status: 'in_progress', editable: lead })], setup: { cols: ['sku', 'category'], csize: null, rowh: null } })
      await userEvent.click(cellOf('MUG-Z9', 'category'))
      await userEvent.click(screen.getByRole('option', { name: /Mug full print/ }))
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'DT-9' }), { category: 'CAT-FULL' })
    })

    it('sends the Creative Lead to the sheet for the category of a done task, and says why a cell stays shut', () => {
      renderGrid({ rows: [todo({ status: 'done', editable: { ...EVERY_EDIT, update: false, category: false, rescore: false }, locked: { category: 'closed', rescore: 'sheet' } })], setup: { cols: ['sku', 'category'], csize: null, rowh: null } })
      expect(reasonOf(cellOf('MUG-Z9', 'category'))).toBe('Đổi trong task (cần lý do).')
    })

    it('closes a list on Escape without saving, and gives the focus back to its cell', async () => {
      const { save } = renderGrid({ rows: [todo()] })
      await userEvent.click(cellOf('MUG-Z9', 'priority'))
      expect(screen.getByRole('listbox')).toBeTruthy()
      await userEvent.keyboard('{Escape}')
      expect(screen.queryByRole('listbox')).toBeNull()
      expect(save).not.toHaveBeenCalled()
      await waitFor(() => expect(document.activeElement).toBe(cellOf('MUG-Z9', 'priority')))
    })

    it('sets, refuses a past time for, and clears the deadline only on "Bỏ hạn"', async () => {
      // Mid-month, so that yesterday is on the calendar page of today.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T10:00:00+07:00') })
      const today = todayInVietnam()
      const later = addDays(today, 5)
      const { save } = renderGrid({ rows: [todo({ deadline: `${addDays(today, 1)} 09:00:00` })] })
      await userEvent.click(cellOf('MUG-Z9', 'deadline'))
      const dialog = () => popup('hạn', 'MUG-Z9')
      const inside = () => inPopup('hạn', 'MUG-Z9')
      const time = () => inside().getByLabelText('Giờ') as HTMLInputElement
      const saveButton = () => inside().getByRole('button', { name: 'Lưu' }) as HTMLButtonElement
      expect(time().value).toBe('09:00')
      expect(inside().getByText('giờ VN')).toBeTruthy()
      expect(saveButton().disabled).toBe(true)
      // Today at midnight is past: the calendar offers today, the clock refuses it.
      await userEvent.clear(time())
      await userEvent.type(time(), '00:00')
      pickDayIn(dialog(), today)
      expect(inside().getByText(/Hạn đã qua/)).toBeTruthy()
      expect(saveButton().disabled).toBe(true)
      // A day before today cannot be picked at all.
      expect((inside().getByRole('button', { name: spoken(addDays(today, -1)) }) as HTMLButtonElement).disabled).toBe(true)
      pickDayIn(dialog(), later)
      await userEvent.clear(time())
      await userEvent.type(time(), '10:30')
      await userEvent.tab()
      expect(inside().queryByText(/Hạn đã qua/)).toBeNull()
      await userEvent.click(saveButton())
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'DT-9' }), { deadline: `${later} 10:30:00` })
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await userEvent.click(cellOf('MUG-Z9', 'deadline'))
      await userEvent.click(inPopup('hạn', 'MUG-Z9').getByRole('button', { name: 'Bỏ hạn' }))
      await userEvent.click(saveButton())
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'DT-9' }), { deadline: null })
    })

    it('never saves an invalid time prefix, saves a corrected short time once, and keeps explicit cancel', async () => {
      const future = addDays(todayInVietnam(), 2)
      const { save } = renderGrid({ rows: [todo({ deadline: `${future} 09:00:00` })] })
      await userEvent.click(cellOf('MUG-Z9', 'deadline'))
      let input = inPopup('hạn', 'MUG-Z9').getByLabelText('Giờ')
      await userEvent.clear(input)
      await userEvent.type(input, '12:60')
      expect((inPopup('hạn', 'MUG-Z9').getByRole('button', { name: 'Lưu' }) as HTMLButtonElement).disabled).toBe(true)
      await userEvent.keyboard('{Enter}')
      expect(save).not.toHaveBeenCalled()
      await userEvent.clear(input)
      await userEvent.type(input, '17')
      await userEvent.dblClick(inPopup('hạn', 'MUG-Z9').getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
      expect(save).toHaveBeenCalledWith(expect.anything(), { deadline: `${future} 17:00:00` })
      await userEvent.click(cellOf('MUG-Z9', 'deadline'))
      input = inPopup('hạn', 'MUG-Z9').getByLabelText('Giờ')
      await userEvent.clear(input)
      await userEvent.type(input, '12:60')
      await userEvent.click(inPopup('hạn', 'MUG-Z9').getByRole('button', { name: 'Hủy' }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(save).toHaveBeenCalledTimes(1)
    })

    it('chooses a typed cell on a click and types into it on Enter, F2, a double click or a key; Enter saves and goes down, Tab saves and goes on, Escape keeps the old value', async () => {
      const { save } = renderGrid({ rows: [todo({ name: 'DT-1', sku: 'MUG-A1' }), todo({ name: 'DT-2', sku: 'MUG-B2' })], setup: { cols: ['sku', 'theme', 'quantity', 'status'], csize: null, rowh: null } })
      const box = () => screen.queryByRole('textbox')
      await userEvent.click(cellOf('MUG-A1', 'theme'))
      expect(box()).toBeNull()
      expect(document.activeElement).toBe(cellOf('MUG-A1', 'theme'))
      await userEvent.keyboard('{Enter}')
      expect(box()).toMatchObject({ value: 'Cats', selectionStart: 0, selectionEnd: 4 })
      await userEvent.keyboard('Dogs{Enter}')
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'DT-1' }), { theme: 'Dogs' })
      expect(within(cellOf('MUG-A1', 'theme')).getByText('Dogs')).toBeTruthy()
      await waitFor(() => expect(focused()).toEqual(['DT-2', 'theme']))
      // A key typed on the cell starts it with that key; Escape leaves the value as it was.
      await userEvent.keyboard('X')
      expect(box()).toMatchObject({ value: 'X' })
      await userEvent.keyboard('{Escape}')
      expect(box()).toBeNull()
      expect(save).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(focused()).toEqual(['DT-2', 'theme']))
      await userEvent.keyboard('{ArrowRight}5{Tab}')
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'DT-2' }), { quantity: 5 })
      await waitFor(() => expect(focused()).toEqual(['DT-2', 'status']))
      // A quantity out of range is not sent.
      await userEvent.dblClick(cellOf('MUG-A1', 'quantity'))
      await userEvent.keyboard('{Control>}a{/Control}0{Enter}')
      expect(screen.getByText('Từ 1 đến 1.000')).toBeTruthy()
      expect(save).toHaveBeenCalledTimes(2)
      await userEvent.keyboard('{F2}{Escape}')
      expect(box()).toBeNull()
      // The same value saves nothing.
      cellOf('MUG-A1', 'quantity').focus()
      await userEvent.keyboard('{F2}{Enter}')
      expect(save).toHaveBeenCalledTimes(2)
    })

    it('keeps showing a saved value until a read of the rows asked after the save came back, then shows the rows as read', async () => {
      const { again } = renderGrid({ rows: [todo({ priority: 0 })] })
      const urgent = () => within(cellOf('MUG-Z9', 'priority')).queryByText('Ưu tiên khẩn')
      await userEvent.click(cellOf('MUG-Z9', 'priority'))
      await userEvent.click(screen.getByRole('option', { name: 'Khẩn' }))
      await waitFor(() => expect(cellOf('MUG-Z9', 'priority').hasAttribute('aria-busy')).toBe(false))
      // A read that started before the save (or a page that came meanwhile) still holds the old value: it is not shown.
      again([todo({ priority: 0 })], 0)
      expect(urgent()).toBeTruthy()
      // The read asked after the save came back: the rows are the truth again, whatever they say.
      again([todo({ priority: 0 })], 1)
      expect(urgent()).toBeNull()
    })

    it('sends the changes of one task one after another, so the second does not meet the first on the server', async () => {
      const { save } = renderGrid({ rows: [todo({ priority: 0 })] })
      const first = later()
      save.mockReturnValueOnce(first.promise)
      await userEvent.click(cellOf('MUG-Z9', 'priority'))
      await userEvent.click(screen.getByRole('option', { name: 'Khẩn' }))
      await userEvent.click(cellOf('MUG-Z9', 'designer'))
      await userEvent.click(screen.getByRole('option', { name: 'Designer One' }))
      expect(save).toHaveBeenCalledTimes(1)
      // Both show meanwhile.
      expect(within(cellOf('MUG-Z9', 'designer')).getByText('Designer One')).toBeTruthy()
      await act(async () => first.answer(true))
      await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'DT-9' }), { designer: DESIGNER })
    })

    it('puts the old value back and reads the rows again when the server refuses a change', async () => {
      const { save, reload } = renderGrid({ rows: [todo({ priority: 0 })] })
      const answer = later()
      save.mockReturnValueOnce(answer.promise)
      await userEvent.click(cellOf('MUG-Z9', 'priority'))
      await userEvent.click(screen.getByRole('option', { name: 'Khẩn' }))
      expect(within(cellOf('MUG-Z9', 'priority')).getByText('Ưu tiên khẩn')).toBeTruthy()
      await act(async () => answer.answer(false))
      expect(within(cellOf('MUG-Z9', 'priority')).queryByText('Ưu tiên khẩn')).toBeNull()
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('closes the editor when the rows read again no longer let the row be edited, and gives the focus back to the cell', async () => {
      const { again } = renderGrid({ rows: [todo()] })
      await userEvent.click(cellOf('MUG-Z9', 'deadline'))
      expect(popup('hạn', 'MUG-Z9')).toBeTruthy()
      again([todo({ ...locked(BRIEF, 'status'), status: 'in_progress' })])
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(cellOf('MUG-Z9', 'deadline').getAttribute('aria-readonly')).toBe('true')
      await waitFor(() => expect(document.activeElement).toBe(cellOf('MUG-Z9', 'deadline')))
    })

    it('leaves the keys of an editor to the editor, and makes one cell of the grid the stop of the Tab key', async () => {
      const { onOpen } = renderGrid({ rows: [todo({ name: 'DT-1', sku: 'MUG-A1' }), todo({ name: 'DT-2', sku: 'MUG-B2' })] })
      // Every cell and button of the rows: one is the stop.
      const stops = () => Array.from((grid().querySelector('tbody') as HTMLElement).querySelectorAll<HTMLElement>('[data-cell], button')).filter((entry) => entry.tabIndex === 0)
      expect(stops()).toEqual([cellOf('MUG-A1', 'sku')])
      await userEvent.click(cellOf('MUG-B2', 'priority'))
      expect(stops().filter((entry) => entry.dataset.cell)).toEqual([cellOf('MUG-B2', 'priority')])
      await userEvent.keyboard('{ArrowDown}{Enter}')
      expect(onOpen).not.toHaveBeenCalled()
      expect(screen.queryByRole('listbox')).toBeNull()
    })
  })

  describe('with many rows', () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => row({ name: `DT-${index}`, sku: `MUG-${index}` }))
    const drawn = () => Array.from(grid().querySelectorAll<HTMLElement>('tr[data-row]'))
    const ids = () => drawn().map((entry) => entry.dataset.row)
    const scroller = () => grid().parentElement as HTMLElement
    /** A scroller that remembers where it was scrolled to, and tells the list when it moves, as a browser does. */
    function scrolling() {
      let top = 0
      const box = scroller()
      Object.defineProperty(box, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => (top = value) })
      // What a browser lays out: the spacers' heights and the lines drawn. The list reads it as the end of the scroll.
      Object.defineProperty(box, 'scrollHeight', {
        configurable: true,
        get: () => Array.from(box.querySelectorAll<HTMLElement>('tbody > tr')).reduce((all, line) => all + (line.hasAttribute('aria-hidden') ? Number.parseInt((line.firstElementChild as HTMLElement).style.height, 10) : ROW), 0),
      })
      const scrollTo = vi.fn((to: ScrollToOptions) => {
        top = to.top ?? 0
        act(() => {
          box.dispatchEvent(new Event('scroll'))
        })
      })
      box.scrollTo = scrollTo as unknown as typeof box.scrollTo
      return { scrollTo, moveTo: (to: number) => fireEvent.scroll(box, { target: { scrollTop: to } }) }
    }

    it('draws the rows in and near the window only, with a spacer for the rest, and keeps the count and the numbers of all of them', () => {
      renderGrid({ rows: many(1000) })
      // 600 px of 40 px rows: 15 in sight and a few more on each side.
      expect(drawn().length).toBeGreaterThan(14)
      expect(drawn().length).toBeLessThan(40)
      expect(ids()[0]).toBe('DT-0')
      expect(footer('SKU')).toBe('1.000 task')
      // The header is row 1, the bottom bar the row after the last.
      expect(grid().getAttribute('aria-rowcount')).toBe('1002')
      expect(grid().querySelector('thead tr')?.getAttribute('aria-rowindex')).toBe('1')
      expect(grid().querySelector('tfoot tr')?.getAttribute('aria-rowindex')).toBe('1002')
      expect(drawn().slice(0, 3).map((entry) => entry.getAttribute('aria-rowindex'))).toEqual(['2', '3', '4'])
      expect(drawn()[0]?.querySelector('td')?.textContent).toBe('1')
      const spacers = Array.from(grid().querySelectorAll<HTMLElement>('tr[aria-hidden] td'))
      expect(spacers).toHaveLength(1)
      expect(Number.parseInt(spacers[0]?.style.height ?? '0', 10)).toBeGreaterThan(30_000)
      expect(grid().querySelector('tbody')?.firstElementChild?.hasAttribute('aria-hidden')).toBe(false)
    })

    it('draws the rows it is scrolled to, and keeps the row the Tab key stops on', () => {
      renderGrid({ rows: many(1000) })
      const { moveTo } = scrolling()
      moveTo(20_000)
      // The first row stays for the Tab key; the others are those at the new place, each with its own number.
      expect(drawn().length).toBeLessThan(40)
      const stop = (entry: HTMLElement | undefined) => entry?.querySelector<HTMLElement>('[data-cell="sku"]')?.tabIndex
      expect(stop(drawn()[0])).toBe(0)
      expect(ids()).not.toContain('DT-1')
      const second = drawn()[1]
      const at = Number(second?.dataset.row?.slice(3))
      expect(at).toBeGreaterThan(300)
      expect(at).toBeLessThan(520)
      expect(second?.getAttribute('aria-rowindex')).toBe(String(at + 2))
      expect(second?.querySelector('td')?.textContent).toBe(String(at + 1))
      expect(drawn().slice(1).every((entry) => stop(entry) === -1)).toBe(true)
    })

    it('scrolls to the row an arrow key, Home or End moves to, draws it and focuses it', async () => {
      const { onOpen } = renderGrid({ rows: many(1000) })
      const { scrollTo } = scrolling()
      const focusedRow = () => focused()?.[0]
      ;(drawn()[0]?.querySelector('[data-cell="sku"]') as HTMLElement).focus()
      await userEvent.keyboard('{ArrowDown}')
      expect(focusedRow()).toBe('DT-1')
      // Within the window: nothing to scroll.
      expect(scroller().scrollTop).toBe(0)
      await userEvent.keyboard('{Control>}{End}{/Control}')
      await waitFor(() => expect(focusedRow()).toBe('DT-999'))
      expect(scrollTo).toHaveBeenCalled()
      expect(ids()).toContain('DT-999')
      expect(drawn().length).toBeLessThan(40)
      expect(document.activeElement?.closest('tr')?.getAttribute('aria-rowindex')).toBe('1001')
      // The cell it holds is the stop for the Tab key.
      expect(document.activeElement).toMatchObject({ tabIndex: 0 })
      await userEvent.keyboard('{ArrowUp}')
      expect(focusedRow()).toBe('DT-998')
      await userEvent.keyboard('{Control>}{Home}{/Control}')
      await waitFor(() => expect(focusedRow()).toBe('DT-0'))
      expect(scroller().scrollTop).toBe(0)
      await userEvent.keyboard(' ')
      expect(onOpen).toHaveBeenCalledWith('DT-0', expect.any(Array))
    })

    it('scrolls a row the arrow keys reach past the bottom edge clear of the pinned bottom bar', async () => {
      renderGrid({ rows: many(1000) })
      scrolling()
      ;(drawn()[0]?.querySelector('[data-cell="sku"]') as HTMLElement).focus()
      // The header and the bottom bar are each ROW high here: 13 rows fit between them.
      await userEvent.keyboard('{ArrowDown}'.repeat(12))
      expect(focused()?.[0]).toBe('DT-12')
      expect(scroller().scrollTop).toBe(0)
      await userEvent.keyboard('{ArrowDown}')
      await waitFor(() => expect(scroller().scrollTop).toBeGreaterThan(0))
      expect(focused()?.[0]).toBe('DT-13')
      // The row ends at the header plus 14 rows, and must end above the bottom bar.
      expect(scroller().scrollTop + VIEWPORT - ROW).toBeGreaterThanOrEqual(ROW + 14 * ROW)
    })

    it('keeps the end of the rows drawn, with the focus on it, when the rows read after it push it out of the window', async () => {
      const { again } = renderGrid({ rows: many(10), total: 200 })
      const more = screen.getByRole('button', { name: 'Xem thêm' })
      // The end of the rows is no data row: it has no index of its own.
      expect(more.closest('tr')?.hasAttribute('aria-rowindex')).toBe(false)
      act(() => more.focus())
      expect(document.activeElement).toBe(more)
      again(many(110))
      expect(ids()).not.toContain('DT-100')
      expect(document.activeElement).toBe(more)
      expect(more.isConnected).toBe(true)
    })

    it('keeps the header of a group drawn, with the focus on it, when the list is scrolled away from it', () => {
      renderGrid({ rows: many(1000), group: 'status' })
      const { moveTo } = scrolling()
      const header = screen.getByRole('button', { name: /^Chờ làm/ })
      act(() => header.focus())
      moveTo(20_000)
      expect(ids()).not.toContain('DT-1')
      expect(header.isConnected).toBe(true)
      expect(document.activeElement).toBe(header)
    })

    it('numbers the rows of grouped lines with the group headers among them, and counts the bottom bar and not the rows of a folded group', async () => {
      renderGrid({ group: 'status', total: 40, loaded: 2 })
      expect(grid().getAttribute('aria-rowcount')).toBe('7')
      const rows = Array.from(grid().querySelectorAll<HTMLElement>('tr[aria-rowindex]'))
      expect(rows.map((entry) => entry.getAttribute('aria-rowindex'))).toEqual(['1', '2', '3', '4', '5', '6', '7'])
      expect(within(rows[1] as HTMLElement).getByRole('button', { name: /^Chờ làm/ })).toBeTruthy()
      expect(within(rows[3] as HTMLElement).getByRole('button', { name: /^Xong/ })).toBeTruthy()
      await userEvent.click(within(rows[3] as HTMLElement).getByRole('button', { name: /^Xong/ }))
      expect(grid().getAttribute('aria-rowcount')).toBe('5')
      expect(grid().querySelector('tfoot tr')?.getAttribute('aria-rowindex')).toBe('5')
    })

    it('reads the next page when the end of the rows comes into view, not before', async () => {
      class Watcher {
        static all: Watcher[] = []
        live = true
        constructor(private callback: IntersectionObserverCallback) {
          Watcher.all.push(this)
        }
        observe() {}
        unobserve() {}
        takeRecords() {
          return []
        }
        disconnect() {
          this.live = false
        }
        show() {
          this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
        }
      }
      const original = globalThis.IntersectionObserver
      globalThis.IntersectionObserver = Watcher as unknown as typeof IntersectionObserver
      try {
        const { more } = renderGrid({ rows: many(1000), total: 1500 })
        // Far below the window: nothing draws it, so nothing watches it.
        expect(screen.queryByText(/Đang hiện/)).toBeNull()
        expect(Watcher.all.filter((watcher) => watcher.live)).toHaveLength(0)
        const { scrollTo } = scrolling()
        ;(drawn()[0]?.querySelector('[data-cell="sku"]') as HTMLElement).focus()
        await userEvent.keyboard('{Control>}{End}{/Control}')
        await waitFor(() => expect(screen.getByText('Đang hiện 1.000/1.500')).toBeTruthy())
        expect(scrollTo).toHaveBeenCalled()
        const live = Watcher.all.filter((watcher) => watcher.live)
        expect(live).toHaveLength(1)
        live[0]?.show()
        expect(more).toHaveBeenCalledWith('')
        expect(more).toHaveBeenCalledTimes(1)
      } finally {
        globalThis.IntersectionObserver = original
      }
    })
  })
})

describe('describeChange', () => {
  it('offers the old value back only where the server takes it', () => {
    const was = row({ name: 'DT-9', sku: 'MUG-Z9', priority: 1, designer: null, deadline: '2001-01-01 09:00:00', category: 'CAT-GONE', theme: null, quantity: 3 })
    const back = (from: DesignTaskRow, change: GridChange) => describeChange(from, change, options()).back
    expect(back(was, { priority: 2 })).toEqual({ priority: 1 })
    // `assign` never gives a task back to nobody, a past deadline is refused, and so is a category no longer in use.
    expect(back(was, { designer: DESIGNER })).toBeNull()
    expect(back(was, { deadline: '2099-01-01 09:00:00' })).toBeNull()
    expect(back(was, { category: 'CAT-FULL' })).toBeNull()
    expect(back({ ...was, designer: OTHER_DESIGNER }, { designer: DESIGNER })).toEqual({ designer: OTHER_DESIGNER })
    expect(back({ ...was, deadline: null }, { deadline: '2099-01-01 09:00:00' })).toEqual({ deadline: null })
    expect(back({ ...was, category: 'CAT-WRAP' }, { category: 'CAT-FULL' })).toEqual({ category: 'CAT-WRAP' })
    expect(back(was, { theme: 'Dogs' })).toEqual({ theme: '' })
    expect(describeChange(was, { quantity: 5 }, options())).toEqual({ text: 'Đã đổi số lượng MUG-Z9: 5', back: { quantity: 3 } })
  })
})

describe('the handle of a column on the keyboard', () => {
  it('keeps the focus ring of the theme', () => {
    renderGrid({ setup: { cols: ['sku', 'status'], csize: null, rowh: null } })
    expect(screen.getByRole('separator', { name: 'Độ rộng cột Trạng thái' }).className).not.toContain('outline-none')
  })
})
