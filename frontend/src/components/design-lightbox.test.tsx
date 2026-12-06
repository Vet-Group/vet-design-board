// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import DesignLightbox from './design-lightbox'
import { videoType } from './design-round-images'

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

  it('plays a video of the round, names each file and shows a strip of the round to move through', async () => {
    const pictures = [
      { url: '/private/files/a.png', label: 'Lần 2 · ảnh 1' },
      { url: '/private/files/clip.MP4?v=1', label: 'Lần 2 · ảnh 2' },
    ]
    const { baseElement } = render(<DesignLightbox pictures={pictures} index={1} onClose={vi.fn()} />)
    await waitFor(() => expect(baseElement.querySelector('video source')).toBeTruthy())
    const source = baseElement.querySelector('video source')!
    expect([source.getAttribute('src'), source.getAttribute('type')]).toEqual(['/private/files/clip.MP4?v=1', 'video/mp4'])
    expect(baseElement.querySelector('video')!.hasAttribute('controls')).toBe(true)
    expect(screen.getByText('Lần 2 · ảnh 2')).toBeTruthy()
    // The strip holds both files (the video as a play icon), and the side button moves back.
    expect(baseElement.querySelectorAll('.yarl__thumbnails_thumbnail:not(.yarl__thumbnails_thumbnail_placeholder)')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: 'Ảnh trước' }))
    await waitFor(() => expect(screen.getByText('Lần 2 · ảnh 1')).toBeTruthy())
  })

  it('has no strip nor side buttons for a single picture', async () => {
    const { baseElement } = render(<DesignLightbox pictures={[{ url: '/private/files/a.png', label: 'Ảnh 1' }]} index={0} onClose={vi.fn()} />)
    await screen.findByRole('img', { name: 'Ảnh 1' })
    expect(baseElement.querySelector('.yarl__thumbnails_thumbnail')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ảnh sau' })).toBeNull()
  })

  it('tells a video from a picture by its extension', () => {
    expect(['a.mp4', 'b.webm#t=1', 'c.MOV', 'd.png', 'e.mp4.png', 'noext'].map(videoType)).toEqual(['video/mp4', 'video/webm', 'video/quicktime', null, null, null])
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
