// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FrappeContext } from 'frappe-react-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { personColours } from '@vet/ui'
import { card, options } from '../../test-support/design-board-fixtures'
import type { DesignTaskCard } from '../../types/design-board'
import { BoardCard, columnAge, nameInitials, waiting, type CardDensity } from './board-card'

afterEach(cleanup)

const COVER = 'https://thumb.example.test/site/abc/cover/1.webp'
const FULL = '/private/files/lark-abc.png'

function renderCard(extra: Partial<DesignTaskCard> = {}, density: CardDensity = 'wide') {
  const onOpen = vi.fn()
  const view = render(<BoardCard card={card(extra)} options={options()} density={density} onOpen={onOpen} />)
  return { ...view, onOpen, opener: screen.getByRole('button', { name: /^MUG-ABC61/ }) }
}

describe('nameInitials', () => {
  it('takes the first letters of the last two words of a Vietnamese name', () => {
    expect(nameInitials('Trần Thị Bích Phượng')).toBe('BP')
    expect(nameInitials('  đỗ   đức  ')).toBe('ĐĐ')
    expect(nameInitials('Admin')).toBe('A')
    expect(nameInitials('   ')).toBe('?')
  })
})

describe('BoardCard', () => {
  it('names an order task by its kind and says "Cần sửa file" while Fulfillment waits for a fix', () => {
    renderCard({ work_type: 'order', status: 'done', fix_requested: 1 })
    expect(screen.getByText(/Trả đơn/)).toBeTruthy()
    expect(screen.getByText('Cần sửa file')).toBeTruthy()
    cleanup()
    renderCard({ work_type: 'order', status: 'done', fix_requested: 0 })
    expect(screen.queryByText('Cần sửa file')).toBeNull()
  })

  it('keeps the deadline of an order task done with a fix asked of it, which is open work again, and none for a plain done one', () => {
    const late = { work_type: 'order', status: 'done', deadline: '2026-12-01 10:00:00', overdue: true } as const
    renderCard({ ...late, fix_requested: 1 })
    expect(screen.getByText(/Quá hạn/)).toBeTruthy()
    cleanup()
    renderCard({ ...late, fix_requested: 0, overdue: false })
    expect(screen.queryByText(/Quá hạn/)).toBeNull()
    expect(screen.queryByText(/^Hạn /)).toBeNull()
  })

  it('gives a pending fix due today the amber chip, and names its column "Cần sửa" on a gallery tile', () => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' })
    const view = renderCard({ work_type: 'order', status: 'done', fix_requested: 1, deadline: `${today} 23:59:00` })
    expect(screen.getByText('Hạn hôm nay 23:59').className).toContain('text-warn')
    view.unmount()
    render(<BoardCard card={card({ work_type: 'order', status: 'done', fix_requested: 1 })} options={options()} density="wide" onOpen={vi.fn()} gallery />)
    expect(screen.getByText('Cần sửa')).toBeTruthy()
    expect(screen.queryByText('Xong')).toBeNull()
  })

  it('fetches the large picture once when a mouse reaches the quick look, not on a touch or on focus of the card', () => {
    const fetched: { src: string; referrerPolicy: string }[] = []
    vi.stubGlobal(
      'Image',
      class {
        referrerPolicy = ''
        set src(value: string) {
          fetched.push({ src: value, referrerPolicy: this.referrerPolicy })
        }
      },
    )
    try {
      // A picture of its own: the set of warmed pictures outlives a test.
      const { opener } = renderCard({ cover: COVER, cover_full: '/private/files/warm-once.png' })
      const look = screen.getByRole('button', { name: /Xem nhanh/ })
      fireEvent.focus(opener)
      fireEvent.pointerEnter(look, { pointerType: 'touch' })
      expect(fetched).toEqual([])
      fireEvent.pointerEnter(look, { pointerType: 'mouse' })
      fireEvent.pointerEnter(look, { pointerType: 'mouse' })
      // The same referrer policy as the lightbox's <img>, so it reuses this download.
      expect(fetched).toEqual([{ src: '/private/files/warm-once.png', referrerPolicy: 'no-referrer' }])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reads the sheet ahead once a mouse or the focus rests on the card, not on a fly-over or a touch, and not again within 30 seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const get = vi.fn(() => Promise.resolve({ message: {} }))
    const task = 'DT-WARM-1'
    try {
      // A task of its own: what was read ahead is remembered for a while, beyond a test.
      render(
        <FrappeContext.Provider value={{ call: { get } } as never}>
          <BoardCard card={card({ name: task })} options={options()} density="wide" onOpen={vi.fn()} />
        </FrappeContext.Provider>,
      )
      const opener = screen.getByRole('button', { name: /^MUG-ABC61/ })
      // A fly-over, a touch and a click send nothing.
      fireEvent.pointerEnter(opener, { pointerType: 'mouse' })
      await act(() => vi.advanceTimersByTimeAsync(60))
      fireEvent.pointerLeave(opener)
      fireEvent.pointerEnter(opener, { pointerType: 'touch' })
      fireEvent.pointerEnter(opener, { pointerType: 'mouse' })
      fireEvent.click(opener)
      await act(() => vi.advanceTimersByTimeAsync(500))
      expect(get).not.toHaveBeenCalled()
      // A mouse that rests reads the sheet, with the call and the parameters the sheet itself reads with.
      fireEvent.pointerEnter(opener, { pointerType: 'mouse' })
      await act(() => vi.advanceTimersByTimeAsync(150))
      expect(get).toHaveBeenCalledTimes(1)
      expect(get).toHaveBeenCalledWith('vet_design_board.screens.design_board.task', { name: task })
      // Again within 30 seconds, by the mouse or the focus: nothing more.
      fireEvent.pointerLeave(opener)
      fireEvent.pointerEnter(opener, { pointerType: 'mouse' })
      fireEvent.focus(opener)
      await act(() => vi.advanceTimersByTimeAsync(500))
      expect(get).toHaveBeenCalledTimes(1)
      // After 30 seconds the focus reads it again, and leaving the card before the pause takes the read back.
      await act(() => vi.advanceTimersByTimeAsync(30_000))
      fireEvent.blur(opener)
      fireEvent.focus(opener)
      fireEvent.blur(opener)
      await act(() => vi.advanceTimersByTimeAsync(500))
      expect(get).toHaveBeenCalledTimes(1)
      fireEvent.focus(opener)
      await act(() => vi.advanceTimersByTimeAsync(150))
      expect(get).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the cover once it has loaded, sized, lazy and hidden from screen readers', () => {
    const { container, opener } = renderCard({ cover: COVER, cover_full: FULL })
    const img = container.querySelector('img') as HTMLImageElement
    expect(img.getAttribute('src')).toBe(COVER)
    expect([img.getAttribute('alt'), img.getAttribute('loading'), img.getAttribute('decoding')]).toEqual(['', 'lazy', 'async'])
    expect([img.getAttribute('width'), img.getAttribute('height')]).toEqual(['640', '480'])
    // Whole inside the 4:3 frame: a square mockup is not cut at its top and bottom.
    expect(img.className).toContain('object-contain')
    expect(img.className).not.toContain('object-cover')
    expect(img.parentElement?.className).toContain('aspect-[4/3]')
    expect(img.className).toContain('opacity-0')
    fireEvent.load(img)
    expect(img.className).toContain('opacity-100')
    expect(opener.className).not.toContain('p-2.5')
    // The card is still named by its SKU, not by the picture or the avatar.
    expect(opener.getAttribute('aria-keyshortcuts')).toBe('Space')
  })

  it('draws no strip repeating the start of the SKU without a cover, and drops the quick look when the cover fails', () => {
    const { container, opener, unmount } = renderCard()
    expect(container.querySelector('img')).toBeNull()
    // The SKU is on the card once, whole: no band above it carries its first part again.
    expect(screen.queryByText('MUG')).toBeNull()
    expect(opener.querySelector('[aria-hidden]')).toBeNull()
    expect(opener.textContent).toContain('MUG-ABC61')
    expect(screen.queryByRole('button', { name: /Xem nhanh/ })).toBeNull()
    unmount()

    const failed = renderCard({ cover: COVER, cover_full: FULL })
    expect(screen.getByRole('button', { name: /Xem nhanh/ })).toBeTruthy()
    fireEvent.error(failed.container.querySelector('img') as HTMLImageElement)
    expect(failed.container.querySelector('img')).toBeNull()
    expect(screen.queryByText('MUG')).toBeNull()
    expect(screen.queryByRole('button', { name: /Xem nhanh/ })).toBeNull()
    expect(failed.opener.getAttribute('aria-keyshortcuts')).toBeNull()
  })

  it('keeps the frame of a picture, with the start of the SKU in it, for a gallery tile without one', () => {
    render(<BoardCard card={card()} options={options()} density="wide" onOpen={vi.fn()} gallery />)
    expect(screen.getByText('MUG').closest('[aria-hidden]')?.className).toContain('aspect-[4/3]')
  })

  it('draws a Lark task as two muted lines: the SKU, then where, who and the origin, with no frame and no chips', () => {
    const { container, opener } = renderCard({ is_legacy: 1, designer: 'phuong@example.test', designer_name: 'Trần Thị Bích Phượng', deadline: '2026-11-01 10:00:00', overdue: true, status: 'todo', cover: COVER, cover_full: FULL })
    expect(opener.children).toHaveLength(1)
    const lines = (opener.firstElementChild as HTMLElement).children
    expect(lines).toHaveLength(2)
    expect(lines[0]?.textContent).toBe('MUG-ABC61')
    // The initials are for the eye; a screen reader gets the whole name beside them.
    expect(lines[1]?.textContent).toBe('Demo design store · BPTrần Thị Bích Phượng · Lark')
    expect(screen.getByText('Trần Thị Bích Phượng').className).toContain('sr-only')
    // The SKU line ends in an ellipsis rather than wrap: two lines is the whole card.
    expect(lines[0]?.className).toContain('truncate')
    // No picture frame (the quick look stays), and no overdue chip on a task that is finished on Lark.
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('button', { name: /Xem nhanh/ })).toBeTruthy()
    expect(screen.queryByText(/Quá hạn/)).toBeNull()
    expect(screen.queryByText('Chưa giao')).toBeNull()
  })

  it('keeps a gallery tile to the picture, the SKU, the status and the initials of the designer', () => {
    const { container } = render(
      <BoardCard card={card({ cover: COVER, cover_full: FULL, designer: 'phuong@example.test', designer_name: 'Trần Thị Bích Phượng', deadline: '2026-11-01 10:00:00', overdue: true, rounds_count: 2, is_legacy: 1, status: 'submitted' })} options={options()} density="wide" onOpen={vi.fn()} gallery />,
    )
    const tile = container.querySelector('button[data-task]') as HTMLElement
    expect(tile.querySelector('img')).toBeTruthy()
    expect(screen.getByText('Chờ duyệt')).toBeTruthy()
    expect(screen.getByText('BP').getAttribute('aria-hidden')).toBe('true')
    // The words of the avatar are for a screen reader; the store, the theme, the type and the other chips are not on the tile.
    expect(screen.getByText('Trần Thị Bích Phượng').className).toContain('sr-only')
    expect(screen.getByText('Lark').className).toContain('text-[11px]')
    expect(screen.queryByText('Demo design store')).toBeNull()
    expect(screen.queryByText(/Quá hạn|Lần 2/)).toBeNull()
  })

  it('shows the listing picture of an order task as a reference, in the card and in the quick look, and the placeholder when it fails', async () => {
    const listing = 'https://cdn.shopify.com/s/files/1/0001/products/mug.png?width=500'
    const order = { work_type: 'order', cover: listing, cover_full: null } as const
    const { container } = renderCard(order, 'compact')
    const img = container.querySelector('img') as HTMLImageElement
    expect([img.getAttribute('src'), img.getAttribute('referrerpolicy')]).toEqual([listing, 'no-referrer'])
    await userEvent.click(screen.getByRole('button', { name: /^Xem nhanh/ }))
    expect((await screen.findByRole('img', { name: 'Ảnh tham khảo' })).getAttribute('src')).toBe(listing)
    cleanup()
    const failed = renderCard(order, 'compact')
    fireEvent.error(failed.container.querySelector('img') as HTMLImageElement)
    expect(failed.container.querySelector('img')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Xem nhanh/ })).toBeNull()
  })

  it.each([
    ['loaded', fireEvent.load],
    ['failed', fireEvent.error],
  ])('asks for the new picture of a brief that was replaced, on the mounted card, after the first one %s', (_name, first) => {
    const at = (version: string) => card({ cover: `/api/method/brief_picture?task=DT-0001&v=${version}`, cover_full: null })
    const board = (version: string) => <BoardCard card={at(version)} options={options()} density="wide" onOpen={vi.fn()} />
    const { container, rerender } = render(board('a1'))
    const before = container.querySelector('img') as HTMLImageElement
    first(before)
    // The same address again changes nothing: it is the version that makes the card load.
    rerender(board('a1'))
    expect(container.querySelector('img')).toBe(_name === 'loaded' ? before : null)
    rerender(board('b2'))
    const after = container.querySelector('img') as HTMLImageElement
    expect(after.getAttribute('src')).toBe(at('b2').cover)
    expect(after).not.toBe(before)
    expect(after.className).toContain('opacity-0')
    fireEvent.load(after)
    expect(after.className).toContain('opacity-100')
  })

  it('draws a task taken over from Lark without a SKU, with or without a cover', () => {
    const { unmount } = render(<BoardCard card={card({ sku: null, is_legacy: 1 })} options={options()} density="wide" onOpen={vi.fn()} />)
    expect(screen.getByRole('button', { name: /^Chưa có SKU/ })).toBeTruthy()
    // Muted words, not a code: the mono face of a real SKU would make the placeholder read as one.
    expect(screen.getByText('Chưa có SKU').className).not.toContain('font-mono')
    unmount()
    render(<BoardCard card={card({ sku: null, is_legacy: 1, cover: COVER, cover_full: FULL })} options={options()} density="compact" onOpen={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Xem nhanh ảnh Chưa có SKU' })).toBeTruthy()
  })

  it('draws no empty strip and no stray separator for a Lark row with neither SKU, cover nor store', () => {
    const { container } = render(<BoardCard card={card({ sku: null, cover: null, design_store: '', is_legacy: 1 })} options={options()} density="wide" onOpen={vi.fn()} />)
    const opener = screen.getByRole('button', { name: /^Chưa có SKU/ })
    expect(opener.firstElementChild?.getAttribute('aria-hidden')).toBeNull()
    // No picture sign: the only drawing is the lock beside "Lark", which says the task only reads.
    expect(container.querySelectorAll('svg')).toHaveLength(1)
    expect((opener.firstElementChild as HTMLElement).title).toContain('Task nhập từ Lark, chỉ xem')
    expect(screen.queryByText('Thiết kế')).toBeNull()
  })

  it('says, as the sheet does, that a done Lark task still takes its review', () => {
    render(<BoardCard card={card({ status: 'done', is_legacy: 1 })} options={options()} density="wide" onOpen={vi.fn()} />)
    expect((screen.getByRole('button', { name: /^MUG/ }).firstElementChild as HTMLElement).title).toContain('Task nhập từ Lark, chỉ xem. Riêng phần đánh giá vẫn cập nhật được.')
  })

  it('names a video or a returned order beside the store, and a design not at all', () => {
    renderCard({ work_type: 'video' })
    expect(screen.getByText(/· Video$/)).toBeTruthy()
    cleanup()
    render(<BoardCard card={card({ work_type: 'order', design_store: '', is_legacy: 1 })} options={options()} density="wide" onOpen={vi.fn()} />)
    expect(screen.getByText(/^Trả đơn/)).toBeTruthy()
    cleanup()
    renderCard()
    expect(screen.queryByText(/Thiết kế/)).toBeNull()
  })

  it('puts the SKU across a compact card, a square picture beside the other words, and the chips under both at full width', () => {
    const { opener } = renderCard({ cover: COVER, cover_full: FULL, deadline: '2099-12-24 17:00:00', has_sales: 1 }, 'compact')
    // The SKU first, on a line of its own clear of the quick look button.
    expect(opener.firstElementChild?.textContent).toBe('MUG-ABC61')
    expect((opener.firstElementChild as HTMLElement).className).toContain('min-h-7 pr-8')
    const square = opener.querySelector('[aria-hidden]') as HTMLElement
    expect(square.className).toContain('size-12')
    expect(square.querySelector('img')?.className).toContain('object-contain')
    expect(opener.className).toContain('p-2')
    expect(screen.getByText('Hạn 24/12').parentElement?.parentElement).toBe(opener)
    expect(screen.getByText('Có Sales')).toBeTruthy()
  })

  it('shows the whole SKU of a compact card, wrapping, and keeps its other lines to one, ending in an ellipsis', () => {
    const { opener } = renderCard({ sku: 'MUG-ABC61-PERSONALIZED-EXTRA-LONG-SKU', category_name: 'A very long name of a design category' }, 'compact')
    expect(opener.getAttribute('data-density')).toBe('compact')
    const sku = screen.getByText('MUG-ABC61-PERSONALIZED-EXTRA-LONG-SKU')
    expect(sku.className).not.toContain('truncate')
    expect(sku.className).toContain('[overflow-wrap:anywhere]')
    // Its picture is an image sign, not a cut start of the SKU the line above already shows.
    expect(screen.queryByText('MUG')).toBeNull()
    expect(screen.getByText('A very long name of a design category').className).toContain('truncate')
    expect(screen.getByText('Demo design store').className).toContain('truncate')
  })

  it('shows how many orders hold the SKU in place of the plain mark, and no count for an unsold SKU or a partner', () => {
    const sold = renderCard({ sales: 12, has_sales: 1 })
    expect(screen.getByText('Có sales · 12').getAttribute('title')).toBe('12 đơn có SKU này (không tính dòng đã huỷ)')
    expect(screen.queryByText('Có Sales')).toBeNull()
    sold.unmount()
    const marked = renderCard({ sales: 0, has_sales: 1 })
    expect(screen.getByText('Có Sales')).toBeTruthy()
    marked.unmount()
    const none = renderCard({ sales: 0 })
    expect(none.opener.textContent).not.toMatch(/Có [Ss]ales/)
    none.unmount()
    expect(renderCard().opener.textContent).not.toMatch(/Có [Ss]ales/)
  })

  it('says what the task is about on a line of its own, at most two lines read in full from its title', () => {
    const { opener, unmount } = renderCard({ theme: 'Giáng sinh mèo đen cho shop Etsy' })
    expect(opener.textContent).toContain('Giáng sinh mèo đen cho shop Etsy')
    expect(screen.getByTitle('Giáng sinh mèo đen cho shop Etsy').className).toContain('line-clamp-2')
    unmount()
    expect(renderCard({ theme: null }).opener.textContent).not.toContain('Giáng sinh')
  })

  it('puts the design type and the theme on one line of a compact card', () => {
    renderCard({ theme: 'Giáng sinh mèo' }, 'compact')
    expect(screen.getByTitle(`${card().category_name} · Giáng sinh mèo`).className).toContain('truncate')
  })

  it('names the designer beside an avatar of their initials, and says when nobody has the task', () => {
    const { opener, unmount } = renderCard({ designer: 'phuong@example.test', designer_name: 'Trần Thị Bích Phượng' })
    expect(opener.textContent).toContain('BPTrần Thị Bích Phượng')
    const avatar = screen.getByText('BP')
    expect(avatar.getAttribute('aria-hidden')).toBe('true')
    expect(avatar.style.color).toBe(personColours('phuong@example.test').color)
    // One line: a long name ends in an ellipsis and is read in full from its title.
    expect(screen.getByTitle('Trần Thị Bích Phượng').className).toContain('truncate')
    unmount()
    expect(renderCard().opener.textContent).toContain('Chưa giao')
  })

  it('tells the deadline apart: late in red, today in amber, a later day plain', () => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' })
    const late = renderCard({ deadline: '2026-11-01 10:00:00', overdue: true, status: 'in_progress' })
    expect(screen.getByText(/^Quá hạn \d+ ngày$/).className).toContain('text-danger-strong')
    late.unmount()
    const soon = renderCard({ deadline: `${today} 23:59:00`, status: 'in_progress' })
    expect(screen.getByText('Hạn hôm nay 23:59').className).toContain('text-warn')
    soon.unmount()
    renderCard({ deadline: '2099-12-24 17:00:00', rounds_count: 2 })
    expect(screen.getByText('Hạn 24/12').className).toContain('text-neutral')
    expect(screen.getByText('Lần 2')).toBeTruthy()
  })

  it('counts the times a task was sent back in place of its round', () => {
    const returned = renderCard({ rounds_count: 3, returns: 2 })
    expect(screen.getByText('Lần sửa 2')).toBeTruthy()
    expect(screen.queryByText('Lần 3')).toBeNull()
    returned.unmount()
    // Returned once and not handed in again: one round, still a chip.
    renderCard({ rounds_count: 1, returns: 1, status: 'returned' })
    expect(screen.getByText('Lần sửa 1')).toBeTruthy()
  })

  it('marks a high or urgent task in words beside the deadline, and a normal task not at all', () => {
    const urgent = renderCard({ priority: 2, deadline: '2099-12-24 17:00:00' })
    const mark = screen.getByText('Ưu tiên khẩn')
    expect(mark.className).toContain('text-critical')
    // The mark comes first, before the deadline, and the card is still opened by its SKU.
    expect(mark.nextElementSibling?.textContent).toBe('Hạn 24/12')
    urgent.unmount()
    const high = renderCard({ priority: 1 })
    expect(screen.getByText('Ưu tiên cao')).toBeTruthy()
    high.unmount()
    const normal = renderCard({ priority: 0, deadline: '2099-12-24 17:00:00' })
    expect(normal.opener.textContent).not.toMatch(/Ưu tiên/)
    normal.unmount()
    // The compact card keeps it under the picture with the other chips.
    renderCard({ priority: 2 }, 'compact')
    expect(screen.getByText('Ưu tiên khẩn')).toBeTruthy()
  })

  it('shows no priority once the task is done', () => {
    renderCard({ priority: 2, status: 'done' })
    expect(screen.queryByText(/Ưu tiên/)).toBeNull()
  })

  it('shows no deadline on a done task', () => {
    renderCard({ deadline: '2026-11-01 10:00:00', status: 'done', rounds_count: 2 })
    expect(screen.queryByText(/Hạn|Quá hạn/)).toBeNull()
    expect(screen.getByText('Lần 2')).toBeTruthy()
  })

  it('opens the sheet on a click or Enter, and the picture large on Space or the quick look button', async () => {
    const { opener, onOpen } = renderCard({ cover: COVER, cover_full: FULL })
    await userEvent.click(opener)
    expect(onOpen).toHaveBeenCalledWith('DT-0001')
    opener.focus()
    await userEvent.keyboard(' ')
    const lightbox = await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })
    expect(lightbox.querySelector('img')?.getAttribute('src')).toBe(FULL)
    expect(onOpen).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document.querySelector('.yarl__container') as HTMLElement, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Xem ảnh lớn' })).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Xem nhanh ảnh MUG-ABC61' }))
    expect(await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })).toBeTruthy()
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('lets Space open the sheet as before on a card without a cover', async () => {
    const { opener, onOpen } = renderCard()
    opener.focus()
    await userEvent.keyboard(' ')
    expect(onOpen).toHaveBeenCalledWith('DT-0001')
    expect(screen.queryByRole('dialog', { name: 'Xem ảnh lớn' })).toBeNull()
  })
})

