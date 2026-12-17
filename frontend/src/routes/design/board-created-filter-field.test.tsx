// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { mockViewport } from '@vet/ui/test-support'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CreatedDaysFilter } from './board-created-filter'

beforeEach(() => mockViewport(1440))
afterEach(cleanup)

describe('CreatedDaysFilter', () => {
  it('follows the day the range counts when it changes from outside, as a link or a saved view sets it', () => {
    const change = vi.fn()
    const view = render(<CreatedDaysFilter field="created" from="" to="" onChange={change} />)
    expect(screen.getByRole('button', { name: 'Ngày tạo' })).toBeTruthy()
    view.rerender(<CreatedDaysFilter field="done" from="2026-12-01" to="2026-12-05" onChange={change} />)
    expect(screen.getByRole('button', { name: 'Ngày duyệt: 01/12 – 05/12' })).toBeTruthy()
    // Dropped again, the filter keeps asking for the day it counted last, until the person chooses the other.
    view.rerender(<CreatedDaysFilter field="done" from="" to="" onChange={change} />)
    expect(screen.getByRole('button', { name: 'Ngày duyệt' })).toBeTruthy()
    view.rerender(<CreatedDaysFilter field="created" from="" to="" onChange={change} />)
    expect(screen.getByRole('button', { name: 'Ngày tạo' })).toBeTruthy()
  })
})
