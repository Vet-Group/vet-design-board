// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { allowForLoadedMachine, mockViewport, query } from '@vet/ui/test-support'
import { DESIGNER, NOT_NOW, actions, fields, options, round, sheet } from '../test-support/design-board-fixtures'
import type { DesignTaskSheet as SheetData } from '../types/design-board'
import { renderTaskPage } from '../test-support/task-page'

const state: { sheet: SheetData | null } = { sheet: null }
const idle = () => ({ run: vi.fn(), busy: false })

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../lib/design-board-realtime', () => ({ useDesignTaskChanged: () => undefined }))
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useDesignTask: () => query(state.sheet),
  useDesignBoardOptions: () => query(options()),
  useCreateDesignTask: () => idle(),
  useDesignDuplicates: () => query([]),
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

function renderPage(data: SheetData, decide = false, reviewer = false) {
  state.sheet = data
  return renderTaskPage(data.task.name, { search: decide ? '?decide=1' : '', features: ['design.board.read', 'design.task.work', ...(reviewer ? ['design.task.decide'] : [])] })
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

describe('Dropping images on the page of a task', () => {
  it('puts the dropped images in the hand-in, checked as picked ones, for a designer who may hand in', async () => {
    renderPage(working())
    expect(layer()).toBeNull()
    dragIn()
    expect(screen.getByText('Thả ảnh để gửi kết quả')).toBeTruthy()
    fireEvent.drop(layer()!, { dataTransfer: { types: ['Files'], files: files('art.png', 'brief.pdf') } })
    expect(layer()).toBeNull()
    const form = within(screen.getByRole('region', { name: 'Gửi kết quả' }))
    expect(await form.findByText('art.png')).toBeTruthy()
    expect(form.queryByText('brief.pdf')).toBeNull()
    expect(form.getByText('Đã bỏ qua 1 tệp: chỉ nhận ảnh, tối đa 10 ảnh.')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens "Sửa kết quả" with the dropped images added, for the designer of the round waiting for a decision', () => {
    renderPage(waiting())
    dragIn()
    expect(screen.getByText('Thả ảnh để thêm vào kết quả')).toBeTruthy()
    fireEvent.drop(layer()!, { dataTransfer: { types: ['Files'], files: files('fix.png') } })
    expect(screen.getByRole('heading', { name: 'Sửa kết quả' })).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Thêm ảnh đã chọn' })).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['fix.pngBỏ'])
  })

  it('takes no file the hand-in would not take, and says so', async () => {
    renderPage(working())
    dragIn()
    fireEvent.drop(layer()!, { dataTransfer: { types: ['Files'], files: files('art.zip', 'clip.mp4') } })
    expect(await screen.findByText('Đã bỏ qua 2 tệp: chỉ nhận ảnh, tối đa 10 ảnh.')).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Ảnh kết quả đã chọn' })).toBeNull()
  })

  it('offers no drop on a round that already holds the most images', () => {
    const ten = Array.from({ length: 10 }, (_, at) => `https://files.test/art-${at}.png`).join('\n')
    renderPage(waiting({ rounds: [round({ result_files: ten })] }))
    dragIn()
    expect(layer()).toBeNull()
  })

  it('names files, not images, for the print file of an order task', async () => {
    renderPage(working({ task: fields({ status: 'in_progress', designer: DESIGNER, work_type: 'order', order_line: 'LINE-1', sku: 'TEE-ABC61' }) }))
    dragIn()
    expect(screen.getByText('Thả file để gửi kết quả')).toBeTruthy()
    fireEvent.drop(layer()!, { dataTransfer: { types: ['Files'], files: files('print.pdf') } })
    expect(within(await screen.findByRole('list', { name: 'Print file đã chọn' })).getByText('print.pdf')).toBeTruthy()
  })

  it('keeps the page when files are dropped where nothing takes them', () => {
    // Nobody here may hand in, so no layer: the drop still does not leave for the file.
    renderPage(waiting({ actions: actions(['approve', 'return'], {}, NOT_NOW) }))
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
    renderPage(working())
    fireEvent.dragStart(document.body)
    dragIn()
    expect(layer()).toBeNull()
    // No dragend came: the next press of the pointer ends it.
    fireEvent.pointerDown(document.body)
    dragIn()
    expect(layer()).not.toBeNull()
  })

  it('the images dropped on an edit are gone once the step is closed and opened again by its button', async () => {
    renderPage(waiting())
    dragIn()
    fireEvent.drop(layer()!, { dataTransfer: { types: ['Files'], files: files('fix.png') } })
    // With a step open the layer stays away: the step has its own drop zone.
    dragIn()
    expect(layer()).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    await userEvent.click(screen.getByRole('button', { name: 'Sửa kết quả' }))
    expect(screen.queryByRole('list', { name: 'Thêm ảnh đã chọn' })).toBeNull()
  })

  it('offers nothing to a person who may neither hand in nor edit, nor for a drag that starts in the page', () => {
    renderPage(waiting({ actions: actions(['approve', 'return'], {}, NOT_NOW) }))
    dragIn()
    expect(layer()).toBeNull()
    cleanup()
    renderPage(working())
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