describe('waiting', () => {
  const since = '2026-12-06 08:00:00'
  const after = (hours: number) => new Date(new Date('2026-12-06T08:00:00+07:00').getTime() + hours * 3_600_000)

  it('counts hours up to a day and days after it, turning late only above 24 hours', () => {
    expect(waiting(since, after(0.5))).toEqual({ text: 'chờ duyệt dưới 1 giờ', late: false })
    expect(waiting(since, after(5.9))).toEqual({ text: 'chờ duyệt 5 giờ', late: false })
    expect(waiting(since, after(24))).toEqual({ text: 'chờ duyệt 24 giờ', late: false })
    expect(waiting(since, after(25))).toEqual({ text: 'chờ duyệt 1 ngày', late: true })
    expect(waiting(since, after(24 * 3 + 5))).toEqual({ text: 'chờ duyệt 3 ngày', late: true })
  })

  it('never reads a negative wait', () => {
    expect(waiting(since, after(-2)).text).toBe('chờ duyệt dưới 1 giờ')
  })
})

describe('BoardCard wait chip', () => {
  afterEach(() => vi.useRealTimers())
  const waitingSince = (hours: number) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-06T08:00:00+07:00').getTime() + hours * 3_600_000)
    return renderCard({ status: 'submitted', last_submitted_at: '2026-12-06 08:00:00' })
  }

  it('says how long a task in review has waited, in the neutral tone within a day', () => {
    waitingSince(5)
    expect(screen.getByText('chờ duyệt 5 giờ').className).toContain('text-neutral')
  })

  it('turns to the warning tone and counts days after a day', () => {
    waitingSince(50)
    expect(screen.getByText('chờ duyệt 2 ngày').className).toContain('text-warn')
  })

  it('shows no wait for a task that is not in review or has no hand-in time', () => {
    const inHand = renderCard({ status: 'in_progress', last_submitted_at: '2026-12-06 08:00:00' })
    expect(inHand.opener.textContent).not.toContain('chờ duyệt')
    inHand.unmount()
    expect(renderCard({ status: 'submitted', last_submitted_at: null }).opener.textContent).not.toContain('chờ duyệt')
  })
})

