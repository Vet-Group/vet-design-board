// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { personColours } from '@/lib/person-color'
import { card, options } from '@/test-support/design-board-fixtures'
import type { DesignTaskCard } from '@/types/design-board'
import { BoardCard, nameInitials, type CardDensity } from './board-card'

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
  it('shows the cover once it has loaded, sized, lazy and hidden from screen readers', () => {
    const { container, opener } = renderCard({ cover: COVER, cover_full: FULL })
    const img = container.querySelector('img') as HTMLImageElement
    expect(img.getAttribute('src')).toBe(COVER)
    expect([img.getAttribute('alt'), img.getAttribute('loading'), img.getAttribute('decoding')]).toEqual(['', 'lazy', 'async'])
    expect([img.getAttribute('width'), img.getAttribute('height')]).toEqual(['640', '400'])
    expect(img.className).toContain('opacity-0')
    fireEvent.load(img)
    expect(img.className).toContain('opacity-100')
    expect(opener.className).not.toContain('p-2.5')
    // The card is still named by its SKU, not by the picture or the avatar.
    expect(opener.getAttribute('aria-keyshortcuts')).toBe('Space')
  })

  it('shows a short strip with the start of the SKU without a cover, and drops the quick look when the cover fails', () => {
    const { container, unmount } = renderCard()
    expect(container.querySelector('img')).toBeNull()
    const strip = screen.getByText('MUG').parentElement as HTMLElement
    expect(strip.className).toContain('h-7')
    expect(strip.className).not.toContain('aspect-[16/10]')
    expect(screen.queryByRole('button', { name: /Xem nhanh/ })).toBeNull()
    unmount()

    const failed = renderCard({ cover: COVER, cover_full: FULL })
    expect(screen.getByRole('button', { name: /Xem nhanh/ })).toBeTruthy()
    fireEvent.error(failed.container.querySelector('img') as HTMLImageElement)
    expect(failed.container.querySelector('img')).toBeNull()
    expect(screen.getByText('MUG').parentElement?.className).toContain('h-7')
    expect(screen.queryByRole('button', { name: /Xem nhanh/ })).toBeNull()
    expect(failed.opener.getAttribute('aria-keyshortcuts')).toBeNull()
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

  it('puts a small square beside the words in the compact density, with the chips under both at full width', () => {
    const { opener } = renderCard({ cover: COVER, cover_full: FULL, deadline: '2099-12-24 17:00:00', has_sales: 1 }, 'compact')
    expect(opener.querySelector('[aria-hidden]')?.className).toContain('size-14')
    expect(screen.getByText('Hạn 24/12').parentElement?.parentElement).toBe(opener)
    expect(screen.getByText('Có Sales')).toBeTruthy()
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
    renderCard({ deadline: '2099-12-24 17:00:00', rounds_count: 2, is_legacy: 1 })
    expect(screen.getByText('Hạn 24/12').className).toContain('text-neutral')
    expect(screen.getByText('Lần 2')).toBeTruthy()
    expect(screen.getByText('Lark').className).toContain('text-[11px]')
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
