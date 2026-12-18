// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatePicker, MonthPicker } from './date-picker'
import { parseTime } from './time-field'

// Monday 14 December 2026, 10:00 in Vietnam.
const monday = () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('parseTime', () => {
  it.each([
    ['9', '09:00'],
    ['17', '17:00'],
    ['930', '09:30'],
    ['1730', '17:30'],
    ['9:30', '09:30'],
    ['9h30', '09:30'],
    ['17h', '17:00'],
    ['00:00', '00:00'],
    ['23:59', '23:59'],
    [' 8:05 ', '08:05'],
  ])('reads %j as %s', (text, time) => expect(parseTime(text)).toBe(time))

  it.each(['', 'abc', '24:00', '12:60', '25', '9:3', '1:2:3', '-1'])('refuses %j', (text) => expect(parseTime(text)).toBeNull())
})

function Day({ initial = '', min, clearable }: { initial?: string; min?: string; clearable?: boolean }) {
  const [value, setValue] = useState(initial)
  return <DatePicker aria-label="Ngày" value={value} onChange={setValue} min={min} clearable={clearable} />
}
const dayButton = () => screen.getByRole('button', { name: /^Ngày/ })

describe('DatePicker', () => {
  it('says the day as dd/mm/yyyy with its weekday, or asks for one, and is named by its label and its value', () => {
    monday()
    const { unmount } = render(<Day initial="2026-12-11" />)
    expect(dayButton().textContent).toBe('T6 11/12/2026')
    expect(screen.getByRole('button', { name: 'Ngày T6 11/12/2026' })).toBe(dayButton())
    unmount()
    render(<Day />)
    expect(dayButton().textContent).toBe('Chọn ngày')
  })

  it('takes a day in one click, closes, and keeps the focus on its button', async () => {
    monday()
    render(<Day />)
    await userEvent.click(dayButton())
    const calendar = within(screen.getByRole('dialog', { name: 'Chọn ngày' }))
    expect(calendar.getByText('Tháng 12/2026')).toBeTruthy()
    // Days before today can be picked: a filter looks back as well as ahead.
    await userEvent.click(calendar.getByRole('button', { name: 'Ngày 3 tháng 12 năm 2026' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(dayButton().textContent).toBe('T5 03/12/2026')
    expect(document.activeElement).toBe(dayButton())
  })

  it('opens on the month of its value, with today marked and the chosen day pressed', async () => {
    monday()
    render(<Day initial="2027-02-09" />)
    await userEvent.click(dayButton())
    expect(screen.getByText('Tháng 2/2027')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ngày 9 tháng 2 năm 2027' }).getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ngày 9 tháng 2 năm 2027' }))
    await userEvent.click(screen.getByRole('button', { name: 'Xem tháng trước' }))
    await userEvent.click(screen.getByRole('button', { name: 'Xem tháng trước' }))
    expect(screen.getByRole('button', { name: 'Ngày 14 tháng 12 năm 2026' }).getAttribute('aria-current')).toBe('date')
  })

  it('picks with the keyboard: arrows, PageUp over a month, Enter, and Escape closes without a change', async () => {
    monday()
    render(<Day initial="2026-12-11" />)
    await userEvent.click(dayButton())
    await userEvent.keyboard('{ArrowRight}{ArrowDown}')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ngày 19 tháng 12 năm 2026' }))
    await userEvent.keyboard('{PageUp}')
    expect(screen.getByText('Tháng 11/2026')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ngày 19 tháng 11 năm 2026' }))
    await userEvent.keyboard('{Enter}')
    expect(dayButton().textContent).toBe('T5 19/11/2026')
    await userEvent.click(dayButton())
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(dayButton().textContent).toBe('T5 19/11/2026')
  })

  it('has "Hôm nay", which is off where today cannot be picked, and a day before `min` is off', async () => {
    monday()
    const { unmount } = render(<Day />)
    await userEvent.click(dayButton())
    await userEvent.click(screen.getByRole('button', { name: 'Hôm nay' }))
    expect(dayButton().textContent).toBe('T2 14/12/2026')
    unmount()
    render(<Day min="2026-12-15" />)
    await userEvent.click(dayButton())
    expect((screen.getByRole('button', { name: 'Hôm nay' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Ngày 14 tháng 12 năm 2026' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Ngày 15 tháng 12 năm 2026' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('drops its day with the button of its own, only where it is clearable, and a value that is no day reads as none', async () => {
    monday()
    const { unmount } = render(<Day initial="2026-12-11" clearable />)
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ ngày' }))
    expect(dayButton().textContent).toBe('Chọn ngày')
    expect(document.activeElement).toBe(dayButton())
    unmount()
    render(<Day initial="2026-02-31" clearable />)
    expect(dayButton().textContent).toBe('Chọn ngày')
    expect(screen.queryByRole('button', { name: 'Bỏ ngày' })).toBeNull()
  })
})

function Month({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <MonthPicker aria-label="Tháng" value={value} onChange={setValue} />
      <output>{value}</output>
    </>
  )
}
const monthButton = () => screen.getByRole('button', { name: /^Tháng/ })

describe('MonthPicker', () => {
  it('says the month, and opens twelve months of its year with the focus on the chosen one', async () => {
    monday()
    render(<Month initial="2026-10" />)
    expect(monthButton().textContent).toBe('Tháng 10/2026')
    await userEvent.click(monthButton())
    const popover = within(screen.getByRole('dialog', { name: 'Chọn tháng' }))
    expect(popover.getByRole('group', { name: 'Các tháng của năm 2026' }).querySelectorAll('button')).toHaveLength(12)
    expect(document.activeElement).toBe(popover.getByRole('button', { name: 'Tháng 10 năm 2026' }))
    expect(popover.getByRole('button', { name: 'Tháng 10 năm 2026' }).getAttribute('aria-pressed')).toBe('true')
    expect(popover.getByRole('button', { name: 'Tháng 12 năm 2026' }).getAttribute('aria-current')).toBe('date')
  })

  it('takes a month in one click and closes; the year stepper reaches another year', async () => {
    monday()
    render(<Month initial="2026-10" />)
    await userEvent.click(monthButton())
    await userEvent.click(screen.getByRole('button', { name: 'Xem năm trước' }))
    await userEvent.click(screen.getByRole('button', { name: 'Tháng 3 năm 2025' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('2025-03')
    expect(monthButton().textContent).toBe('Tháng 3/2025')
  })

  it('has "Tháng này" and "Tháng trước", the second across a year', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-05T03:00:00Z'))
    render(<Month initial="2026-10" />)
    await userEvent.click(monthButton())
    await userEvent.click(screen.getByRole('button', { name: 'Tháng trước' }))
    expect(screen.getByRole('status').textContent).toBe('2026-12')
    await userEvent.click(monthButton())
    expect(screen.getByRole('button', { name: 'Tháng trước' }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(screen.getByRole('button', { name: 'Tháng này' }))
    expect(screen.getByRole('status').textContent).toBe('2027-01')
  })

  it('moves over the months with the arrow keys, into the next and the previous year, and picks with Enter', async () => {
    monday()
    render(<Month initial="2026-12" />)
    await userEvent.click(monthButton())
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('group', { name: 'Các tháng của năm 2027' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Tháng 1 năm 2027' }))
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Tháng 7 năm 2027' }))
    await userEvent.keyboard('{PageUp}{ArrowLeft}')
    expect(screen.getByRole('group', { name: 'Các tháng của năm 2026' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Tháng 6 năm 2026' }))
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('status').textContent).toBe('2026-06')
  })
})

it.each([['1000-01', 'Xem năm trước', 'ArrowLeft'], ['9999-12', 'Xem năm sau', 'ArrowRight']])('keeps the month within the four-digit year boundary %s', async (initial, disabled, arrow) => {
  render(<Month initial={initial} />)
  await userEvent.click(monthButton())
  expect((screen.getByRole('button', { name: disabled }) as HTMLButtonElement).disabled).toBe(true)
  const focused = document.activeElement
  await userEvent.keyboard(`{${arrow}}`)
  expect(document.activeElement).toBe(focused)
  await userEvent.keyboard(disabled === 'Xem năm trước' ? '{PageUp}' : '{PageDown}')
  expect(document.activeElement).toBe(focused)
  await userEvent.keyboard('{Enter}')
  expect(screen.getByRole('status').textContent).toBe(initial)
})