describe('BoardCard claim button', () => {
  const ME = 'designer@example.test'
  function renderClaimable(extra: Partial<DesignTaskCard> = {}, onClaim: (card: DesignTaskCard) => Promise<void> = vi.fn().mockResolvedValue(undefined), density: CardDensity = 'wide') {
    const onOpen = vi.fn()
    render(<BoardCard card={card({ claimable: true, ...extra })} options={options()} density={density} onOpen={onOpen} onClaim={onClaim} />)
    return { onOpen, onClaim }
  }
  const claimButton = () => screen.queryByRole('button', { name: 'Nhận việc MUG-ABC61' })

  it('offers the claim on a waiting card the server says the viewer may claim, named by its SKU', () => {
    renderClaimable()
    expect(claimButton()?.textContent).toBe('Nhận việc')
    cleanup()
    renderClaimable({ designer: ME })
    expect(claimButton()).toBeTruthy()
  })

  it('offers nothing on a card the server refuses (a design task waiting for the Creative Lead), another status, or without a claim to run', () => {
    renderClaimable({ claimable: false })
    expect(claimButton()).toBeNull()
    cleanup()
    renderClaimable({ designer: 'drawer@example.test', claimable: false })
    expect(claimButton()).toBeNull()
    cleanup()
    renderClaimable({ status: 'in_progress' })
    expect(claimButton()).toBeNull()
    cleanup()
    renderCard()
    expect(claimButton()).toBeNull()
  })

  it('is a sibling of the card button, not inside it, and a click claims without opening the sheet', async () => {
    const { onOpen, onClaim } = renderClaimable()
    const button = claimButton() as HTMLElement
    expect(button.closest('button[data-task]')).toBeNull()
    await userEvent.click(button)
    expect(onClaim).toHaveBeenCalledWith(expect.objectContaining({ name: 'DT-0001' }), undefined)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('shows itself pending until the claim settles, and sends nothing twice', async () => {
    let settle: () => void = () => undefined
    const onClaim = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)))
    renderClaimable({}, onClaim)
    await userEvent.click(claimButton() as HTMLElement)
    const busy = screen.getByRole('button', { name: 'Đang nhận việc MUG-ABC61' }) as HTMLButtonElement
    // Not `disabled`: a disabled button drops the keyboard's focus.
    expect(busy.disabled).toBe(false)
    expect(busy.getAttribute('aria-disabled')).toBe('true')
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect(busy.textContent).toBe('Đang nhận…')
    busy.focus()
    await userEvent.click(busy)
    expect(onClaim).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(busy)
    await act(async () => settle())
    expect(claimButton()?.getAttribute('aria-disabled')).toBeNull()
  })

  it('comes after the quick look button in the tab order', () => {
    renderClaimable({ cover: COVER, cover_full: FULL })
    const buttons = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent)
    expect(buttons.indexOf('Nhận việc MUG-ABC61')).toBeGreaterThan(buttons.indexOf('Xem nhanh ảnh MUG-ABC61'))
  })

  it('adds no strip under the card: its last row ends in a gap the button stands over, so no chip is covered', () => {
    const opener = () => screen.getByRole('button', { name: /^MUG-ABC61/ })
    const gaps = () => opener().querySelectorAll('span[aria-hidden].ml-auto')
    renderClaimable()
    expect(opener().className).not.toMatch(/\bpb-/)
    // Nobody holds it and no chip: the designer line is the last row.
    expect(screen.getByText('Chưa giao').querySelector('span[aria-hidden].ml-auto')).toBeTruthy()
    expect(gaps()).toHaveLength(1)
    cleanup()
    renderClaimable({ priority: 2, deadline: '2099-12-24 17:00:00' })
    expect(opener().className).not.toMatch(/\bpb-/)
    expect(screen.getByText('Chưa giao').querySelector('span[aria-hidden]')).toBeNull()
    // The gap is the last item of the chips' own row, which wraps before it: a chip never goes under the button.
    const row = screen.getByText('Hạn 24/12').parentElement as HTMLElement
    expect(row.className).toContain('flex-wrap')
    expect(row.lastElementChild?.className).toContain('ml-auto')
    expect(gaps()).toHaveLength(1)
    cleanup()
    renderClaimable({}, undefined, 'compact')
    expect(screen.getByText('Chưa giao').querySelector('span[aria-hidden].ml-auto')).toBeTruthy()
    cleanup()
    renderClaimable({ priority: 2 }, undefined, 'compact')
    expect(screen.getByText('Chưa giao').querySelector('span[aria-hidden]')).toBeNull()
    expect(gaps()).toHaveLength(1)
    cleanup()
    renderCard()
    expect(gaps()).toHaveLength(0)
  })

  it('is 30px high on a desk and the touch size of the Workspace on a phone, over the gap at the foot of the card', () => {
    renderClaimable()
    const className = (claimButton() as HTMLElement).className
    expect(className).toContain('h-[30px]')
    expect(className).toContain('mobile:h-11')
    // Inside the card's 1px border and its padding (10px; 8px compact), so the button's edge meets the text's.
    expect(className).toContain('bottom-[11px]')
    cleanup()
    renderClaimable({}, undefined, 'compact')
    expect((claimButton() as HTMLElement).className).toContain('bottom-[9px]')
  })
})

