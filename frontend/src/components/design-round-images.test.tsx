// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { round } from '@/test-support/design-board-fixtures'
import { RoundFileCheck } from './design-round-images'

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
