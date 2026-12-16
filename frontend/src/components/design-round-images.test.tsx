// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { round } from '../test-support/design-board-fixtures'
import { RoundCompare, RoundFileCheck, roundPictures } from './design-round-images'

afterEach(cleanup)

describe('RoundFileCheck', () => {
  it('shows a line per checked image and a chip per warning', () => {
    render(
      <RoundFileCheck
        round={round({
          round_no: 2,
          file_check: [
            { file: 'art.png', width: 4500, height: 5400, dpi: 300, mode: 'RGBA', format: 'PNG', transparent: true, warnings: [] },
            { file: 'shirt.jpg', width: 1200, height: 1500, dpi: 72, mode: 'RGB', format: 'JPEG', transparent: false, warnings: ['low_dpi', 'small'] },
            { file: 'broken.png', warnings: ['unreadable'] },
            { file: 'huge.png', width: 9000, height: 9000, transparent: null, warnings: ['newer' as never] },
          ],
        })}
      />,
    )
    const items = within(screen.getByRole('list', { name: 'Kiểm tra ảnh lần 2' })).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'art.png · 4500×5400 px · 300 DPI · nền trong suốt',
      'shirt.jpg · 1200×1500 px · 72 DPI: DPI thấp (72)Ảnh nhỏ (1200 px)',
      'broken.png: Không mở được ảnh',
      'huge.png · 9000×9000 px: newer',
    ])
  })

  it('shows nothing before the check ran or when no image was checked', () => {
    const { container, rerender } = render(<RoundFileCheck round={round({ file_check: null })} />)
    expect(container.textContent).toBe('')
    rerender(<RoundFileCheck round={round({ file_check: [] })} />)
    expect(container.textContent).toBe('')
  })
})

describe('roundPictures', () => {
  it('gives an image the small copy the server names for it, and none to an image without one', () => {
    const pictures = roundPictures(round({ result_files: '/private/files/a.png\n/private/files/b.png', thumbs: { '/private/files/a.png': 'https://thumbs.example.test/a.webp' } }))
    expect(pictures.map((picture) => [picture.url, picture.preview])).toEqual([
      ['/private/files/a.png', 'https://thumbs.example.test/a.webp'],
      ['/private/files/b.png', undefined],
    ])
  })

  it('puts each pin on its image with its number among all pins of the round', () => {
    const pin = { x: 0.5, y: 0.25, author: 'a', creation: '2026-12-02 10:00:00', mine: 0 as const }
    const pictures = roundPictures(
      round({
        round_no: 3,
        result_files: '/private/files/a.png\n/private/files/b.png',
        pins: [
          { ...pin, name: 'p1', file_url: '/private/files/b.png', note: 'one' },
          { ...pin, name: 'p2', file_url: '/private/files/a.png', note: 'two' },
          { ...pin, name: 'p3', file_url: '/private/files/b.png', note: 'three' },
        ],
      }),
    )
    expect(pictures).toEqual([
      { url: '/private/files/a.png', label: 'Lần 3 · ảnh 1', name: 'a.png', pins: [{ n: 2, x: 0.5, y: 0.25, note: 'two' }] },
      {
        url: '/private/files/b.png',
        label: 'Lần 3 · ảnh 2',
        name: 'b.png',
        pins: [
          { n: 1, x: 0.5, y: 0.25, note: 'one' },
          { n: 3, x: 0.5, y: 0.25, note: 'three' },
        ],
      },
    ])
    expect(roundPictures(round({ result_files: '/private/files/a.png' }))).toEqual([{ url: '/private/files/a.png', label: 'Lần 1 · ảnh 1', name: 'a.png' }])
  })
})

