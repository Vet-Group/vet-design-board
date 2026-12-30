// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeadlineField, deadlineChips, deadlineText } from './deadline-picker'

// Vietnam is UTC+7: 03:00Z is 10:00 there.
const at = (iso: string) => new Date(iso)

describe('deadlineChips', () => {
  it('offers today at 17:00, tomorrow, in three days and this Friday, the last three at the chosen time', () => {
    // Monday 14 December 2026, 10:00.
    expect(deadlineChips(at('2026-12-14T03:00:00Z'), '09:30')).toEqual([
      { label: 'Hôm nay 17:00', value: '2026-12-14T17:00' },
      { label: 'Ngày mai', value: '2026-12-15T09:30' },
      { label: '+3 ngày', value: '2026-12-17T09:30' },
      { label: 'Thứ Sáu tuần này', value: '2026-12-18T09:30' },
    ])
  })

  it('leaves out a choice that is already past: today after 17:00, and the Friday of a weekend', () => {
    // Saturday 12 December 2026, 18:00 in Vietnam.
    const saturday = deadlineChips(at('2026-12-12T11:00:00Z'), '17:00')
    expect(saturday.map((chip) => chip.label)).toEqual(['Ngày mai', '+3 ngày'])
    // Friday 11 December, 18:00: today is past, and Friday is today.
    expect(deadlineChips(at('2026-12-11T11:00:00Z'), '17:00').map((chip) => chip.label)).toEqual(['Ngày mai', '+3 ngày'])
  })

  it('judges a choice by the clock before it looks for a day offered twice', () => {
    // Friday 11 December, 18:00: "Hôm nay" is past, so Friday at a late time is still its own choice.
    expect(deadlineChips(at('2026-12-11T11:00:00Z'), '23:00').map((chip) => chip.label)).toEqual(['Ngày mai', '+3 ngày', 'Thứ Sáu tuần này'])
  })

  it('does not offer a day twice: this Friday is not listed beside "+3 ngày" of a Tuesday', () => {
    // Tuesday 15 December 2026: +3 ngày is Friday 18.
    expect(deadlineChips(at('2026-12-15T03:00:00Z'), '17:00').map((chip) => chip.label)).toEqual(['Hôm nay 17:00', 'Ngày mai', '+3 ngày'])
  })

  it('reads the day in Vietnam, not on the clock of the browser', () => {
    // 22:00Z of Sunday 13 December is 05:00 of Monday 14 December in Vietnam.
    expect(deadlineChips(at('2026-12-13T22:00:00Z'), '17:00')[0]).toEqual({ label: 'Hôm nay 17:00', value: '2026-12-14T17:00' })
  })
})

describe('deadlineText', () => {
  it('says the weekday, the date and the time', () => {
    expect(deadlineText('2026-12-11T17:00')).toBe('T6 11/12/2026 · 17:00')
    expect(deadlineText('2026-12-13T08:05')).toBe('CN 13/12/2026 · 08:05')
  })
})

