// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockViewport } from '@vet/ui/test-support'
import { DESIGNER, OTHER_DESIGNER, options, row } from '../../test-support/design-board-fixtures'
import { ROW, VIEWPORT, mockListSizes } from '../../test-support/list-sizes'
import type { DesignGrid } from '../../lib/design-board-api'
import type { DesignGridTotals, DesignTaskRow } from '../../types/design-board'
import { BoardGrid, type GridGroup, type GridSetup } from './board-grid'
import type { GridEdit } from './board-grid-edit'

let restoreSizes = () => {}

afterEach(() => {
  cleanup()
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

function renderGrid(extra: { rows?: DesignTaskRow[] | null; total?: number; truncated?: boolean; loaded?: number; done?: string[]; failed?: DesignGrid['failed']; group?: GridGroup | null; withSales?: boolean; user?: string; sort?: string; setup?: GridSetup } = {}) {
  const onOpen = vi.fn()
  const onGroup = vi.fn()
  const onSort = vi.fn<(sort: string) => void>()
  const onSetup = vi.fn<(setup: GridSetup) => void>()
  const save = vi.fn<GridEdit['save']>(() => Promise.resolve())
  const reload = vi.fn()
  const more = vi.fn<(key: string) => void>()
  const withSales = extra.withSales ?? true
  const group = extra.group ?? null
  const tree = (rows: DesignTaskRow[] | null) => (
    <Page
      served={{ ...(rows === null ? { totals: null, rows: {} } : serve(rows, group, withSales, extra)), loading: new Set(), failed: extra.failed ?? {}, done: new Set(extra.done ?? []), error: null, offline: false, reload: vi.fn(), more }}
      props={{
        user: extra.user ?? 'seller@example.test',
        options: options(),
        withSales,
        group,
        openRow: null,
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
  const again = (rows: DesignTaskRow[]) => view.rerender(tree(rows))
  return { ...view, onOpen, onGroup, onSort, onSetup, more, save, reload, again }
}

const grid = () => screen.getByRole('table', { name: 'Lưới task thiết kế' })
const headers = () => within(grid()).getAllByRole('columnheader').map((cell) => cell.textContent)
/** The bottom bar's cell under the column `header`. */
const footer = (header: string) => {
  const at = headers().indexOf(header)
  const cells = (within(grid()).getAllByRole('row').at(-1) as HTMLElement).querySelectorAll('td')
  return cells[at]?.textContent ?? null
}
const skus = () => within(grid()).getAllByRole('button').map((button) => button.textContent).filter((text) => text?.startsWith('MUG-'))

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
    expect(headers()).toEqual(['#Số thứ tự', 'SKU', 'Chủ đề', 'Trạng thái', 'Designer', 'Hạn', 'Ưu tiên', 'Store', 'Loại thiết kế', 'Lần nộp', 'Sales', 'Điểm'])
    expect(footer('SKU')).toBe('3 task')
    expect(footer('Lần nộp')).toBe('Tổng 3')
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

  it('opens a task from a click anywhere on its row, once from its SKU, and never from a sort button', async () => {
    const { onOpen } = renderGrid()
    await userEvent.click(within(grid()).getAllByText('Mug wrap')[1] as HTMLElement)
    expect(onOpen).toHaveBeenLastCalledWith('DT-2')
    await userEvent.click(within(grid()).getByRole('button', { name: 'MUG-C3' }))
    expect(onOpen).toHaveBeenCalledTimes(2)
    await userEvent.click(within(grid()).getByRole('button', { name: 'SKU' }))
    expect(onOpen).toHaveBeenCalledTimes(2)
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

  it('shows no notice when the sorted read is cut: the bar counts every task and marks its sums as of the first rows', () => {
    renderGrid({ total: 9000, truncated: true })
    expect(screen.queryByText(/Có quá nhiều task/)).toBeNull()
    expect(footer('SKU')).toBe('9.000 task')
    expect(footer('Lần nộp')).toMatch(/^Tổng \d+ \(cộng trên 5\.000 task đầu theo hạn\)$/)
    expect(grid().getAttribute('aria-rowcount')).toBe('9002')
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

  it('walks the rows with the arrow keys, Home and End, opens the task on Enter, and leaves group headers out', async () => {
    const { onOpen } = renderGrid({ group: 'status' })
    const rows = () => within(grid()).getAllByRole('row').filter((entry) => entry.dataset.row)
    // One stop for the Tab key: the first row.
    expect(rows().map((entry) => entry.tabIndex)).toEqual([0, -1, -1])
    rows()[0]?.focus()
    await userEvent.keyboard('{ArrowDown}')
    // Past the group header, which holds no row of its own.
    expect(document.activeElement).toBe(rows()[1])
    expect(rows().map((entry) => entry.tabIndex)).toEqual([-1, 0, -1])
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(document.activeElement).toBe(rows()[2])
    await userEvent.keyboard('{Home}')
    expect(document.activeElement).toBe(rows()[0])
    await userEvent.keyboard('{ArrowUp}')
    expect(document.activeElement).toBe(rows()[0])
    await userEvent.keyboard('{End}')
    expect(document.activeElement).toBe(rows()[2])
    await userEvent.keyboard('{Enter}')
    expect(onOpen).toHaveBeenCalledWith(rows()[2]?.dataset.row)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('leaves Enter on a button of a row to the button, and drops a folded group from the keyboard', async () => {
    const { onOpen } = renderGrid({ group: 'status' })
    await userEvent.click(within(grid()).getByRole('button', { name: /^Chờ làm/ }))
    const rows = () => within(grid()).getAllByRole('row').filter((entry) => entry.dataset.row)
    expect(rows()).toHaveLength(2)
    expect(rows().map((entry) => entry.tabIndex)).toEqual([0, -1])
    within(grid()).getByRole('button', { name: 'MUG-A1' }).focus()
    await userEvent.keyboard('{Enter}')
    // The SKU button opens its task once; the row did not open it a second time.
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
    expect(cells[0]).toContain('03/12 09:30')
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
    expect(headers().slice(1)).toEqual(['SKU', 'Lần nộp', 'Trạng thái'])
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

  it('hides, shows and moves columns, keeps the choice for the next visit of this person, and puts it back', async () => {
    const { unmount } = renderGrid()
    await userEvent.click(screen.getByRole('button', { name: /^Cột/ }))
    const menu = screen.getByRole('dialog', { name: 'Cột của lưới' })
    await userEvent.click(within(menu).getByRole('checkbox', { name: 'Chủ đề' }))
    await userEvent.click(within(menu).getByRole('checkbox', { name: 'Sản phẩm' }))
    await userEvent.click(within(menu).getByRole('button', { name: 'Đưa Designer lên' }))
    expect(headers().slice(1, 5)).toEqual(['SKU', 'Designer', 'Trạng thái', 'Hạn'])
    expect(headers()).toContain('Sản phẩm')
    expect(screen.getByRole('button', { name: 'Cột · ẩn 6' })).toBeTruthy()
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
    expect(headers().at(-1)).toBe('Lần nộp')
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
    const pencil = (field: string, sku: string) => within(grid()).queryByRole('button', { name: `Sửa ${field} của ${sku}` })
    const popup = (field: string, sku: string) => screen.getByRole('dialog', { name: `Sửa ${field} của ${sku}` })
    const inPopup = (field: string, sku: string) => within(popup(field, sku))
    const DEADLINE = '2099-01-02T10:30'
    const all = { priority: true, assign: true, update: true }
    /** A todo task the server lets the person change in every way, and its twin with the `editable` it says. */
    const todo = (editable?: DesignTaskRow['editable'], extra: Partial<DesignTaskRow> = {}) => row({ name: 'DT-9', sku: 'MUG-Z9', status: 'todo', editable, ...extra })

    it('offers a pencil on exactly the edits the server says the row takes, and nowhere when it says nothing', () => {
      renderGrid({
        rows: [
          todo(all, { name: 'DT-1', sku: 'MUG-A1' }),
          todo({ priority: false, assign: true, update: true }, { name: 'DT-2', sku: 'MUG-B2' }),
          // An Operations Lead: ranks tasks, changes nothing else.
          todo({ priority: true, assign: false, update: false }, { name: 'DT-3', sku: 'MUG-C3' }),
          todo({ priority: false, assign: false, update: false }, { name: 'DT-4', sku: 'MUG-D4', is_legacy: 1 }),
          todo(undefined, { name: 'DT-5', sku: 'MUG-E5' }),
        ],
      })
      const offered = (sku: string) => ['ưu tiên', 'designer', 'hạn'].map((field) => Boolean(pencil(field, sku)))
      expect(offered('MUG-A1')).toEqual([true, true, true])
      expect(offered('MUG-B2')).toEqual([false, true, true])
      expect(offered('MUG-C3')).toEqual([true, false, false])
      expect(offered('MUG-D4')).toEqual([false, false, false])
      expect(offered('MUG-E5')).toEqual([false, false, false])
    })

    it('changes the priority from a double click, once saved, without opening the task', async () => {
      const { save, onOpen } = renderGrid({ rows: [todo(all, { priority: 2 })] })
      await userEvent.dblClick(within(grid()).getByText('Ưu tiên khẩn'))
      expect(popup('ưu tiên', 'MUG-Z9')).toBeTruthy()
      expect(onOpen).not.toHaveBeenCalled()
      // Nothing changed yet: nothing to save.
      expect((inPopup('ưu tiên', 'MUG-Z9').getByRole('button', { name: 'Lưu' }) as HTMLButtonElement).disabled).toBe(true)
      await userEvent.selectOptions(inPopup('ưu tiên', 'MUG-Z9').getByRole('combobox', { name: 'Ưu tiên' }), '1')
      await userEvent.click(inPopup('ưu tiên', 'MUG-Z9').getByRole('button', { name: 'Lưu' }))
      expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: 'DT-9' }), { priority: 1 })
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(onOpen).not.toHaveBeenCalled()
    })

    it('gives the task to another designer from the pencil, and shows the real designer when the list of designers lacks them', async () => {
      const { save, onOpen } = renderGrid({ rows: [todo(all, { designer: 'gone@example.test', designer_name: 'Former Designer' })] })
      await userEvent.click(pencil('designer', 'MUG-Z9') as HTMLElement)
      const list = inPopup('designer', 'MUG-Z9').getByRole('combobox', { name: 'Designer' }) as HTMLSelectElement
      expect(list.value).toBe('gone@example.test')
      expect(within(list).getByRole('option', { name: 'Former Designer' })).toBeTruthy()
      await userEvent.selectOptions(list, OTHER_DESIGNER)
      await userEvent.click(inPopup('designer', 'MUG-Z9').getByRole('button', { name: 'Lưu' }))
      expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: 'DT-9' }), { designer: OTHER_DESIGNER })
      expect(onOpen).not.toHaveBeenCalled()
    })

    it('sets, refuses a past time for, and clears the deadline only on "Bỏ hạn"', async () => {
      const { save } = renderGrid({ rows: [todo(all, { deadline: '2099-03-04 09:00:00' })] })
      await userEvent.click(pencil('hạn', 'MUG-Z9') as HTMLElement)
      const input = () => inPopup('hạn', 'MUG-Z9').getByLabelText('Hạn') as HTMLInputElement
      const saveButton = () => inPopup('hạn', 'MUG-Z9').getByRole('button', { name: 'Lưu' }) as HTMLButtonElement
      expect(input().value).toBe('2099-03-04T09:00')
      expect(inPopup('hạn', 'MUG-Z9').getByText('Giờ VN')).toBeTruthy()
      fireEvent.change(input(), { target: { value: '2001-01-02T10:30' } })
      expect(inPopup('hạn', 'MUG-Z9').getByText(/Hạn đã qua/)).toBeTruthy()
      expect(saveButton().disabled).toBe(true)
      // A field emptied by hand is not a clear.
      fireEvent.change(input(), { target: { value: '' } })
      expect(saveButton().disabled).toBe(true)
      fireEvent.change(input(), { target: { value: DEADLINE } })
      await userEvent.click(saveButton())
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'DT-9' }), { deadline: '2099-01-02 10:30:00' })
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await userEvent.click(pencil('hạn', 'MUG-Z9') as HTMLElement)
      await userEvent.click(inPopup('hạn', 'MUG-Z9').getByRole('button', { name: 'Bỏ hạn' }))
      await userEvent.click(saveButton())
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'DT-9' }), { deadline: null })
    })

    it('says a refusal in the pop-up, keeps the old value, and reads the rows again when the pop-up closes', async () => {
      const { save, onOpen, reload } = renderGrid({ rows: [todo(all, { priority: 2 })] })
      save.mockRejectedValueOnce({ kind: 'forbidden', status: 403, title: 'Không được', detail: 'Bạn không có quyền đổi ưu tiên.' })
      await userEvent.click(pencil('ưu tiên', 'MUG-Z9') as HTMLElement)
      await userEvent.selectOptions(inPopup('ưu tiên', 'MUG-Z9').getByRole('combobox', { name: 'Ưu tiên' }), '1')
      await userEvent.click(inPopup('ưu tiên', 'MUG-Z9').getByRole('button', { name: 'Lưu' }))
      expect((await inPopup('ưu tiên', 'MUG-Z9').findByRole('alert')).textContent).toContain('Bạn không có quyền đổi ưu tiên.')
      // The pop-up stays, and the row still holds the priority it had.
      expect(within(grid()).queryByText('Ưu tiên cao')).toBeNull()
      expect(reload).not.toHaveBeenCalled()
      await userEvent.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(reload).toHaveBeenCalledTimes(1)
      expect(onOpen).not.toHaveBeenCalled()
      // A pop-up closed without a refusal reads nothing.
      await userEvent.click(pencil('ưu tiên', 'MUG-Z9') as HTMLElement)
      await userEvent.keyboard('{Escape}')
      expect(reload).toHaveBeenCalledTimes(1)
      expect(save).toHaveBeenCalledTimes(1)
    })

    it('holds one editor at a time, and a double click on the open cell leaves what was typed', async () => {
      renderGrid({ rows: [todo(all, { name: 'DT-1', sku: 'MUG-A1' }), todo(all, { name: 'DT-2', sku: 'MUG-B2' })] })
      await userEvent.click(pencil('ưu tiên', 'MUG-A1') as HTMLElement)
      await userEvent.selectOptions(inPopup('ưu tiên', 'MUG-A1').getByRole('combobox', { name: 'Ưu tiên' }), '2')
      fireEvent.doubleClick(pencil('ưu tiên', 'MUG-A1')?.closest('[data-editable]') as HTMLElement)
      expect((inPopup('ưu tiên', 'MUG-A1').getByRole('combobox', { name: 'Ưu tiên' }) as HTMLSelectElement).value).toBe('2')
      fireEvent.doubleClick(pencil('designer', 'MUG-B2')?.closest('[data-editable]') as HTMLElement)
      expect(screen.getAllByRole('dialog')).toHaveLength(1)
      expect(screen.getByRole('dialog', { name: 'Sửa designer của MUG-B2' })).toBeTruthy()
    })

    it('closes the editor when the rows read again no longer let the row be edited, and gives the focus back to the pencil', async () => {
      const { again } = renderGrid({ rows: [todo(all)] })
      await userEvent.click(pencil('hạn', 'MUG-Z9') as HTMLElement)
      expect(popup('hạn', 'MUG-Z9')).toBeTruthy()
      again([todo({ priority: true, assign: true, update: false })])
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      // The deadline's pencil is gone with the right; the focus is not lost to the page.
      expect(pencil('hạn', 'MUG-Z9')).toBeNull()
      await waitFor(() => expect(document.activeElement).toBe(within(grid()).getByRole('row', { name: /MUG-Z9/ })))
    })

    it('gives the focus back to the pencil after a save', async () => {
      renderGrid({ rows: [todo(all, { priority: 2 })] })
      await userEvent.click(pencil('ưu tiên', 'MUG-Z9') as HTMLElement)
      await userEvent.selectOptions(inPopup('ưu tiên', 'MUG-Z9').getByRole('combobox', { name: 'Ưu tiên' }), '1')
      await userEvent.click(inPopup('ưu tiên', 'MUG-Z9').getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await waitFor(() => expect(document.activeElement).toBe(pencil('ưu tiên', 'MUG-Z9')))
    })

    it('leaves the keys of the pop-up to the pop-up, and makes only the row the Tab key stops on a stop for its buttons', async () => {
      const { onOpen } = renderGrid({ rows: [todo(all, { name: 'DT-1', sku: 'MUG-A1' }), todo(all, { name: 'DT-2', sku: 'MUG-B2' })] })
      const tabIndexes = (sku: string) => within(grid()).getByRole('button', { name: sku }).tabIndex
      expect([tabIndexes('MUG-A1'), tabIndexes('MUG-B2'), pencil('hạn', 'MUG-A1')?.tabIndex, pencil('hạn', 'MUG-B2')?.tabIndex]).toEqual([0, -1, 0, -1])
      await userEvent.click(pencil('ưu tiên', 'MUG-B2') as HTMLElement)
      // The row that held the focus is the stop now.
      expect([tabIndexes('MUG-A1'), tabIndexes('MUG-B2')]).toEqual([-1, 0])
      const list = inPopup('ưu tiên', 'MUG-B2').getByRole('combobox', { name: 'Ưu tiên' })
      list.focus()
      await userEvent.keyboard('{ArrowDown}{Enter}')
      expect(onOpen).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(list)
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
      expect(drawn()[0]).toMatchObject({ tabIndex: 0 })
      expect(ids()).not.toContain('DT-1')
      const second = drawn()[1]
      const at = Number(second?.dataset.row?.slice(3))
      expect(at).toBeGreaterThan(300)
      expect(at).toBeLessThan(520)
      expect(second?.getAttribute('aria-rowindex')).toBe(String(at + 2))
      expect(second?.querySelector('td')?.textContent).toBe(String(at + 1))
      expect(drawn().slice(1).every((entry) => entry.tabIndex === -1)).toBe(true)
    })

    it('scrolls to the row an arrow key, Home or End moves to, draws it and focuses it', async () => {
      const { onOpen } = renderGrid({ rows: many(1000) })
      const { scrollTo } = scrolling()
      const focused = () => (document.activeElement as HTMLElement).dataset.row
      drawn()[0]?.focus()
      await userEvent.keyboard('{ArrowDown}')
      expect(focused()).toBe('DT-1')
      // Within the window: nothing to scroll.
      expect(scroller().scrollTop).toBe(0)
      await userEvent.keyboard('{End}')
      await waitFor(() => expect(focused()).toBe('DT-999'))
      expect(scrollTo).toHaveBeenCalled()
      expect(ids()).toContain('DT-999')
      expect(drawn().length).toBeLessThan(40)
      expect(document.activeElement?.getAttribute('aria-rowindex')).toBe('1001')
      // The row it left stays the stop for the Tab key until the focus is on another.
      expect(document.activeElement).toMatchObject({ tabIndex: 0 })
      await userEvent.keyboard('{ArrowUp}')
      expect(focused()).toBe('DT-998')
      await userEvent.keyboard('{Home}')
      await waitFor(() => expect(focused()).toBe('DT-0'))
      expect(scroller().scrollTop).toBe(0)
      await userEvent.keyboard('{Enter}')
      expect(onOpen).toHaveBeenCalledWith('DT-0')
    })

    it('scrolls a row the arrow keys reach past the bottom edge clear of the pinned bottom bar', async () => {
      renderGrid({ rows: many(1000) })
      scrolling()
      drawn()[0]?.focus()
      // The header and the bottom bar are each ROW high here: 13 rows fit between them.
      await userEvent.keyboard('{ArrowDown}'.repeat(12))
      expect((document.activeElement as HTMLElement).dataset.row).toBe('DT-12')
      expect(scroller().scrollTop).toBe(0)
      await userEvent.keyboard('{ArrowDown}')
      await waitFor(() => expect(scroller().scrollTop).toBeGreaterThan(0))
      expect((document.activeElement as HTMLElement).dataset.row).toBe('DT-13')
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
        drawn()[0]?.focus()
        await userEvent.keyboard('{End}')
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
