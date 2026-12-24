// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DESIGNER, fields, round } from '../test-support/design-board-fixtures'
import { EditResultStep, pastedName } from './design-task-dialogs'

const runs = { edit: vi.fn(), upload: vi.fn() }
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useEditSubmission: () => ({ run: runs.edit, busy: false }),
  uploadImages: (files: File[], onProgress: (index: number, share: number) => void) => runs.upload(files, onProgress),
}))

afterEach(() => {
  cleanup()
  for (const run of Object.values(runs)) run.mockReset()
})

const png = (name: string) => new File(['x'], name, { type: 'image/png' })
const picked = (label: string) => within(screen.getByRole('list', { name: label })).getAllByRole('listitem').map((row) => row.textContent)

describe('pastedName', () => {
  const at = new Date(2026, 11, 16, 14, 30, 5)

  it('names a screenshot by the time it was pasted, and the next ones of the same paste after it', () => {
    expect(pastedName(png('image.png'), at).name).toBe('dan-anh-20261216-143005.png')
    expect(pastedName(new File(['x'], 'image.jpeg', { type: 'image/jpeg' }), at, 1).name).toBe('dan-anh-20261216-143005-2.jpg')
    expect(pastedName(new File(['x'], '', { type: 'image/webp' }), at).name).toBe('dan-anh-20261216-143005.webp')
    expect(pastedName(new File(['x'], '', { type: 'image/svg+xml' }), at).name).toBe('dan-anh-20261216-143005.svg')
  })

  it('keeps the name of a copied file', () => {
    const art = png('art.png')
    expect(pastedName(art, at)).toBe(art)
  })
})

describe('the uploads of "Gửi file khác thay"', () => {
  it('says how to add images and names a pasted screenshot', () => {
    render(<EditResultStep task={fields({ status: 'submitted', designer: DESIGNER })} round={round({ result_links: 'https://example.test/r1' })} move={vi.fn() as never} onBack={vi.fn()} onDone={vi.fn()} />)
    expect(screen.getByText('Kéo thả, chọn hoặc dán ảnh (Ctrl+V), tối đa 10.')).toBeTruthy()
    fireEvent.paste(document.body, { clipboardData: { files: [png('image.png')] } })
    expect(picked('Thêm ảnh đã chọn')[0]).toMatch(/^dan-anh-\d{8}-\d{6}\.pngBỏ$/)
  })

  it('shows how much of each image is sent, then the refusal of a file too heavy, in the same words', async () => {
    let fail: (error: unknown) => void = () => undefined
    let progress: (index: number, share: number) => void = () => undefined
    runs.upload.mockImplementation((_files: File[], onProgress: typeof progress) => {
      progress = onProgress
      return new Promise((_, reject) => (fail = reject))
    })
    render(<EditResultStep task={fields({ status: 'submitted', designer: DESIGNER })} round={round({ result_links: 'https://example.test/r1' })} move={vi.fn() as never} onBack={vi.fn()} onDone={vi.fn()} />)
    fireEvent.paste(document.body, { clipboardData: { files: [png('art.png'), png('back.png')] } })
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    act(() => progress(1, 0.4))
    const bars = screen.getAllByRole('progressbar')
    expect(bars.map((bar) => [bar.getAttribute('aria-label'), (bar as HTMLProgressElement).value])).toEqual([
      ['Đang tải art.png', 0],
      ['Đang tải back.png', 40],
    ])
    await act(async () => fail({ kind: 'server', status: 413, title: 'File quá 50 MB', detail: 'art.png nặng hơn 50 MB.' }))
    expect(screen.getByText('File quá 50 MB')).toBeTruthy()
    expect(screen.queryAllByRole('progressbar')).toEqual([])
    expect(runs.edit).not.toHaveBeenCalled()
  })

  it('shows the progress of a replaced image and of an added one', async () => {
    let progress: (index: number, share: number) => void = () => undefined
    runs.upload.mockImplementation((_files: File[], onProgress: typeof progress) => {
      progress = onProgress
      return new Promise(() => undefined)
    })
    const sent = round({ result_files: 'https://files.test/old.png' })
    render(<EditResultStep task={fields({ status: 'submitted', designer: DESIGNER })} round={sent} move={vi.fn() as never} onBack={vi.fn()} onDone={vi.fn()} />)
    await userEvent.upload(screen.getByLabelText('Thay ảnh old.png'), png('new.png'))
    fireEvent.paste(document.body, { clipboardData: { files: [png('more.png')] } })
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    act(() => {
      progress(0, 0.5)
      progress(1, 1)
    })
    expect(screen.getAllByRole('progressbar').map((bar) => [bar.getAttribute('aria-label'), (bar as HTMLProgressElement).value])).toEqual([
      ['Đang tải new.png', 50],
      ['Đang tải more.png', 100],
    ])
  })
})
