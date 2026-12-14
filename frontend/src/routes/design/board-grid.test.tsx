// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockViewport } from '@vet/ui/test-support'
import { DESIGNER, OTHER_DESIGNER, options, row } from '../../test-support/design-board-fixtures'
import type { DesignTaskRow } from '../../types/design-board'
import { BoardGrid, type GridGroup } from './board-grid'

afterEach(cleanup)
beforeEach(() => {
  mockViewport(1440)
  window.localStorage.clear()
})

const ROWS: DesignTaskRow[] = [
  row({ name: 'DT-1', sku: 'MUG-A1', status: 'done', designer: DESIGNER, designer_name: 'Designer One', rounds_count: 2, points: 3, sales: 4, has_sales: 1 }),
  row({ name: 'DT-2', sku: 'MUG-B2', status: 'todo', rounds_count: 0, priority: 2 }),
  row({ name: 'DT-3', sku: 'MUG-C3', status: 'done', designer: OTHER_DESIGNER, designer_name: 'Designer Two', rounds_count: 1, points: 1.5 }),
]

function renderGrid(extra: { rows?: DesignTaskRow[] | null; total?: number; group?: GridGroup | null; withSales?: boolean; user?: string } = {}) {
  const onOpen = vi.fn()
  const onGroup = vi.fn()
  const rows = extra.rows === undefined ? ROWS : extra.rows
  const view = render(
    <BoardGrid
      user={extra.user ?? 'seller@example.test'}
      rows={rows}
      total={extra.total ?? rows?.length ?? 0}
      options={options()}
      withSales={extra.withSales ?? true}
      group={extra.group ?? null}
      openRow={null}
      empty={<p>Không có task</p>}
      onGroup={onGroup}
      onOpen={onOpen}
    />,
  )
  return { ...view, onOpen, onGroup }
}

const grid = () => screen.getByRole('table', { name: 'Lưới task thiết kế' })
const headers = () => within(grid()).getAllByRole('columnheader').map((cell) => cell.textContent)
const skus = () => within(grid()).getAllByRole('button').map((button) => button.textContent).filter((text) => text?.startsWith('MUG-'))

describe('BoardGrid', () => {
  it('numbers the rows, shows the columns a Lark user saw first, and totals the rows, rounds, sales and points of done tasks', () => {
    renderGrid()
    expect(headers()).toEqual(['#Số thứ tự', 'SKU', 'Chủ đề', 'Trạng thái', 'Designer', 'Hạn', 'Ưu tiên', 'Store', 'Loại thiết kế', 'Lần nộp', 'Sales', 'Điểm'])
    const foot = within(grid()).getAllByRole('row').at(-1) as HTMLElement
    expect(foot.textContent).toContain('3 task')
    expect(foot.textContent).toContain('Tổng 3')
    expect(foot.textContent).toContain('Tổng 4')
    expect(foot.textContent).toContain('Tổng 4,5')
    expect(screen.queryByText(/Lưới hiện/)).toBeNull()
  })

  it('says it holds fewer rows than the filters match, in the bar and above the grid', () => {
    renderGrid({ total: 812 })
    expect(screen.getByText('Lưới hiện 3 / 812 task')).toBeTruthy()
    expect((within(grid()).getAllByRole('row').at(-1) as HTMLElement).textContent).toContain('3 / 812 task')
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

  it('sorts by a header up, down and back, saying the order to screen readers', async () => {
    renderGrid()
    const points = () => within(grid()).getByRole('columnheader', { name: /Điểm/ })
    await userEvent.click(within(points()).getByRole('button'))
    expect(points().getAttribute('aria-sort')).toBe('descending')
    expect(skus()).toEqual(['MUG-A1', 'MUG-C3', 'MUG-B2'])
    await userEvent.click(within(points()).getByRole('button'))
    expect(points().getAttribute('aria-sort')).toBe('ascending')
    // A task with no points stays last both ways.
    expect(skus()).toEqual(['MUG-C3', 'MUG-A1', 'MUG-B2'])
    await userEvent.click(within(points()).getByRole('button'))
    expect(points().getAttribute('aria-sort')).toBeNull()
  })

  it('groups by status in the order of the board, nobody first by designer, with counts, and folds a group or all of them', async () => {
    const { unmount } = renderGrid({ group: 'status' })
    const groups = () => within(grid()).getAllByRole('button', { expanded: true }).map((button) => button.textContent)
    expect(groups()).toEqual(['Chờ làm1', 'Xong2'])
    await userEvent.click(within(grid()).getByRole('button', { name: /Xong/, expanded: true }))
    expect(skus()).toEqual(['MUG-B2'])
    await userEvent.click(screen.getByRole('button', { name: 'Thu hết nhóm' }))
    expect(skus()).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Mở hết nhóm' }))
    expect(skus()).toHaveLength(3)
    unmount()
    renderGrid({ group: 'designer' })
    expect(within(grid()).getAllByRole('button', { expanded: true }).map((button) => button.textContent)).toEqual(['Chưa giao1', 'DODesigner One1', 'DTDesigner Two1'])
  })

  it('hands the chosen group to the address', async () => {
    const { onGroup } = renderGrid()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Nhóm theo' }), 'designer')
    expect(onGroup).toHaveBeenCalledWith('designer')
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
    expect(screen.getByRole('button', { name: 'Cột · ẩn 5' })).toBeTruthy()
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
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Cao hàng' }), 'extra')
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
    expect(screen.getByRole('combobox', { name: 'Nhóm theo' })).toBeTruthy()
  })
})
