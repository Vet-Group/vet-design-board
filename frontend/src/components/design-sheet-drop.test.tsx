// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { allowForLoadedMachine, mockViewport, query } from '@vet/ui/test-support'
import { DESIGNER, NOT_NOW, actions, fields, options, round, sheet } from '../test-support/design-board-fixtures'
import type { DesignTaskSheet as SheetData } from '../types/design-board'
import { DesignTaskSheet } from './design-task-sheet'

const state: { sheet: SheetData | null } = { sheet: null }
const idle = () => ({ run: vi.fn(), busy: false })

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useDesignTask: () => query(state.sheet),
  useClaimDesignTask: () => idle(),
  useUnclaimDesignTask: () => idle(),
  useResumeDesignTask: () => idle(),
  useCancelDesignFix: () => idle(),
  useLockDesignPoints: () => idle(),
  useApproveDesignTask: () => idle(),
  useReturnDesignTask: () => idle(),
  useSetDesignPriority: () => idle(),
  useSubmitDesignTask: () => idle(),
  useEditSubmission: () => idle(),
  useAddDesignPin: () => idle(),
  useRemoveDesignPin: () => idle(),
  useAddDesignComment: () => idle(),
}))

allowForLoadedMachine()

function renderSheet(data: SheetData, decide = false) {
  state.sheet = data
  render(
    <DesignTaskSheet
      task={data.task.name}
      decide={decide}
      options={options()}
      onClose={vi.fn()}
      onOpenTask={vi.fn()}
      onCreateFrom={vi.fn()}
      onDone={vi.fn()}
      move={vi.fn((_task: string, _to: unknown, run: () => Promise<unknown>) => run()) as never}
    />,
  )
}

beforeEach(() => mockViewport(1440))
afterEach(cleanup)

const RESULTS = 'https://files.test/result-1.png\nhttps://files.test/result-2.png'
const working = (extra: Partial<SheetData> = {}) => sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['submit'], {}, NOT_NOW), ...extra })
const waiting = (extra: Partial<SheetData> = {}) =>
  sheet({
    task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 1 }),
    rounds: [round({ result_files: RESULTS })],
    actions: actions(['edit_submission'], {}, NOT_NOW),
    ...extra,
  })

const TYPES: Record<string, string> = { pdf: 'application/pdf', zip: 'application/zip', mp4: 'video/mp4' }
const files = (...names: string[]) => names.map((name) => new File(['x'], name, { type: TYPES[name.split('.').pop()!] ?? 'image/png' }))
const dragIn = (dropped: File[] = []) => fireEvent.dragEnter(document.body, { dataTransfer: { types: ['Files'], files: dropped } })
const layer = () => document.querySelector<HTMLElement>('[data-sheet-drop]')

