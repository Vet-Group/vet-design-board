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
