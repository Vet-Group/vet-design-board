// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { DeadlinePicker } from './deadline-picker'
import { TimeField } from './time-field'

function Harness() {
  const [value, setValue] = useState('2026-12-18T10:00')
  return <><DeadlinePicker value={value} onChange={setValue} /><button>Outside</button><output>{value}</output></>
}

afterEach(() => { cleanup(); vi.useRealTimers() })

it.each([['8', '08:00'], ['17', '17:00'], ['930', '09:30']])('keeps %s when a pointer down outside dismisses the popover', async (typed, expected) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  render(<Harness />)
  await userEvent.click(screen.getByRole('button', { name: /^T6/ }))
  const input = screen.getByLabelText('Giờ')
  await userEvent.clear(input)
  await userEvent.type(input, typed)
  await new Promise((resolve) => setTimeout(resolve, 10))
  fireEvent.pointerDown(document.body, { pointerType: 'mouse', button: 0 })
  fireEvent.click(document.body)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByRole('status').textContent).toBe(`2026-12-18T${expected}`)
})

it('does not dismiss an invalid time as the last valid prefix or finish it silently', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  render(<Harness />)
  await userEvent.click(screen.getByRole('button', { name: /^T6/ }))
  const input = screen.getByLabelText('Giờ')
  await userEvent.clear(input)
  await userEvent.type(input, '12:60')
  await new Promise((resolve) => setTimeout(resolve, 10))
  fireEvent.pointerDown(document.body, { pointerType: 'mouse', button: 0 })
  fireEvent.click(document.body)
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect((screen.getByRole('button', { name: 'Xong' }) as HTMLButtonElement).disabled).toBe(true)
  await userEvent.clear(input)
  await userEvent.type(input, '12:30')
  await userEvent.click(screen.getByRole('button', { name: 'Xong' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByRole('status').textContent).toBe('2026-12-18T12:30')
})

it('keeps the typed digits and caret intact while publishing valid short and long times', async () => {
  function Field() { const [value, setValue] = useState('10:00'); return <><TimeField id="time" value={value} onChange={setValue} /><output>{value}</output></> }
  render(<Field />)
  const input = screen.getByLabelText('Giờ') as HTMLInputElement
  await userEvent.clear(input)
  await userEvent.type(input, '1730')
  expect(input.value).toBe('1730')
  expect(input.selectionStart).toBe(4)
  expect(screen.getByRole('status').textContent).toBe('17:30')
  input.setSelectionRange(2, 3)
  await userEvent.keyboard('4')
  expect(input.value).toBe('1740')
  expect(input.selectionStart).toBe(3)
  expect(screen.getByRole('status').textContent).toBe('17:40')
})

it.each([['8', '08:00'], ['17', '17:00']])('keeps %s through a full outside mouse pointer sequence', async (typed, expected) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  render(<Harness />)
  await userEvent.click(screen.getByRole('button', { name: /^T6/ }))
  await userEvent.clear(screen.getByLabelText('Giờ'))
  await userEvent.type(screen.getByLabelText('Giờ'), typed)
  await userEvent.pointer({ target: document.body, keys: '[MouseLeft]' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByRole('status').textContent).toBe(`2026-12-18T${expected}`)
})