describe('RoundCompare', () => {
  const pin = { x: 0.2, y: 0.5, author: 'a', creation: '2026-12-02 10:00:00', mine: 0 as const, file_url: '/private/files/r2.png' }
  const rounds = [
    round({ round_no: 1, result_files: '/private/files/r1.png' }),
    round({
      round_no: 2,
      result_files: '/private/files/r2.png\n/private/files/r2.mp4',
      pins: [
        { ...pin, name: 'p1', note: 'Trái' },
        { ...pin, name: 'p2', x: 0.8, note: 'Phải' },
      ],
    }),
  ]

  it('gives the mode buttons a phone-sized height', () => {
    render(<RoundCompare rounds={rounds} />)
    expect(screen.getByRole('button', { name: 'Cạnh nhau' }).className).toContain('mobile:h-11')
  })

  it('shows the two last rounds side by side first', () => {
    render(<RoundCompare rounds={rounds} />)
    expect(screen.getByRole('button', { name: 'Cạnh nhau' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 1' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Xem lớn: Lần 2 · ảnh 1' })).toBeTruthy()
    expect(screen.queryByRole('slider')).toBeNull()
  })

  it('clips the left round at the divider and keeps only the pins of the right round right of it', () => {
    render(<RoundCompare rounds={rounds} />)
    fireEvent.click(screen.getByRole('button', { name: 'Thanh trượt' }))
    const left = screen.getByRole('img', { name: 'Lần 1 · ảnh 1' })
    expect(left.style.clipPath).toBe('inset(0 50% 0 0)')
    expect(screen.queryByText('Ghim 1: Trái')).toBeNull()
    expect(screen.getByText('Ghim 2: Phải')).toBeTruthy()
    fireEvent.change(screen.getByRole('slider', { name: 'Vị trí thanh chia' }), { target: { value: '10' } })
    expect(left.style.clipPath).toBe('inset(0 90% 0 0)')
    expect(screen.getByText('Ghim 1: Trái')).toBeTruthy()
    // The video of round 2 is no picture to lay over another: only one picture to choose, so no picker.
    expect(screen.queryByRole('combobox', { name: 'Ảnh so sánh' })).toBeNull()
  })

  it('keeps the divider under a drag that leaves the frame, clamped to its two ends', () => {
    render(<RoundCompare rounds={rounds} />)
    fireEvent.click(screen.getByRole('button', { name: 'Thanh trượt' }))
    const frame = screen.getByRole('img', { name: 'Lần 1 · ảnh 1' }).parentElement!
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 200, top: 0, right: 300, bottom: 100, height: 100, x: 100, y: 0, toJSON: () => ({}) })
    const capture = vi.fn()
    frame.setPointerCapture = capture
    const slider = screen.getByRole('slider', { name: 'Vị trí thanh chia' })
    fireEvent.pointerDown(frame, { pointerId: 7, buttons: 1, clientX: 150 })
    expect(capture).toHaveBeenCalledWith(7)
    expect(slider.getAttribute('aria-valuetext')).toBe('25%')
    fireEvent.pointerMove(frame, { pointerId: 7, buttons: 1, clientX: 900 })
    expect(slider.getAttribute('aria-valuetext')).toBe('100%')
    fireEvent.pointerMove(frame, { pointerId: 7, buttons: 1, clientX: -50 })
    expect(slider.getAttribute('aria-valuetext')).toBe('0%')
  })

  it('lays the right round over the left one at the chosen opacity, with all its pins', () => {
    render(<RoundCompare rounds={rounds} />)
    fireEvent.click(screen.getByRole('button', { name: 'Chồng ảnh' }))
    const right = screen.getByRole('img', { name: 'Lần 2 · ảnh 1' })
    expect(right.style.opacity).toBe('0.5')
    fireEvent.change(screen.getByRole('slider', { name: 'Độ hiện của lần bên phải' }), { target: { value: '80' } })
    expect(right.style.opacity).toBe('0.8')
    expect(screen.getByText('Ghim 1: Trái')).toBeTruthy()
    expect(screen.getByText('Ghim 2: Phải')).toBeTruthy()
  })

  it('subtracts the right round from the left one in "Khác biệt", with no pins or opacity to set', () => {
    render(<RoundCompare rounds={rounds} />)
    fireEvent.click(screen.getByRole('button', { name: 'Khác biệt' }))
    expect(screen.getByRole('button', { name: 'Khác biệt' }).getAttribute('aria-pressed')).toBe('true')
    const right = screen.getByRole('img', { name: 'Lần 2 · ảnh 1' })
    expect(screen.getByRole('img', { name: 'Lần 1 · ảnh 1' })).toBeTruthy()
    expect(right.style.mixBlendMode).toBe('difference')
    expect(right.parentElement?.className).toContain('isolate')
    // The black backdrop: the frame's colour taken from itself.
    expect(right.parentElement?.querySelector('span.mix-blend-difference')).toBeTruthy()
    expect(screen.queryByRole('slider')).toBeNull()
    expect(screen.queryByText('Ghim 2: Phải')).toBeNull()
  })

  it('says so when one round has no picture at that place', () => {
    render(<RoundCompare rounds={[round({ round_no: 1, result_files: null }), round({ round_no: 2, result_files: '/private/files/r2.png' })]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Thanh trượt' }))
    expect(screen.getByText('Một trong hai lần không có ảnh này.')).toBeTruthy()
  })

  it('falls back to the last picture there is when the chosen rounds have fewer', () => {
    const two = '/private/files/a.png\n/private/files/b.png'
    render(<RoundCompare rounds={[round({ round_no: 1, result_files: '/private/files/r1.png' }), round({ round_no: 2, result_files: two }), round({ round_no: 3, result_files: two })]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Thanh trượt' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Ảnh so sánh' }), { target: { value: '1' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Lần bên trái' }), { target: { value: '1' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Lần bên phải' }), { target: { value: '1' } })
    expect(screen.queryByText('Một trong hai lần không có ảnh này.')).toBeNull()
    expect(screen.getAllByRole('img', { name: 'Lần 1 · ảnh 1' })).toHaveLength(2)
  })
})
