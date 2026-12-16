// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DESIGNER, SELLER, round } from '../test-support/design-board-fixtures'
import type { DesignPin } from '../types/design-board'
import { FixedChecklist, pinnedRound, RoundPins } from './design-round-pins'

const runs = { add: vi.fn(), remove: vi.fn() }
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useAddDesignPin: () => ({ run: runs.add, busy: false }),
  useRemoveDesignPin: () => ({ run: runs.remove, busy: false }),
}))

const A = '/private/files/a.png'
const B = '/private/files/b.png'
const pin = (extra: Partial<DesignPin>): DesignPin => ({
  name: 'p1',
  file_url: A,
  x: 0.25,
  y: 0.75,
  note: 'Chữ lệch',
  author: SELLER,
  author_name: 'Seller One',
  creation: '2026-12-02 10:00:00',
  mine: 0,
  ...extra,
})

function show({ pins = [] as DesignPin[], canPin = false, files = `${A}\n${B}\n/private/files/brief.pdf` } = {}) {
  const onChanged = vi.fn()
  render(<RoundPins task="DT-0001" round={round({ round_no: 2, result_files: files, pins })} canPin={canPin} onChanged={onChanged} />)
  return onChanged
}

const imageButton = () => screen.getAllByRole('button', { name: 'Bấm vào ảnh để ghim, Enter để ghim ở giữa' })[0]!

beforeEach(() => {
  runs.add.mockReset()
  runs.remove.mockReset()
})
afterEach(cleanup)