describe('Dropping images on the sheet', () => {
  it('opens "Gửi kết quả" with the dropped images, checked as picked ones, for a designer who may hand in', () => {
    renderSheet(working())
    expect(layer()).toBeNull()
    dragIn()
    expect(screen.getByText('Thả ảnh để gửi kết quả')).toBeTruthy()
    fireEvent.drop(layer()!, { dataTransfer: { types: ['Files'], files: files('art.png', 'brief.pdf') } })
    expect(layer()).toBeNull()
    expect(screen.getByRole('heading', { name: 'Gửi kết quả' })).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Ảnh kết quả đã chọn' })).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['art.pngBỏ'])
    expect(screen.getByText('Đã bỏ qua 1 tệp: chỉ nhận ảnh, tối đa 10 ảnh.')).toBeTruthy()
    // With a step open the layer stays away: the step has its own drop zone.
    dragIn()
    expect(layer()).toBeNull()
  })

  it('opens "Sửa kết quả" with the dropped images added, for the designer of the round waiting for a decision', () => {
    renderSheet(waiting())
    dragIn()
    expect(screen.getByText('Thả ảnh để thêm vào kết quả')).toBeTruthy()
    fireEvent.drop(layer()!, { dataTransfer: { types: ['Files'], files: files('fix.png') } })
    expect(screen.getByRole('heading', { name: 'Sửa kết quả' })).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Thêm ảnh đã chọn' })).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['fix.pngBỏ'])
  })

  it('opens nothing for files the step would not take, and says so', () => {
    renderSheet(working())
    dragIn()
    fireEvent.drop(layer()!, { dataTransfer: { types: ['Files'], files: files('art.zip', 'clip.mp4') } })
    expect(screen.queryByRole('heading', { name: 'Gửi kết quả' })).toBeNull()
    expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toBe('Đã bỏ qua 2 tệp: chỉ nhận ảnh, tối đa 10 ảnh.')
  })

  it('offers no drop on a round that already holds the most images', () => {
    const ten = Array.from({ length: 10 }, (_, at) => `https://files.test/art-${at}.png`).join('\n')
    renderSheet(waiting({ rounds: [round({ result_files: ten })] }))
    dragIn()
    expect(layer()).toBeNull()
  })

  it('names files, not images, for the print file of an order task', () => {
    renderSheet(working({ task: fields({ status: 'in_progress', designer: DESIGNER, work_type: 'order', order_line: 'LINE-1', sku: 'TEE-ABC61' }) }))
    dragIn()
    expect(screen.getByText('Thả file để gửi kết quả')).toBeTruthy()
    fireEvent.drop(layer()!, { dataTransfer: { types: ['Files'], files: files('print.pdf') } })
    expect(within(screen.getByRole('list', { name: 'Print file đã chọn' })).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['PDFprint.pdfBỏ'])
  })

  it('keeps the page when files are dropped where nothing takes them', () => {
    // Nobody here may hand in, so no layer: the drop still does not leave for the file.
    renderSheet(waiting({ actions: actions(['approve', 'return'], {}, NOT_NOW) }))
    const transfer = { types: ['Files'], files: files('art.png'), dropEffect: 'move' }
    expect(fireEvent.dragOver(document.body, { dataTransfer: transfer })).toBe(false)
    expect(transfer.dropEffect).toBe('none')
    expect(fireEvent.drop(document.body, { dataTransfer: transfer })).toBe(false)
    // A drag of something else than files is left alone.
    expect(fireEvent.dragOver(document.body, { dataTransfer: { types: ['text/plain'], files: [] } })).toBe(true)
    cleanup()
    expect(fireEvent.drop(document.body, { dataTransfer: transfer })).toBe(true)
  })

  it('takes files again after an in-page drag whose source left the page', () => {
    renderSheet(working())
    fireEvent.dragStart(document.body)
    dragIn()
    expect(layer()).toBeNull()
    // No dragend came: the next press of the pointer ends it.
    fireEvent.pointerDown(document.body)
    dragIn()
    expect(layer()).not.toBeNull()
  })

  it('the dropped images are gone once the step is closed and opened again by its button', async () => {
    renderSheet(working())
    dragIn()
    fireEvent.drop(layer()!, { dataTransfer: { types: ['Files'], files: files('art.png') } })
    await userEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    expect(screen.queryByRole('list', { name: 'Ảnh kết quả đã chọn' })).toBeNull()
  })

  it('offers nothing to a person who may neither hand in nor edit, nor for a drag that starts in the page', () => {
    renderSheet(waiting({ actions: actions(['approve', 'return'], {}, NOT_NOW) }))
    dragIn()
    expect(layer()).toBeNull()
    cleanup()
    renderSheet(working())
    fireEvent.dragStart(document.body)
    dragIn()
    expect(layer()).toBeNull()
    fireEvent.dragEnd(document.body)
    dragIn()
    expect(layer()).not.toBeNull()
    // Leaving the layer (out of the window) takes it away.
    fireEvent.dragLeave(layer()!)
    expect(layer()).toBeNull()
    // Nor over the lightbox of a picture.
    const lightbox = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'yarl__portal' }))
    dragIn()
    expect(layer()).toBeNull()
    lightbox.remove()
  })
})