describe('columnAge', () => {
  it('counts a pending fix by its days in "Cần sửa"', () => {
    const now = new Date('2026-12-10T09:00:00+07:00')
    expect(columnAge(card({ status: 'done', fix_requested: 1, status_since: '2026-12-01 08:00:00' }), now)).toEqual({ text: 'cần sửa 9 ngày', late: true })
    expect(columnAge(card({ status: 'done', fix_requested: 0, status_since: '2026-12-01 08:00:00' }), now)).toBeNull()
  })

  const now = new Date('2026-12-10T12:00:00+07:00')
  it('counts the whole days a task of the board has waited to be taken or been worked on', () => {
    expect(columnAge(card({ status: 'todo', requested_at: '2026-12-07 09:00:00' }), now)).toEqual({ text: 'chờ nhận 3 ngày', late: false })
    expect(columnAge(card({ status: 'in_progress', started_at: '2026-12-01 08:00:00' }), now)).toEqual({ text: 'đang làm 9 ngày', late: true })
  })
  it('shows nothing at 47 hours 59 minutes and "2 ngày" from 48 hours, so one day of waiting is not mistaken for the late chip', () => {
    expect(columnAge(card({ status: 'todo', requested_at: '2026-12-08 12:00:01' }), now)).toBeNull()
    expect(columnAge(card({ status: 'todo', requested_at: '2026-12-08 12:00:00' }), now)).toEqual({ text: 'chờ nhận 2 ngày', late: false })
  })
  it('says nothing without a date, for a Lark row or in a column with its own clock', () => {
    expect(columnAge(card({ status: 'in_progress', started_at: null }), now)).toBeNull()
    expect(columnAge(card({ status: 'todo', requested_at: '2026-11-01 09:00:00', is_legacy: 1 }), now)).toBeNull()
    expect(columnAge(card({ status: 'submitted', requested_at: '2026-11-01 09:00:00' }), now)).toBeNull()
    expect(columnAge(card({ status: 'done', started_at: '2026-11-01 09:00:00' }), now)).toBeNull()
  })
  it('counts from the time the task entered its status, in every open column but review', () => {
    // Taken on the 1st, paused, resumed on the 8th: two days of work since it came back, not nine.
    expect(columnAge(card({ status: 'in_progress', started_at: '2026-12-01 08:00:00', status_since: '2026-12-08 08:00:00' }), now)).toEqual({ text: 'đang làm 2 ngày', late: false })
    expect(columnAge(card({ status: 'returned', status_since: '2026-12-02 08:00:00' }), now)).toEqual({ text: 'cần sửa 8 ngày', late: true })
    // A pause is meant to wait: its days show, never amber.
    expect(columnAge(card({ status: 'paused', status_since: '2026-11-01 08:00:00' }), now)).toEqual({ text: 'tạm ngưng 39 ngày', late: false })
    expect(columnAge(card({ status: 'submitted', status_since: '2026-11-01 08:00:00' }), now)).toBeNull()
    expect(columnAge(card({ status: 'paused', status_since: '2026-11-01 08:00:00', is_legacy: 1 }), now)).toBeNull()
  })
  it('shows on the card among its chips, amber from a week', () => {
    renderCard({ status: 'todo', requested_at: '2020-01-01 09:00:00' })
    expect(screen.getByText(/^chờ nhận [\d.]+ ngày$/).className).toContain('text-warn')
  })
})

