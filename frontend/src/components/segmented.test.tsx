// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { Segmented } from './segmented'

afterEach(cleanup)

it('marks the choice in force and gives the key of the one pressed', async () => {
  const onChange = vi.fn()
  render(<Segmented label="Kiểu xem" value="list" onChange={onChange} options={[{ key: 'list', label: 'Danh sách' }, { key: 'gallery', label: 'Ảnh' }]} />)
  expect(screen.getByRole('group', { name: 'Kiểu xem' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Danh sách' }).getAttribute('aria-pressed')).toBe('true')
  await userEvent.click(screen.getByRole('button', { name: 'Ảnh' }))
  expect(onChange).toHaveBeenCalledExactlyOnceWith('gallery')
})

it('keeps a choice that cannot be made in reach, with its reason, and makes nothing of a press', async () => {
  const onChange = vi.fn()
  render(<Segmented strong label="Cách so" value="side" onChange={onChange} options={[{ key: 'side', label: 'Cạnh nhau' }, { key: 'over', label: 'Chồng lên nhau', off: 'Cần hai ảnh' }]} />)
  const over = screen.getByRole('button', { name: 'Chồng lên nhau: Cần hai ảnh' })
  expect([over.getAttribute('aria-disabled'), over.title, over.hasAttribute('disabled')]).toEqual(['true', 'Cần hai ảnh', false])
  await userEvent.click(over)
  expect(onChange).not.toHaveBeenCalled()
})
