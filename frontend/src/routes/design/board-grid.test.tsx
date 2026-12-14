// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockViewport } from '@vet/ui/test-support'
import { DESIGNER, OTHER_DESIGNER, options, row } from '../../test-support/design-board-fixtures'
import type { DesignTaskRow } from '../../types/design-board'
import { BoardGrid, type GridGroup } from './board-grid'
import type { GridEdit } from './board-grid-edit'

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

function renderGrid(extra: { rows?: DesignTaskRow[] | null; total?: number; group?: GridGroup | null; withSales?: boolean; user?: string; manage?: boolean } = {}) {
  const onOpen = vi.fn()
  const onGroup = vi.fn()
  const save = vi.fn<GridEdit['save']>(() => Promise.resolve())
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
      edit={{ manage: extra.manage ?? true, save }}
      onGroup={onGroup}
      onOpen={onOpen}
    />,
  )
  return { ...view, onOpen, onGroup, save }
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

  it('counts the orders of a SKU once when several tasks share it', () => {
    renderGrid({ rows: [row({ name: 'DT-1', sku: 'MUG-A1', sales: 4, has_sales: 1 }), row({ name: 'DT-2', sku: 'MUG-A1', sales: 4, has_sales: 1 }), row({ name: 'DT-3', sku: 'MUG-B2', sales: 1, has_sales: 1 })] })
    expect(footer('Sales')).toBe('Tổng 5')
  })

  it('sorts names as Vietnamese reads them', async () => {
    renderGrid({ rows: [row({ name: 'DT-1', sku: 'MUG-1', theme: 'Zebra' }), row({ name: 'DT-2', sku: 'MUG-2', theme: 'Đèn lồng' }), row({ name: 'DT-3', sku: 'MUG-3', theme: 'Dog' })] })
    await userEvent.click(within(within(grid()).getByRole('columnheader', { name: /Chủ đề/ })).getByRole('button'))
    expect(skus()).toEqual(['MUG-3', 'MUG-2', 'MUG-1'])
  })

  it('reads a broken or tampered saved grid as the grid it first comes as, and never hides SKU', () => {
    window.localStorage.setItem('vet.design.grid:seller@example.test', '{not json')
    const { unmount } = renderGrid()
    expect(headers().slice(1, 3)).toEqual(['SKU', 'Chủ đề'])
    unmount()
    window.localStorage.setItem('vet.design.grid:seller@example.test', JSON.stringify({ hidden: ['sku', 'theme'], order: ['status', 'sku'], sizes: { sku: 'wide', status: -5 }, height: 'toString' }))
    renderGrid()
    expect(headers().slice(1, 3)).toEqual(['SKU', 'Trạng thái'])
    expect((screen.getByRole('combobox', { name: 'Cao hàng' }) as HTMLSelectElement).value).toBe('medium')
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

  describe('editing in place', () => {
    const pencil = (field: string, sku: string) => within(grid()).queryByRole('button', { name: `Sửa ${field} của ${sku}` })
    const popup = (field: string, sku: string) => screen.getByRole('dialog', { name: `Sửa ${field} của ${sku}` })
    const DEADLINE = '2099-01-02T10:30'

    it('offers a pencil on the priority, designer and deadline of a row the sheet would let the person change, and nowhere else', () => {
      renderGrid({
        rows: [
          row({ name: 'DT-1', sku: 'MUG-A1', status: 'todo' }),
          row({ name: 'DT-2', sku: 'MUG-B2', status: 'in_progress' }),
          row({ name: 'DT-3', sku: 'MUG-C3', status: 'done' }),
          row({ name: 'DT-4', sku: 'MUG-D4', status: 'todo', is_legacy: 1 }),
        ],
      })
      for (const field of ['ưu tiên', 'designer', 'hạn']) expect(pencil(field, 'MUG-A1')).toBeTruthy()
      // A task being worked on keeps its brief, but is still given and ranked.
      expect([pencil('ưu tiên', 'MUG-B2'), pencil('designer', 'MUG-B2'), pencil('hạn', 'MUG-B2')].map(Boolean)).toEqual([true, true, false])
      // Done: nothing moves; taken over from Lark: read-only.
      for (const sku of ['MUG-C3', 'MUG-D4']) for (const field of ['ưu tiên', 'designer', 'hạn']) expect(pencil(field, sku)).toBeNull()
    })

    it('offers the priority, but not the designer or deadline, to whoever asked for the task without managing tasks; and nothing to anyone else', () => {
      const { unmount } = renderGrid({ manage: false })
      expect(pencil('ưu tiên', 'MUG-B2')).toBeTruthy()
      expect(pencil('designer', 'MUG-B2')).toBeNull()
      expect(pencil('hạn', 'MUG-B2')).toBeNull()
      unmount()
      renderGrid({ manage: false, user: 'someone@example.test' })
      expect(within(grid()).queryByRole('button', { name: /^Sửa / })).toBeNull()
    })

    it('changes the priority from a double click, once saved, without opening the task', async () => {
      const { save, onOpen } = renderGrid()
      await userEvent.dblClick(within(grid()).getByText('Ưu tiên khẩn'))
      expect(popup('ưu tiên', 'MUG-B2')).toBeTruthy()
      expect(onOpen).not.toHaveBeenCalled()
      await userEvent.selectOptions(within(popup('ưu tiên', 'MUG-B2')).getByRole('combobox', { name: 'Ưu tiên' }), '1')
      await userEvent.click(within(popup('ưu tiên', 'MUG-B2')).getByRole('button', { name: 'Lưu' }))
      expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: 'DT-2' }), { priority: 1 })
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(onOpen).not.toHaveBeenCalled()
    })

    it('gives the task to another designer from the pencil', async () => {
      const { save, onOpen } = renderGrid()
      await userEvent.click(pencil('designer', 'MUG-B2') as HTMLElement)
      expect(screen.getByRole('dialog', { name: 'Sửa designer của MUG-B2' })).toBeTruthy()
      // Nothing changed yet: nothing to save.
      expect((within(popup('designer', 'MUG-B2')).getByRole('button', { name: 'Lưu' }) as HTMLButtonElement).disabled).toBe(true)
      await userEvent.selectOptions(within(popup('designer', 'MUG-B2')).getByRole('combobox', { name: 'Designer' }), OTHER_DESIGNER)
      await userEvent.click(within(popup('designer', 'MUG-B2')).getByRole('button', { name: 'Lưu' }))
      expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: 'DT-2' }), { designer: OTHER_DESIGNER })
      expect(onOpen).not.toHaveBeenCalled()
    })

    it('sets, refuses a past time for, and clears the deadline', async () => {
      const { save } = renderGrid({ rows: [row({ name: 'DT-1', sku: 'MUG-B2', deadline: '2099-03-04 09:00:00' })] })
      await userEvent.click(pencil('hạn', 'MUG-B2') as HTMLElement)
      const input = () => within(popup('hạn', 'MUG-B2')).getByLabelText('Hạn') as HTMLInputElement
      expect(input().value).toBe('2099-03-04T09:00')
      fireEvent.change(input(), { target: { value: '2001-01-02T10:30' } })
      expect(within(popup('hạn', 'MUG-B2')).getByText(/Hạn đã qua/)).toBeTruthy()
      expect((within(popup('hạn', 'MUG-B2')).getByRole('button', { name: 'Lưu' }) as HTMLButtonElement).disabled).toBe(true)
      fireEvent.change(input(), { target: { value: DEADLINE } })
      await userEvent.click(within(popup('hạn', 'MUG-B2')).getByRole('button', { name: 'Lưu' }))
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'DT-1' }), { deadline: '2099-01-02 10:30:00' })
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await userEvent.click(pencil('hạn', 'MUG-B2') as HTMLElement)
      await userEvent.click(within(popup('hạn', 'MUG-B2')).getByRole('button', { name: 'Bỏ hạn' }))
      await userEvent.click(within(popup('hạn', 'MUG-B2')).getByRole('button', { name: 'Lưu' }))
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'DT-1' }), { deadline: null })
    })

    it('shows the first of a refusal in the pop-up, keeps the old value, and lets Escape cancel', async () => {
      const { save, onOpen } = renderGrid()
      save.mockRejectedValueOnce({ kind: 'forbidden', status: 403, title: 'Không được', detail: 'Bạn không có quyền đổi ưu tiên.' })
      await userEvent.click(pencil('ưu tiên', 'MUG-B2') as HTMLElement)
      await userEvent.selectOptions(within(popup('ưu tiên', 'MUG-B2')).getByRole('combobox', { name: 'Ưu tiên' }), '1')
      await userEvent.click(within(popup('ưu tiên', 'MUG-B2')).getByRole('button', { name: 'Lưu' }))
      expect((await within(popup('ưu tiên', 'MUG-B2')).findByRole('alert')).textContent).toContain('Bạn không có quyền đổi ưu tiên.')
      // The pop-up stays, and the row still holds the priority it had.
      expect(within(grid()).queryByText('Ưu tiên cao')).toBeNull()
      await userEvent.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(save).toHaveBeenCalledTimes(1)
      expect(onOpen).not.toHaveBeenCalled()
    })

    it('leaves the keys of the pop-up to the pop-up: an arrow in its list does not walk the rows', async () => {
      const { onOpen } = renderGrid()
      await userEvent.click(pencil('ưu tiên', 'MUG-B2') as HTMLElement)
      const list = within(popup('ưu tiên', 'MUG-B2')).getByRole('combobox', { name: 'Ưu tiên' })
      list.focus()
      await userEvent.keyboard('{ArrowDown}{Enter}')
      expect(onOpen).not.toHaveBeenCalled()
      expect(document.activeElement).not.toHaveProperty('dataset.row', 'DT-2')
    })
  })
})
