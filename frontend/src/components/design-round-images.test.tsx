// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it,  } from 'vitest'
import { round } from '../test-support/design-board-fixtures'
import { RoundFileCheck, roundPictures } from './design-round-images'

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