describe('BoardCard picture and quick look', () => {
  it('pulses the frame of a picture on its way, and stops once it is in', () => {
    const { container } = render(<BoardCard card={card({ cover: COVER, cover_full: FULL })} options={options()} density="wide" onOpen={vi.fn()} />)
    const image = container.querySelector('img') as HTMLImageElement
    expect(image.parentElement?.className).toContain('animate-pulse')
    fireEvent.load(image)
    expect(image.parentElement?.className).not.toContain('animate-pulse')
  })

  it('shows the quick look button on hover or focus where a mouse points, and always on a touch screen', () => {
    render(<BoardCard card={card({ cover: COVER, cover_full: FULL })} options={options()} density="wide" onOpen={vi.fn()} />)
    const look = screen.getByRole('button', { name: /Xem nhanh/ })
    for (const name of ['[@media(hover:hover)]:opacity-0', 'group-hover:opacity-100', 'focus-visible:opacity-100']) expect(look.className).toContain(name)
  })
})

describe('BoardCard of an order task', () => {
  const ORDER_CATEGORIES = [
    { name: 'CAT-NAME', category_name: 'Đổi tên', points: 0.5, difficulty: 'Dễ' },
    { name: 'CAT-PHOTO', category_name: 'Ghép ảnh', points: 2, difficulty: null },
  ]

  it('claims with the category picked in the popover of "Nhận việc", which lists the points', async () => {
    const onClaim = vi.fn().mockResolvedValue(undefined)
    render(<BoardCard card={card({ work_type: 'order', claimable: true })} options={{ ...options(), order_categories: ORDER_CATEGORIES }} density="wide" onOpen={vi.fn()} onClaim={onClaim} />)
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc MUG-ABC61' }))
    expect(onClaim).not.toHaveBeenCalled()
    expect(screen.getByText('2 điểm')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Ghép ảnh/ }))
    expect(onClaim).toHaveBeenCalledWith(expect.objectContaining({ name: 'DT-0001' }), 'CAT-PHOTO')
  })

  it('claims at once, with no category, while no order category exists', async () => {
    const onClaim = vi.fn().mockResolvedValue(undefined)
    render(<BoardCard card={card({ work_type: 'order', claimable: true })} options={options()} density="wide" onOpen={vi.fn()} onClaim={onClaim} />)
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc MUG-ABC61' }))
    expect(onClaim).toHaveBeenCalledWith(expect.objectContaining({ name: 'DT-0001' }), undefined)
  })

  it('claims at once, with no list, an order task whose category the Creative Lead chose', async () => {
    const onClaim = vi.fn().mockResolvedValue(undefined)
    render(<BoardCard card={card({ work_type: 'order', claimable: true, category_locked: true })} options={{ ...options(), order_categories: ORDER_CATEGORIES }} density="wide" onOpen={vi.fn()} onClaim={onClaim} />)
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc MUG-ABC61' }))
    expect(onClaim).toHaveBeenCalledWith(expect.objectContaining({ name: 'DT-0001' }), undefined)
    expect(screen.queryByText('2 điểm')).toBeNull()
  })

  it('says "Gấp" when due within hours, and shows the shape of the brief before the claim', () => {
    render(
      <BoardCard
        card={card({ work_type: 'order', due_soon: true, brief_shape: { fields: 2, photos: 0, personalized: true } })}
        options={options()}
        density="wide"
        onOpen={vi.fn()}
      />,
    )
    expect(screen.getByText('Gấp')).toBeTruthy()
    expect(screen.getByText('2 thông tin của khách')).toBeTruthy()
  })
})