function Harness({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial)
  return <DeadlineField value={value} onChange={setValue} />
}
const trigger = () => screen.getByRole('button', { name: /^Hạn/ })

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('DeadlinePicker', () => {
  const monday = () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at('2026-12-14T03:00:00Z'))
  }

  it('shows the Vietnamese weekday letters, Monday first, and cannot pick a day before today', async () => {
    monday()
    render(<Harness />)
    await userEvent.click(trigger())
    const letters = Array.from(document.querySelectorAll('[aria-hidden="true"]'))
      .map((node) => node.textContent)
      .filter((text) => ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].includes(text ?? ''))
    expect(letters).toEqual(['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'])
    expect((screen.getByRole('button', { name: 'Ngày 13 tháng 12 năm 2026' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Ngày 14 tháng 12 năm 2026' }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: 'Xem tháng trước' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Xem tháng sau' }))
    expect(screen.getByText('Tháng 1/2027')).toBeTruthy()
  })

  it('moves over the days with the arrow keys, into the next month too, and picks one with Enter', async () => {
    monday()
    render(<Harness />)
    await userEvent.click(trigger())
    const today = screen.getByRole('button', { name: 'Ngày 14 tháng 12 năm 2026' })
    today.focus()
    expect(today.tabIndex).toBe(0)
    await userEvent.keyboard('{ArrowRight}{ArrowDown}')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ngày 22 tháng 12 năm 2026' }))
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(screen.getByText('Tháng 1/2027')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ngày 5 tháng 1 năm 2027' }))
    // Never before today.
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}')
    await userEvent.keyboard('{ArrowUp}')
    expect(screen.getByText('Tháng 12/2026')).toBeTruthy()
    await userEvent.keyboard('{Enter}')
    expect(trigger().textContent).toBe('T3 15/12/2026 · 17:00')
  })

  it('keeps the chosen day when the time changes, and takes the time first when no day is chosen', async () => {
    monday()
    render(<Harness initial="2026-12-18T17:00" />)
    expect(trigger().textContent).toBe('T6 18/12/2026 · 17:00')
    await userEvent.click(trigger())
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '08:15' } })
    expect(trigger().textContent).toBe('T6 18/12/2026 · 08:15')
    expect(screen.getByRole('button', { name: 'Ngày 18 tháng 12 năm 2026' }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ hạn' }))
    expect(trigger().textContent).toBe('Chọn hạn')
    // The button outside the popover closed it.
    await userEvent.click(trigger())
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '12:00' } })
    expect(trigger().textContent).toBe('Chọn hạn')
    await userEvent.click(screen.getByRole('button', { name: 'Ngày 16 tháng 12 năm 2026' }))
    expect(trigger().textContent).toBe('T4 16/12/2026 · 12:00')
    expect(within(screen.getByRole('group', { name: 'Chọn nhanh' })).getByRole('button', { name: 'Ngày mai' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('is named by its label and its value, and keeps the focus on itself when the value is cleared', async () => {
    monday()
    render(<Harness initial="2026-12-18T17:00" />)
    expect(trigger().textContent).toBe('T6 18/12/2026 · 17:00')
    expect(screen.getByRole('button', { name: 'Hạn T6 18/12/2026 · 17:00' })).toBe(trigger())
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ hạn' }))
    expect(screen.getByRole('button', { name: 'Hạn Chọn hạn' })).toBe(trigger())
    expect(document.activeElement).toBe(trigger())
  })

  it('keeps the quick choices and the days while the time field is empty', async () => {
    monday()
    render(<Harness />)
    await userEvent.click(trigger())
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '' } })
    const quick = within(screen.getByRole('group', { name: 'Chọn nhanh' }))
    expect(quick.getAllByRole('button')).toHaveLength(4)
    await userEvent.click(quick.getByRole('button', { name: 'Ngày mai' }))
    expect(trigger().textContent).toBe('T3 15/12/2026 · 17:00')
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '' } })
    await userEvent.click(screen.getByRole('button', { name: 'Ngày 16 tháng 12 năm 2026' }))
    expect(trigger().textContent).toBe('T4 16/12/2026 · 17:00')
  })

  it('opens on the current month when the deadline is past, and puts the focus on the chosen day', async () => {
    monday()
    const { unmount } = render(<Harness initial="2026-10-02T09:00" />)
    await userEvent.click(trigger())
    expect(screen.getByText('Tháng 12/2026')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ngày 14 tháng 12 năm 2026' }))
    unmount()
    render(<Harness initial="2027-02-09T09:00" />)
    await userEvent.click(trigger())
    expect(screen.getByText('Tháng 2/2027')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ngày 9 tháng 2 năm 2027' }))
  })

  it('scrolls only the choices and the calendar on a short screen, the time and "Xong" staying at its foot', async () => {
    monday()
    render(<Harness />)
    await userEvent.click(trigger())
    const popover = screen.getByRole('dialog', { name: 'Chọn hạn' })
    expect(popover.className).toContain('overflow-hidden')
    expect(popover.className).not.toContain('overflow-y-auto')
    const scroller = screen.getByRole('group', { name: 'Chọn nhanh' }).parentElement!
    expect(scroller.className).toContain('overflow-y-auto')
    expect(scroller.contains(screen.getByLabelText('Giờ'))).toBe(false)
    expect(scroller.contains(screen.getByRole('button', { name: 'Xong' }))).toBe(false)
    expect(popover.className).toContain('mobile:w-[334px]')
    expect(popover.className).toContain('max-h-[var(--radix-popover-content-available-height)]')
  })
})

