// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { DesignTaskLarkFiles } from '../types/design-board'
import { LarkFilesBlock } from './design-task-lark-files'

const GROUPS: DesignTaskLarkFiles[] = [
  {
    field: 'lark_result',
    label: 'Ảnh kết quả',
    files: [
      { url: '/private/files/result-a1b2.png', name: 'result.png' },
      { url: '/private/files/result-c3d4.JPG', name: 'result-2.JPG' },
    ],
  },
  { field: 'lark_result_video', label: 'Video kết quả', files: [{ url: '/private/files/clip-e5f6.mp4', name: 'clip.mp4' }] },
  { field: 'lark_original', label: 'Mẫu gốc', files: [{ url: '/private/files/master-a7b8.tif', name: 'master.tif' }] },
]

describe('LarkFilesBlock', () => {
  afterEach(cleanup)

  it('shows each Lark column with its pictures as thumbnails and its other files as links', () => {
    render(<LarkFilesBlock groups={GROUPS} />)
    const block = within(screen.getByRole('region', { name: 'Tệp từ Lark' }))
    expect(block.getByText('Ảnh kết quả')).toBeTruthy()
    expect(block.getByText('Video kết quả')).toBeTruthy()
    expect(block.getByText('Mẫu gốc')).toBeTruthy()
    const pictures = block.getAllByRole('img').map((img) => img.getAttribute('src'))
    expect(pictures).toEqual(['/private/files/result-a1b2.png', '/private/files/result-c3d4.JPG'])
    expect(block.getByRole('link', { name: 'clip.mp4' }).getAttribute('href')).toBe('/private/files/clip-e5f6.mp4')
    expect(block.getByRole('link', { name: 'master.tif' }).getAttribute('href')).toBe('/private/files/master-a7b8.tif')
    // Sentence case: capitals stack Vietnamese diacritics.
    expect(block.getByRole('heading', { name: 'Tệp từ Lark' }).className).not.toContain('uppercase')
  })

  it('shows nothing when no file was copied', () => {
    const { container } = render(<LarkFilesBlock groups={[]} />)
    expect(container.innerHTML).toBe('')
  })
})
