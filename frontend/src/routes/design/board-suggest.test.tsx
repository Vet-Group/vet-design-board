// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SuggestSearch } from './board-suggest'

const box = (onSearch: (text: string) => void) => (
  <SuggestSearch<string>
    value=""
    onSearch={onSearch}
    label="Tìm SKU"
    placeholder="Tìm SKU"
    rows={[]}
    rowKey={(row) => row}
    renderRow={(row) => row}
    onPick={() => {}}
  />
)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('SuggestSearch', () => {
  it('sends the typed text once the typing pauses', () => {
    const onSearch = vi.fn()
    render(box(onSearch))
    fireEvent.change(screen.getByRole('combobox', { name: 'Tìm SKU' }), { target: { value: 'MUG' } })
    expect(onSearch).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(350))
    expect(onSearch).toHaveBeenCalledExactlyOnceWith('MUG')
  })

  it('sends the typed text at once when the box loses the focus, and not again after the pause', () => {
    const onSearch = vi.fn()
    render(box(onSearch))
    const input = screen.getByRole('combobox', { name: 'Tìm SKU' })
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'MUG' } })
    fireEvent.blur(input)
    expect(onSearch).toHaveBeenCalledExactlyOnceWith('MUG')
    act(() => vi.advanceTimersByTime(1000))
    expect(onSearch).toHaveBeenCalledTimes(1)
  })

  it('drops a waiting search when the box goes with its page', () => {
    window.history.pushState({}, '', '/design/board')
    const onSearch = vi.fn()
    const { unmount } = render(box(onSearch))
    fireEvent.change(screen.getByRole('combobox', { name: 'Tìm SKU' }), { target: { value: 'MUG' } })
    window.history.pushState({}, '', '/design/overview')
    unmount()
    act(() => vi.advanceTimersByTime(1000))
    expect(onSearch).not.toHaveBeenCalled()
  })

  it('sends a waiting search at once when the box goes but the page stays (the phone filter sheet closed)', () => {
    window.history.pushState({}, '', '/design/board')
    const onSearch = vi.fn()
    const { unmount } = render(box(onSearch))
    fireEvent.change(screen.getByRole('combobox', { name: 'Tìm SKU' }), { target: { value: 'cat' } })
    unmount()
    expect(onSearch).toHaveBeenCalledExactlyOnceWith('cat')
    act(() => vi.advanceTimersByTime(1000))
    expect(onSearch).toHaveBeenCalledTimes(1)
  })
})
