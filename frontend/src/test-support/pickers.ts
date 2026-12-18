import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const startsWith = (name: string): RegExp => new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)

/** Opens the month picker named `name` and takes `month` (`YYYY-MM`), stepping the year to it first. */
export async function pickMonth(name: string, month: string): Promise<void> {
  await userEvent.click(screen.getByRole('button', { name: startsWith(name) }))
  const popover = await screen.findByRole('dialog', { name: 'Chọn tháng' })
  const [year, number] = month.split('-').map(Number) as [number, number]
  const shown = () => Number(within(popover).getByRole('group', { name: /^Các tháng của năm/ }).getAttribute('aria-label')?.slice(-4))
  while (shown() !== year) await userEvent.click(within(popover).getByRole('button', { name: shown() < year ? 'Xem năm sau' : 'Xem năm trước' }))
  await userEvent.click(within(popover).getByRole('button', { name: `Tháng ${number} năm ${year}` }))
}

/** Opens the day picker named `name` and takes `day` (`YYYY-MM-DD`), stepping the months to it first. */
export async function pickDay(name: string, day: string): Promise<void> {
  await userEvent.click(screen.getByRole('button', { name: startsWith(name) }))
  const popover = await screen.findByRole('dialog', { name: 'Chọn ngày' })
  pickDayIn(popover, day)
}

/**
 * Takes `day` on the calendar inside `popover`, stepping the months to it first. It reads the buttons by their labels from
 * the DOM: a role query over a popover that sits in a whole board costs about a second each in jsdom, and a pointer click on it ten.
 */
export function pickDayIn(popover: HTMLElement, day: string): void {
  const target = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7))
  const button = (label: string) => popover.querySelector<HTMLElement>(`button[aria-label="${label}"]`) as HTMLElement
  const shown = () => {
    const label = popover.querySelector('[role="group"][aria-label^="Tháng"]')?.getAttribute('aria-label') ?? ''
    return Number(label.slice(-4)) * 12 + Number(label.slice(6, label.indexOf('/')))
  }
  while (shown() !== target) fireEvent.click(button(shown() < target ? 'Xem tháng sau' : 'Xem tháng trước'))
  const [year, month, date] = day.split('-').map(Number)
  fireEvent.click(button(`Ngày ${date} tháng ${month} năm ${year}`))
}
