// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockViewport } from '@vet/ui/test-support'
import { Combobox, filterOptions, type ComboOption } from './combobox'

const OPTIONS: ComboOption[] = [
  { value: 'hoodie', label: 'Áo Hoodie', detail: 'HOD2DT · 1 điểm', group: 'Áo' },
  { value: 'tee', label: 'Áo thun', detail: 'TEE · 1 điểm', group: 'Áo' },
  { value: 'mug', label: 'Cốc sứ', detail: 'MUG · 2 điểm', group: 'Đồ gia dụng' },
  { value: 'dong', label: 'Đồng hồ treo tường', detail: 'CLK · 3 điểm', group: 'Đồ gia dụng' },
]

function Harness({ onChange = vi.fn(), initial = '', ...rest }: Partial<React.ComponentProps<typeof Combobox>> & { initial?: string }) {
  const [value, setValue] = useState(initial)
  return (
    <Combobox
      aria-label="Loại"
      options={OPTIONS}
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
      placeholder="Chọn loại"
      {...rest}
    />
  )
}

// The open list has a combobox of its own, the search box: the button is the one that is not an input.
const trigger = () => screen.getAllByRole('combobox', { name: 'Loại' }).find((box) => box.tagName === 'BUTTON') as HTMLButtonElement
const optionNames = () => within(screen.getByRole('listbox')).getAllByRole('option').map((option) => option.textContent)

afterEach(cleanup)

describe('filterOptions', () => {
  it('ignores case and Vietnamese accents, and needs every word', () => {
    expect(filterOptions(OPTIONS, 'AO').map((option) => option.value)).toEqual(['hoodie', 'tee'])
    expect(filterOptions(OPTIONS, 'dong ho').map((option) => option.value)).toEqual(['dong'])
    expect(filterOptions(OPTIONS, 'đồng').map((option) => option.value)).toEqual(['dong'])
    expect(filterOptions(OPTIONS, 'mug 2').map((option) => option.value)).toEqual(['mug'])
    expect(filterOptions(OPTIONS, 'xyz')).toEqual([])
  })

  it('lists the options of one heading together, in the order the headings first appear', () => {
    const mixed: ComboOption[] = [
      { value: 'a', label: 'A', group: 'One' },
      { value: 'b', label: 'B', group: 'Two' },
      { value: 'c', label: 'C', group: 'One' },
    ]
    expect(filterOptions(mixed, '').map((option) => option.value)).toEqual(['a', 'c', 'b'])
  })
})

const searchBox = () => screen.getAllByRole('combobox', { name: 'Loại' }).find((box) => box.tagName === 'INPUT') as HTMLInputElement