describe('RoundPins', () => {
  it('shows nothing without pins or the right to pin', () => {
    const { container } = render(<RoundPins task="DT-0001" round={round({ result_files: A })} canPin={false} onChanged={vi.fn()} />)
    expect(container.textContent).toBe('')
  })

  it('gives the pin toggle a phone-sized height', () => {
    show({ canPin: true })
    expect(screen.getByRole('button', { name: 'Ghim ý kiến' }).className).toContain('mobile:h-11')
  })

  it('draws numbered pins where they were put and lists their notes with who pinned them', () => {
    show({ pins: [pin({}), pin({ name: 'p2', file_url: B, x: 0.5, y: 0.1, note: 'Màu nhạt', author: DESIGNER, author_name: null })] })
    const first = screen.getByRole('button', { name: 'Ghim 1: Chữ lệch' })
    expect([first.style.left, first.style.top]).toEqual(['25%', '75%'])
    expect(screen.getByRole('button', { name: 'Ghim 2: Màu nhạt' }).style.left).toBe('50%')
    const items = within(screen.getByRole('list', { name: 'Ghim lần 2' })).getAllByRole('listitem')
    expect(items[0]!.textContent).toContain('ảnh 1')
    expect(items[0]!.textContent).toContain('Chữ lệch')
    expect(items[0]!.textContent).toContain('Seller One')
    expect(items[1]!.textContent).toContain('ảnh 2')
    expect(items[1]!.textContent).toContain(DESIGNER)
    expect(screen.queryByRole('button', { name: 'Ghim ý kiến' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Xoá ghim' })).toBeNull()
    fireEvent.click(first)
    expect(document.activeElement).toBe(items[0])
  })

  it('pins the point clicked with a note', async () => {
    runs.add.mockResolvedValue('p9')
    const onChanged = show({ canPin: true })
    const toggle = screen.getByRole('button', { name: 'Ghim ý kiến' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    await userEvent.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    // Only the two images can be pinned, not the PDF.
    expect(screen.getAllByRole('button', { name: 'Bấm vào ảnh để ghim, Enter để ghim ở giữa' })).toHaveLength(2)
    const image = imageButton().querySelector('img')!
    image.getBoundingClientRect = () => ({ left: 100, top: 50, width: 200, height: 100, right: 300, bottom: 150, x: 100, y: 50, toJSON: () => ({}) })
    fireEvent.click(imageButton(), { clientX: 150, clientY: 125, detail: 1 })
    const note = screen.getByRole('textbox', { name: 'Ghi chú ghim 1 · ảnh 1' })
    expect(document.activeElement).toBe(note)
    expect(screen.getByRole('button', { name: 'Lưu ghim' })).toHaveProperty('disabled', true)
    await userEvent.type(note, 'Viền dày quá')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu ghim' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith('Đã thêm ghim 1'))
    expect(runs.add).toHaveBeenCalledWith({ task: 'DT-0001', round_no: 2, file_url: A, x: 0.25, y: 0.75, note: 'Viền dày quá' })
    // The note box is gone: the focus is back on the image, not lost to the page.
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
    expect(document.activeElement).toBe(imageButton())
  })

  it('stops pinning when the right to pin goes while a pin is being written', async () => {
    const props = { task: 'DT-0001', round: round({ round_no: 2, result_files: A, pins: [pin({})] }), onChanged: vi.fn() }
    const { rerender } = render(<RoundPins {...props} canPin />)
    await userEvent.click(screen.getByRole('button', { name: 'Ghim ý kiến' }))
    fireEvent.click(imageButton(), { clientX: 0, clientY: 0, detail: 1 })
    expect(screen.getByRole('textbox')).toBeTruthy()
    rerender(<RoundPins {...props} canPin={false} />)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Bấm vào ảnh để ghim, Enter để ghim ở giữa' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Ghim 2 mới/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Ghim 1: Chữ lệch' })).toBeTruthy()
  })

  it('drops a new pin on Escape without saving it', async () => {
    show({ canPin: true })
    await userEvent.click(screen.getByRole('button', { name: 'Ghim ý kiến' }))
    fireEvent.click(imageButton(), { clientX: 0, clientY: 0, detail: 1 })
    await userEvent.type(screen.getByRole('textbox'), 'x')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(document.activeElement).toBe(imageButton())
    expect(runs.add).not.toHaveBeenCalled()
  })

  it('pins the middle from the keyboard and moves it with the arrow keys', async () => {
    runs.add.mockResolvedValue('p9')
    show({ canPin: true, files: A })
    await userEvent.click(screen.getByRole('button', { name: 'Ghim ý kiến' }))
    imageButton().focus()
    await userEvent.keyboard('{Enter}')
    const marker = await screen.findByRole('button', { name: /^Ghim 1 mới/ })
    await waitFor(() => expect(document.activeElement).toBe(marker))
    expect([marker.style.left, marker.style.top]).toEqual(['50%', '50%'])
    await userEvent.keyboard('{ArrowRight}{ArrowUp}')
    expect([marker.style.left, marker.style.top]).toEqual(['52%', '48%'])
    await userEvent.keyboard('{Enter}')
    // One image: the note does not say which.
    await userEvent.type(screen.getByRole('textbox', { name: 'Ghi chú ghim 1' }), 'Giữa')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu ghim' }))
    await waitFor(() => expect(runs.add).toHaveBeenCalledWith(expect.objectContaining({ x: 0.52, y: 0.48, note: 'Giữa' })))
  })

  it('offers to delete only the person own pins while they may pin', async () => {
    runs.remove.mockResolvedValue(null)
    const onChanged = show({ canPin: true, pins: [pin({ mine: 1 }), pin({ name: 'p2', note: 'Khác' })] })
    const remove = screen.getAllByRole('button', { name: 'Xoá ghim' })
    expect(remove).toHaveLength(1)
    await userEvent.click(remove[0]!)
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith('Đã xoá ghim'))
    expect(runs.remove).toHaveBeenCalledWith({ task: 'DT-0001', pin: 'p1' })
    // Its button goes with the pin: the focus is on the toggle, not lost to the page.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ghim ý kiến' }))
    cleanup()
    show({ pins: [pin({ mine: 1 })] })
    expect(screen.queryByRole('button', { name: 'Xoá ghim' })).toBeNull()
  })
})

describe('fixed pins', () => {
  it('marks a pin the designer fixed in the round list', () => {
    show({ pins: [pin({ resolved_at: '2026-12-03 09:00:00' }), pin({ name: 'p2', note: 'Màu nhạt' })] })
    const items = within(screen.getByRole('list', { name: 'Ghim lần 2' })).getAllByRole('listitem')
    expect(within(items[0]!).getByText('Đã sửa')).toBeTruthy()
    expect(within(items[1]!).queryByText('Đã sửa')).toBeNull()
  })

  it('lists the notes of the earlier round as fixed or not, with the count and the image of each', () => {
    const pins = [pin({ resolved_at: '2026-12-03 09:00:00' }), pin({ name: 'p2', file_url: B, note: 'Màu nhạt' })]
    const view = render(<FixedChecklist round={round({ round_no: 1, result_files: `${A}\n${B}`, pins })} />)
    const block = screen.getByRole('region', { name: 'Ý góp ý lần 1' })
    expect(within(block).getByRole('heading').textContent).toBe('Ý góp ý lần 1: đã sửa 1/2')
    const items = within(block).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual(['1Ghim 1: ảnh 1 · Chữ lệchĐã sửa', '2Ghim 2: ảnh 2 · Màu nhạtChưa sửa'])
    view.unmount()
    // One image: no number to tell it apart.
    render(<FixedChecklist round={round({ round_no: 1, result_files: A, pins: [pin({})] })} />)
    expect(screen.getByRole('listitem').textContent).toBe('1Ghim 1: Chữ lệchChưa sửa')
  })

  it('finds the latest earlier round with pins, past a round without any', () => {
    const rounds = [round({ round_no: 1, pins: [pin({})] }), round({ round_no: 2, pins: [] }), round({ round_no: 3, pins: [pin({ name: 'p3' })] })]
    expect(pinnedRound(rounds, 3)?.round_no).toBe(1)
    expect(pinnedRound(rounds, 4)?.round_no).toBe(3)
    expect(pinnedRound(rounds, 1)).toBeUndefined()
  })
})
