// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { LoadBar } from './load-bar'

afterEach(cleanup)

it.each([
  [3, 6, '50%', '6'],
  [6, 6, '100%', '6'],
  [0, 0, '0%', '1'],
])('shows %i against the most, %i', (value, most, width, max) => {
  render(<LoadBar value={value} most={most} label="An, đang làm" />)
  const bar = screen.getByRole('meter', { name: 'An, đang làm' })
  expect(bar.getAttribute('aria-valuenow')).toBe(String(value))
  expect(bar.getAttribute('aria-valuemax')).toBe(max)
  expect((bar.firstElementChild as HTMLElement).style.width).toBe(width)
  // A count, with no limit beside it.
  expect(bar.parentElement!.textContent).toBe(String(value))
})