describe('Combobox', () => {
  it('shows the chosen option on its button, or the placeholder, and opens a listbox with the options under their headings', async () => {
    mockViewport(1440)
    render(<Harness />)
    expect(trigger().textContent).toBe('Chọn loại')
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
    await userEvent.click(trigger())
    expect(trigger().getAttribute('aria-expanded')).toBe('true')
    expect(optionNames()).toEqual(['Áo HoodieHOD2DT · 1 điểm', 'Áo thunTEE · 1 điểm', 'Cốc sứMUG · 2 điểm', 'Đồng hồ treo tườngCLK · 3 điểm'])
    expect(screen.getByRole('group', { name: 'Áo' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Đồ gia dụng' })).toBeTruthy()
  })

  it('narrows the list as the person types, whatever the case and the accents', async () => {
    render(<Harness />)
    await userEvent.click(trigger())
    await userEvent.keyboard('DONG')
    expect(optionNames()).toEqual(['Đồng hồ treo tườngCLK · 3 điểm'])
    await userEvent.clear(searchBox())
    await userEvent.keyboard('khong co')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByText('Không có kết quả.')).toBeTruthy()
  })

  it('moves over the options with the arrow keys, Home and End, takes one with Enter and gives the focus back', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(trigger())
    const search = searchBox()
    expect(document.activeElement).toBe(search)
    const active = () => document.getElementById(search.getAttribute('aria-activedescendant') ?? '')?.textContent
    expect(active()).toContain('Áo Hoodie')
    await userEvent.keyboard('{ArrowDown}')
    expect(active()).toContain('Áo thun')
    await userEvent.keyboard('{End}')
    expect(active()).toContain('Đồng hồ')
    await userEvent.keyboard('{ArrowDown}')
    expect(active()).toContain('Áo Hoodie')
    await userEvent.keyboard('{ArrowUp}')
    expect(active()).toContain('Đồng hồ')
    await userEvent.keyboard('{Home}{ArrowDown}{ArrowDown}{Enter}')
    expect(onChange).toHaveBeenCalledWith('mug')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(trigger().textContent).toContain('Cốc sứ')
    expect(document.activeElement).toBe(trigger())
  })

  it('closes on Escape without changing the value', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} initial="tee" />)
    await userEvent.click(trigger())
    // The chosen option is the marked one when the list opens.
    const search = searchBox()
    expect(document.getElementById(search.getAttribute('aria-activedescendant') ?? '')?.getAttribute('aria-selected')).toBe('true')
    await userEvent.keyboard('{ArrowDown}{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
    expect(trigger().textContent).toContain('Áo thun')
    expect(document.activeElement).toBe(trigger())
  })

  it('opens from the keyboard on the closed button: an arrow key, or the first letters typed', async () => {
    render(<Harness />)
    trigger().focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('listbox')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await userEvent.keyboard('c')
    expect((searchBox() as HTMLInputElement).value).toBe('c')
    // The letter narrows the list at once: "Cốc sứ" by its name, the clock by its code.
    expect(optionNames()).toEqual(['Cốc sứMUG · 2 điểm', 'Đồng hồ treo tườngCLK · 3 điểm'])
  })

  it('takes an option by a click, marks the chosen one, and opens none when it is disabled', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('option', { name: /Cốc sứ/ }))
    expect(onChange).toHaveBeenCalledWith('mug')
    await userEvent.click(trigger())
    expect(screen.getByRole('option', { name: /Cốc sứ/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('option', { name: /Áo thun/ }).getAttribute('aria-selected')).toBe('false')
    cleanup()
    render(<Harness disabled />)
    expect((trigger() as HTMLButtonElement).disabled).toBe(true)
  })

  it('marks the part of a label that the typed words matched', async () => {
    render(<Harness />)
    await userEvent.click(trigger())
    await userEvent.keyboard('thun')
    expect(within(screen.getByRole('listbox')).getByText('thun').tagName).toBe('MARK')
  })

  it('names the search box like the field and tells that the list is open, and points at the listbox only while there is one', async () => {
    render(
      <>
        <span id="field-label">Loại</span>
        <Harness aria-label={undefined} aria-labelledby="field-label" />
      </>,
    )
    expect(trigger().getAttribute('aria-controls')).toBeNull()
    await userEvent.click(trigger())
    const search = searchBox()
    expect(search.getAttribute('aria-expanded')).toBe('true')
    expect(search.getAttribute('aria-autocomplete')).toBe('list')
    expect(search.getAttribute('aria-labelledby')).toBe('field-label')
    const list = screen.getByRole('listbox')
    expect(search.getAttribute('aria-controls')).toBe(list.id)
    expect(trigger().getAttribute('aria-controls')).toBe(list.id)
    await userEvent.keyboard('khong co')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(search.getAttribute('aria-controls')).toBeNull()
    expect(trigger().getAttribute('aria-controls')).toBeNull()
  })

  it('leaves Enter and the arrows to the input method while it composes a word', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(trigger())
    fireEvent.keyDown(searchBox(), { key: 'Enter', isComposing: true })
    fireEvent.keyDown(searchBox(), { key: 'Enter', keyCode: 229 })
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('listbox')).toBeTruthy()
    fireEvent.keyDown(searchBox(), { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('hoodie')
  })

  it('takes the focus into the list on an arrow key of a keyboard when a touch screen opened it without the search box focused', async () => {
    const coarse = vi.fn(() => ({ matches: true }))
    vi.stubGlobal('matchMedia', coarse)
    try {
      render(<Harness />)
      await userEvent.click(trigger())
      expect(document.activeElement).not.toBe(searchBox())
      trigger().focus()
      await userEvent.keyboard('{ArrowDown}')
      expect(document.activeElement).toBe(searchBox())
      // Still open, with what was typed kept.
      expect(screen.getByRole('listbox')).toBeTruthy()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
