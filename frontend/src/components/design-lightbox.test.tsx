// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import DesignLightbox from './design-lightbox'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('DesignLightbox', () => {
  it('draws the numbered pins of a picture at their points, at their own size', async () => {
    const pins = [{ n: 1, x: 0.25, y: 0.75, note: 'Chữ lệch' }]
    render(<DesignLightbox pictures={[{ url: '/private/files/a.png', label: 'Ảnh 1', pins }]} index={0} onClose={vi.fn()} />)
    const pin = (await screen.findByText('Ghim 1: Chữ lệch')).parentElement!
    expect([pin.style.left, pin.style.top]).toEqual(['25%', '75%'])
    // Not zoomed: the counter-scale of the zoom is 1.
    expect(pin.style.transform).toBe('translate(-50%, -50%) scale(1)')
    expect(screen.getByRole('img', { name: 'Ảnh 1' }).getAttribute('src')).toBe('/private/files/a.png')
  })

  it('zooms a picture with pins up to 3 times and scales the pins back', async () => {
    // jsdom lays nothing out: the lightbox and the picture get a size, so the zoom has room.
    for (const [name, size] of [['clientWidth', 800], ['clientHeight', 600], ['offsetWidth', 400], ['offsetHeight', 300]] as const) {
      vi.spyOn(HTMLElement.prototype, name, 'get').mockReturnValue(size)
    }
    const pins = [{ n: 1, x: 0.5, y: 0.5, note: 'Giữa' }]
    render(<DesignLightbox pictures={[{ url: '/private/files/a.png', label: 'Ảnh 1', pins }]} index={0} onClose={vi.fn()} />)
    const pin = (await screen.findByText('Ghim 1: Giữa')).parentElement!
    const zoomIn = screen.getByRole('button', { name: 'Phóng to' })
    await waitFor(() => expect(zoomIn).toHaveProperty('disabled', false))
    for (let i = 0; i < 4 && !(zoomIn as HTMLButtonElement).disabled; i++) await userEvent.click(zoomIn)
    await waitFor(() => expect(pin.style.transform).toBe(`translate(-50%, -50%) scale(${1 / 3})`))
    expect(zoomIn).toHaveProperty('disabled', true)
  })
})
