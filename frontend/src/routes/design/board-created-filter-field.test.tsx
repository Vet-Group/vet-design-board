// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { mockViewport } from '@vet/ui/test-support'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CreatedDaysFilter, type DateField } from './board-created-filter'

beforeEach(() => {
  mockViewport(1440)
  // A Wednesday: the 9th of December 2026, noon in Vietnam.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-09T05:00:00Z'))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const noop = () => undefined

/** The filter as the board holds it: the range and the popover are the screen's, and a change replaces them. */
function Held({ from = '', to = '', field = 'done', change = vi.fn() }: { from?: string; to?: string; field?: DateField; change?: (field: DateField, range: { from: string; to: string }) => void }) {
  const [range, setRange] = useState({ from, to, field })
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        from outside
      </button>
      <CreatedDaysFilter
        field={range.field}
        from={range.from}
        to={range.to}
        open={open}
        onOpenChange={setOpen}
        onChange={(next, picked) => {
          change(next, picked)
          setRange({ ...picked, field: next })
        }}
      />
    </>
  )
}

describe('CreatedDaysFilter', () => {
  it('follows the day the range counts when it changes from outside, as a link or a saved view sets it', () => {
    const view = render(<CreatedDaysFilter field="created" from="" to="" open={false} onOpenChange={noop} onChange={noop} />)
    expect(screen.getByRole('button', { name: 'Ngày tạo' })).toBeTruthy()
    view.rerender(<CreatedDaysFilter field="done" from="2026-12-01" to="2026-12-05" open={false} onOpenChange={noop} onChange={noop} />)
    expect(screen.getByRole('button', { name: 'Ngày duyệt: 01/12 – 05/12' })).toBeTruthy()
    // Dropped again, the filter keeps asking for the day it counted last, until the person chooses the other.
    view.rerender(<CreatedDaysFilter field="done" from="" to="" open={false} onOpenChange={noop} onChange={noop} />)
    expect(screen.getByRole('button', { name: 'Ngày duyệt' })).toBeTruthy()
    view.rerender(<CreatedDaysFilter field="created" from="" to="" open={false} onOpenChange={noop} onChange={noop} />)
    expect(screen.getByRole('button', { name: 'Ngày tạo' })).toBeTruthy()
  })

  it('shows no arrows or X before a range is set, and names the range with its day field once it is', () => {
    const view = render(<Held />)
    expect(screen.queryByRole('button', { name: 'Tháng trước' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Bỏ lọc/ })).toBeNull()
    view.unmount()
    render(<Held from="2026-11-01" to="2026-11-30" />)
    expect(screen.getByRole('button', { name: 'Ngày duyệt: Tháng trước' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Bỏ lọc ngày duyệt' })).toBeTruthy()
  })

  it('steps a whole month back and forward, never past today, and says "Kỳ" for a range that is not months', async () => {
    const change = vi.fn()
    render(<Held from="2026-11-01" to="2026-11-30" change={change} />)
    await userEvent.click(screen.getByRole('button', { name: 'Tháng trước' }))
    expect(change).toHaveBeenLastCalledWith('done', { from: '2026-10-01', to: '2026-10-31' })
    expect(screen.getByRole('button', { name: 'Ngày duyệt: Tháng 10/2026' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Tháng sau' }))
    await userEvent.click(screen.getByRole('button', { name: 'Tháng sau' }))
    expect(change).toHaveBeenLastCalledWith('done', { from: '2026-12-01', to: '2026-12-09' })
    // This month so far has nothing after it, and steps back to last month whole.
    expect((screen.getByRole('button', { name: 'Tháng sau' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Tháng trước' }))
    expect(change).toHaveBeenLastCalledWith('done', { from: '2026-11-01', to: '2026-11-30' })
  })

  it('steps a range of days by its own length and names the arrows "Kỳ trước" and "Kỳ sau"', async () => {
    const change = vi.fn()
    render(<Held from="2026-12-03" to="2026-12-09" change={change} />)
    expect((screen.getByRole('button', { name: 'Kỳ sau' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Kỳ trước' }))
    expect(change).toHaveBeenLastCalledWith('done', { from: '2026-11-26', to: '2026-12-02' })
    await userEvent.click(screen.getByRole('button', { name: 'Kỳ sau' }))
    expect(change).toHaveBeenLastCalledWith('done', { from: '2026-12-03', to: '2026-12-09' })
  })

  it('opens from outside, offers the new presets, and takes a whole month from the strip at once', async () => {
    const change = vi.fn()
    render(<Held change={change} />)
    await userEvent.click(screen.getByRole('button', { name: 'from outside' }))
    const popover = await screen.findByRole('dialog', { name: 'Ngày duyệt' })
    const presets = within(within(popover).getByRole('group', { name: 'Chọn nhanh' })).getAllByRole('button')
    expect(presets.map((button) => button.textContent)).toEqual(['Hôm nay', 'Hôm qua', '7 ngày qua', '30 ngày qua', 'Tuần này', 'Tháng này', 'Tháng trước', 'Năm nay'])
    await userEvent.click(within(popover).getByRole('button', { name: 'Tháng 10 năm 2026' }))
    expect(change).toHaveBeenLastCalledWith('done', { from: '2026-10-01', to: '2026-10-31' })
    expect(screen.queryByRole('dialog', { name: 'Ngày duyệt' })).toBeNull()
  })

  it('takes the current month up to today, disables the months to come, and steps the year back but not past this one', async () => {
    const change = vi.fn()
    render(<Held change={change} />)
    await userEvent.click(screen.getByRole('button', { name: 'from outside' }))
    const popover = await screen.findByRole('dialog', { name: 'Ngày duyệt' })
    const month = (name: string) => within(popover).getByRole('button', { name }) as HTMLButtonElement
    expect(within(popover).getByRole('button', { name: 'Năm sau' }).hasAttribute('disabled')).toBe(true)
    await userEvent.click(month('Tháng 12 năm 2026'))
    expect(change).toHaveBeenLastCalledWith('done', { from: '2026-12-01', to: '2026-12-09' })
    await userEvent.click(screen.getByRole('button', { name: 'from outside' }))
    const again = await screen.findByRole('dialog', { name: 'Ngày duyệt' })
    await userEvent.click(within(again).getByRole('button', { name: 'Năm trước' }))
    expect(within(again).getByText('2025')).toBeTruthy()
    expect((within(again).getByRole('button', { name: 'Tháng 12 năm 2025' }) as HTMLButtonElement).disabled).toBe(false)
    await userEvent.click(within(again).getByRole('button', { name: 'Tháng 2 năm 2025' }))
    expect(change).toHaveBeenLastCalledWith('done', { from: '2025-02-01', to: '2025-02-28' })
  })

  it('opens the strip on the year of the range, marks its month, and moves over the months with the arrow keys', async () => {
    render(<Held from="2025-03-01" to="2025-03-31" />)
    await userEvent.click(screen.getByRole('button', { name: 'from outside' }))
    const popover = await screen.findByRole('dialog', { name: 'Ngày duyệt' })
    expect(within(popover).getByText('2025')).toBeTruthy()
    const march = within(popover).getByRole('button', { name: 'Tháng 3 năm 2025' })
    expect(march.getAttribute('aria-pressed')).toBe('true')
    // One tab stop for the whole strip: the marked month.
    expect(within(popover).getAllByRole('button', { name: /^Tháng \d+ năm 2025$/ }).filter((button) => button.tabIndex === 0)).toEqual([march])
    march.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(within(popover).getByRole('button', { name: 'Tháng 4 năm 2025' }))
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(document.activeElement).toBe(within(popover).getByRole('button', { name: 'Tháng 2 năm 2025' }))
  })

  it('lands the focus on the preset the range is when it opens, else on the switch of the day', async () => {
    const view = render(<Held from="2026-12-03" to="2026-12-09" />)
    await userEvent.click(screen.getByRole('button', { name: 'from outside' }))
    const popover = await screen.findByRole('dialog', { name: 'Ngày duyệt' })
    expect(document.activeElement).toBe(within(popover).getByRole('button', { name: /^7 ngày qua/ }))
    await userEvent.keyboard('{Escape}')
    view.unmount()
    render(<Held />)
    await userEvent.click(screen.getByRole('button', { name: 'from outside' }))
    expect(document.activeElement).toBe(within(await screen.findByRole('dialog', { name: 'Ngày duyệt' })).getByRole('button', { name: 'Ngày tạo' }))
  })

  it('is a sheet on a phone, with the months in two rows of six', async () => {
    mockViewport(390)
    render(<Held />)
    await userEvent.click(screen.getByRole('button', { name: 'from outside' }))
    const sheet = await screen.findByRole('dialog', { name: 'Ngày duyệt' })
    expect(within(sheet).getByRole('group', { name: 'Chọn tháng' }).className).toContain('mobile:grid-cols-6')
  })
})
