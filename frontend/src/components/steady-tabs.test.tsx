// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { SteadyTabs } from './steady-tabs'

afterEach(cleanup)

const TABS = [
  { key: 'all', label: 'Tất cả', count: 1208 },
  { key: 'todo', label: 'Mới, chờ nhận', count: null },
  { key: 'other', label: 'Khác' },
]

it('shows how many each tab holds, marks the one in view and gives the key of the one pressed', async () => {
  const onChange = vi.fn()
  render(<SteadyTabs label="Nhóm việc" tabs={TABS} value="all" onChange={onChange} />)
  expect(screen.getAllByRole('button').map((tab) => [tab.textContent, tab.getAttribute('aria-pressed')])).toEqual([
    ['Tất cả1.208', 'true'],
    ['Mới, chờ nhận', 'false'],
    ['Khác', 'false'],
  ])
  await userEvent.click(screen.getByRole('button', { name: 'Khác' }))
  expect(onChange).toHaveBeenCalledExactlyOnceWith('other')
})

it('keeps the width of each tab in its bold weight, chosen or not', () => {
  render(<SteadyTabs label="Nhóm việc" tabs={TABS} value="all" onChange={vi.fn()} />)
  for (const { label } of TABS) {
    const words = screen.getByText(label)
    expect(words.getAttribute('data-label')).toBe(label)
    expect(words.className).toContain('after:font-semibold')
  }
})
