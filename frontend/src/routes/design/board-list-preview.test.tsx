// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ListCoverPreview, PREVIEW_DELAY_MS } from './board-list-preview'

const COVER = 'https://thumb.example.test/site/abc/cover/1.webp'

/** `matchMedia` with the pointer a finger (`coarse`) or a mouse. */
function pointer(coarse: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: coarse && query.includes('coarse'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
}

function renderCell(cover: string | null = COVER) {
  render(
    <ListCoverPreview cover={cover}>
      <button type="button">VETA-057</button>
    </ListCoverPreview>,
  )
  return screen.getByRole('button', { name: 'VETA-057' })
}

const preview = () => document.body.querySelector('span[aria-hidden] img')
const rest = () => act(() => void vi.advanceTimersByTime(PREVIEW_DELAY_MS))

beforeEach(() => {
  vi.useFakeTimers()
  pointer(false)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('ListCoverPreview', () => {
  it('shows the cover large after a rest of the pointer, hidden from assistive technology, and hides it on leave', () => {
    const cell = renderCell()
    fireEvent.pointerEnter(cell, { pointerType: 'mouse' })
    expect(preview()).toBeNull()
    act(() => void vi.advanceTimersByTime(PREVIEW_DELAY_MS - 1))
    expect(preview()).toBeNull()
    act(() => void vi.advanceTimersByTime(1))
    expect(preview()?.getAttribute('src')).toBe(COVER)
    expect(preview()?.closest('[aria-hidden="true"]')).not.toBeNull()
    fireEvent.pointerLeave(cell, { pointerType: 'mouse' })
    expect(preview()).toBeNull()
  })

  it('shows nothing when the pointer leaves before the rest is over', () => {
    const cell = renderCell()
    fireEvent.pointerEnter(cell, { pointerType: 'mouse' })
    fireEvent.pointerLeave(cell, { pointerType: 'mouse' })
    rest()
    expect(preview()).toBeNull()
  })

  it('shows for the keyboard focus, hides on blur and on Escape', async () => {
    vi.useRealTimers()
    const user = userEvent.setup()
    const cell = renderCell()
    await user.tab()
    expect(document.activeElement).toBe(cell)
    await new Promise((resolve) => setTimeout(resolve, PREVIEW_DELAY_MS + 50))
    expect(preview()).not.toBeNull()
    await user.keyboard('{Escape}')
    expect(preview()).toBeNull()
    await user.tab({ shift: true })
    await user.tab()
    await new Promise((resolve) => setTimeout(resolve, PREVIEW_DELAY_MS + 50))
    expect(preview()).not.toBeNull()
    await user.tab()
    expect(preview()).toBeNull()
  })

  it('shows nothing for a focus a click made, as when the sheet it opens gives the focus back', async () => {
    vi.useRealTimers()
    const cell = renderCell()
    await userEvent.setup().click(cell)
    await new Promise((resolve) => setTimeout(resolve, PREVIEW_DELAY_MS + 50))
    expect(preview()).toBeNull()
  })

  it('hides on Escape while only the pointer is on the cell', () => {
    const cell = renderCell()
    fireEvent.pointerEnter(cell, { pointerType: 'mouse' })
    rest()
    expect(preview()).not.toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(preview()).toBeNull()
  })

  it('hides on a click, which opens the task', () => {
    const cell = renderCell()
    fireEvent.pointerEnter(cell, { pointerType: 'mouse' })
    rest()
    fireEvent.click(cell)
    expect(preview()).toBeNull()
  })

  it('shows nothing for a row without a cover, for a touch pen or finger, or on a touch screen', () => {
    const none = renderCell(null)
    fireEvent.pointerEnter(none, { pointerType: 'mouse' })
    rest()
    expect(preview()).toBeNull()
    cleanup()

    const finger = renderCell()
    fireEvent.pointerEnter(finger, { pointerType: 'touch' })
    rest()
    expect(preview()).toBeNull()
    cleanup()

    pointer(true)
    const coarse = renderCell()
    fireEvent.pointerEnter(coarse, { pointerType: 'mouse' })
    rest()
    expect(preview()).toBeNull()
  })

  it('hides on a resize of the window, and where neither side of the cell has room', () => {
    const cell = renderCell()
    fireEvent.pointerEnter(cell, { pointerType: 'mouse' })
    rest()
    expect(preview()).not.toBeNull()
    fireEvent(window, new Event('resize'))
    expect(preview()).toBeNull()

    vi.stubGlobal('innerHeight', 100)
    fireEvent.pointerEnter(cell, { pointerType: 'mouse' })
    rest()
    expect(preview()).toBeNull()
  })

  it('shows a new cover of the row again after one failed', () => {
    const { rerender } = render(
      <ListCoverPreview cover={COVER}>
        <button type="button">VETA-057</button>
      </ListCoverPreview>,
    )
    const cell = screen.getByRole('button', { name: 'VETA-057' })
    fireEvent.pointerEnter(cell, { pointerType: 'mouse' })
    rest()
    fireEvent.error(preview()!)
    rerender(
      <ListCoverPreview cover="https://thumb.example.test/site/abc/cover/2.webp">
        <button type="button">VETA-057</button>
      </ListCoverPreview>,
    )
    fireEvent.pointerEnter(cell, { pointerType: 'mouse' })
    rest()
    expect(preview()?.getAttribute('src')).toBe('https://thumb.example.test/site/abc/cover/2.webp')
  })

  it('leaves no broken picture when the cover fails to load', () => {
    const cell = renderCell()
    fireEvent.pointerEnter(cell, { pointerType: 'mouse' })
    rest()
    fireEvent.error(preview()!)
    expect(preview()).toBeNull()
    fireEvent.pointerEnter(cell, { pointerType: 'mouse' })
    rest()
    expect(preview()).toBeNull()
  })
})