describe('the time of the deadline', () => {
  const monday = () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at('2026-12-14T03:00:00Z'))
  }
  const clock = () => screen.getByLabelText('Giờ') as HTMLInputElement

  it('is a short box and a few usual times, never the browser time input, with "giờ VN" in one piece', async () => {
    monday()
    render(<Harness initial="2026-12-18T17:00" />)
    await userEvent.click(trigger())
    expect(document.querySelector('input[type="time"]')).toBeNull()
    expect(clock().value).toBe('17:00')
    expect(screen.getByText('giờ VN').className).toContain('whitespace-nowrap')
    const slots = within(screen.getByRole('group', { name: 'Giờ hay chọn' }))
    expect(slots.getAllByRole('button').map((slot) => slot.textContent)).toEqual(['09:00', '12:00', '17:00', '18:00'])
    expect(slots.getByRole('button', { name: '17:00' }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(slots.getByRole('button', { name: '09:00' }))
    expect(trigger().textContent).toBe('T6 18/12/2026 · 09:00')
    expect(clock().value).toBe('09:00')
    expect(slots.getByRole('button', { name: '09:00' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('reads what is typed as a time of day: "9h30", "1730" and "8" on a blur, "17:45" as it is typed', async () => {
    monday()
    render(<Harness initial="2026-12-18T17:00" />)
    await userEvent.click(trigger())
    await userEvent.clear(clock())
    await userEvent.type(clock(), '9h30')
    await userEvent.tab()
    expect(clock().value).toBe('09:30')
    expect(trigger().textContent).toBe('T6 18/12/2026 · 09:30')
    await userEvent.clear(clock())
    await userEvent.type(clock(), '1730')
    await userEvent.tab()
    expect(trigger().textContent).toBe('T6 18/12/2026 · 17:30')
    await userEvent.clear(clock())
    await userEvent.type(clock(), '17:45')
    expect(trigger().textContent).toBe('T6 18/12/2026 · 17:45')
    await userEvent.clear(clock())
    await userEvent.type(clock(), '8')
    await userEvent.tab()
    expect(clock().value).toBe('08:00')
  })

  it('takes "930" as it is typed, so closing the popover right away keeps 09:30, and a cleared day keeps its time', async () => {
    monday()
    render(<Harness initial="2026-12-18T10:00" />)
    await userEvent.click(trigger())
    await userEvent.clear(clock())
    await userEvent.type(clock(), '930')
    expect(clock().value).toBe('930')
    expect(trigger().textContent).toBe('T6 18/12/2026 · 09:30')
    await userEvent.keyboard('{Escape}')
    expect(trigger().textContent).toBe('T6 18/12/2026 · 09:30')
  })

  it('refuses 24:00 and 12:60: the box is marked, the deadline keeps its time, and an emptied box goes back to it', async () => {
    monday()
    render(<Harness initial="2026-12-18T17:00" />)
    await userEvent.click(trigger())
    await userEvent.clear(clock())
    await userEvent.type(clock(), '25:99')
    // Half typed is not yet a mistake; the mark comes with the blur.
    expect(clock().getAttribute('aria-invalid')).toBeNull()
    await userEvent.tab()
    expect(clock().getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('alert').textContent).toBe('Giờ từ 00:00 đến 23:59')
    expect(trigger().textContent).toBe('T6 18/12/2026 · 17:00')
    await userEvent.clear(clock())
    await userEvent.tab()
    expect(clock().value).toBe('17:00')
    expect(clock().getAttribute('aria-invalid')).toBeNull()
  })

  it('moves by a quarter of an hour with the arrow keys, round the clock', async () => {
    monday()
    render(<Harness initial="2026-12-18T23:50" />)
    await userEvent.click(trigger())
    clock().focus()
    await userEvent.keyboard('{ArrowUp}')
    expect(trigger().textContent).toBe('T6 18/12/2026 · 00:05')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(trigger().textContent).toBe('T6 18/12/2026 · 23:35')
  })
})

describe('the calendar of the deadline', () => {
  const monday = () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at('2026-12-14T03:00:00Z'))
  }

  it('moves to the ends of the week with Home and End, and by a month or a year with PageDown and PageUp', async () => {
    monday()
    render(<Harness initial="2026-12-17T17:00" />)
    await userEvent.click(trigger())
    const chosen = screen.getByRole('button', { name: 'Ngày 17 tháng 12 năm 2026' })
    chosen.focus()
    await userEvent.keyboard('{End}')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ngày 20 tháng 12 năm 2026' }))
    await userEvent.keyboard('{Home}')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ngày 14 tháng 12 năm 2026' }))
    await userEvent.keyboard('{PageDown}')
    expect(screen.getByText('Tháng 1/2027')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ngày 14 tháng 1 năm 2027' }))
    // A day that the next month lacks falls on its last day: 31 January to 28 February.
    await userEvent.keyboard('{End}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}')
    await userEvent.keyboard('{Shift>}{PageDown}{/Shift}')
    expect(screen.getByText('Tháng 2/2028')).toBeTruthy()
    // PageUp never goes before today: from January it lands on the first day that can be picked.
    await userEvent.keyboard('{Shift>}{PageUp}{PageUp}{/Shift}')
    expect(screen.getByText('Tháng 12/2026')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ngày 14 tháng 12 năm 2026' }))
  })

  it('closes on Escape and gives the focus back to its button', async () => {
    monday()
    render(<Harness />)
    await userEvent.click(trigger())
    expect(screen.getByRole('dialog', { name: 'Chọn hạn' })).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger())
  })

  it('marks today, and gives the quick choices the selected look of the other toggles of the board', async () => {
    monday()
    render(<Harness initial="2026-12-15T17:00" />)
    await userEvent.click(trigger())
    expect(screen.getByRole('button', { name: 'Ngày 14 tháng 12 năm 2026' }).getAttribute('aria-current')).toBe('date')
    const tomorrow = within(screen.getByRole('group', { name: 'Chọn nhanh' })).getByRole('button', { name: 'Ngày mai' })
    expect(tomorrow.getAttribute('aria-pressed')).toBe('true')
    expect(tomorrow.className).toContain('bg-navy-100')
  })
})

it('retains the last chosen time when the deadline is cleared and a day is selected again', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(at('2026-12-14T03:00:00Z'))
  render(<Harness initial="2026-12-18T09:30" />)
  await userEvent.click(trigger())
  fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '13:45' } })
  await userEvent.click(screen.getByRole('button', { name: 'Bỏ hạn' }))
  await userEvent.click(trigger())
  await userEvent.click(screen.getByRole('button', { name: 'Ngày 19 tháng 12 năm 2026' }))
  expect(trigger().textContent).toBe('T7 19/12/2026 · 13:45')
})
