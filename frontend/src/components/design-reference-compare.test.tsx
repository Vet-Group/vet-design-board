// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { allowForLoadedMachine, mockViewport, query } from '@vet/ui/test-support'
import { DESIGNER, NOT_NOW, actions, fields, options, round, sheet } from '../test-support/design-board-fixtures'
import type { DesignTaskSheet as SheetData } from '../types/design-board'
import { ReferenceCompare, referencePictures } from './design-reference-compare'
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
const waiting = (extra: Partial<SheetData> = {}) =>
  sheet({
    task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 1 }),
    rounds: [round({ result_files: RESULTS })],
    actions: actions(['edit_submission'], {}, NOT_NOW),
    ...extra,
  })

const LARK = [
  { field: 'lark_reference', label: 'Ảnh tham khảo', files: [{ url: 'https://files.test/lark-ref.jpg', name: 'lark-ref.jpg' }, { url: 'https://files.test/customer.jpg', name: 'customer.jpg' }] },
  { field: 'lark_original', label: 'Mẫu gốc', files: [{ url: 'https://files.test/original.png', name: 'original.png' }, { url: 'https://files.test/original.psd', name: 'original.psd' }] },
  { field: 'lark_customer_photo', label: 'Ảnh khách', files: [{ url: 'https://files.test/customer.jpeg', name: 'customer.jpeg' }] },
  { field: 'lark_result', label: 'Ảnh kết quả', files: [{ url: 'https://files.test/old-result.png', name: 'old-result.png' }] },
]

describe('referencePictures', () => {
  it('takes the brief images, then the Lark reference and original pictures, never the customer photo or its copy', () => {
    expect(referencePictures({ reference_files: ['https://files.test/brief.png'], lark_files: LARK })).toEqual([
      { url: 'https://files.test/brief.png', label: 'Ảnh tham khảo 1' },
      { url: 'https://files.test/lark-ref.jpg', label: 'Ảnh tham khảo 2' },
      { url: 'https://files.test/original.png', label: 'Mẫu gốc 1' },
    ])
  })
})

describe('So sánh với ảnh tham khảo', () => {
  const COMPARE = 'So sánh với ảnh tham khảo'
  const renderCompare = (data: SheetData) => render(<ReferenceCompare references={referencePictures(data)} round={data.rounds.at(-1)!} />)

  it('is offered only with a reference image and a result image', () => {
    renderCompare(waiting())
    expect(screen.queryByRole('button', { name: COMPARE })).toBeNull()
    cleanup()
    renderCompare(waiting({ reference_files: ['https://files.test/brief.png'], rounds: [round({ result_files: 'https://files.test/clip.mp4' })] }))
    expect(screen.queryByRole('button', { name: COMPARE })).toBeNull()
    cleanup()
    // The PDF print file of an order task is no picture.
    renderCompare(waiting({ reference_files: ['https://files.test/brief.png'], rounds: [round({ result_files: 'https://files.test/print.pdf' })] }))
    expect(screen.queryByRole('button', { name: COMPARE })).toBeNull()
    cleanup()
    renderCompare(waiting({ lark_files: LARK.filter((group) => group.field === 'lark_customer_photo') }))
    expect(screen.queryByRole('button', { name: COMPARE })).toBeNull()
  })

  it('compares a chosen reference with a chosen result, side by side, with the slider or laid over', async () => {
    renderCompare(waiting({ reference_files: ['https://files.test/brief.png'], lark_files: LARK }))
    await userEvent.click(screen.getByRole('button', { name: COMPARE }))
    const view = screen.getByRole('region', { name: COMPARE })
    expect(within(view).getAllByRole('button', { pressed: false }).map((button) => button.textContent)).toContain('Thanh trượt')
    expect(within(view).queryByRole('button', { name: 'Khác biệt' })).toBeNull()
    const references = within(view).getByRole('group', { name: 'Ảnh tham khảo' })
    expect(within(references).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Ảnh tham khảo 1', 'Ảnh tham khảo 2', 'Mẫu gốc 1'])
    expect(within(view).getByRole('button', { name: 'Xem lớn: Ảnh tham khảo 1' })).toBeTruthy()
    await userEvent.click(within(references).getByRole('button', { name: 'Mẫu gốc 1' }))
    expect(within(references).getByRole('button', { name: 'Mẫu gốc 1' }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(within(within(view).getByRole('group', { name: 'Ảnh kết quả' })).getByRole('button', { name: 'Lần 1 · ảnh 2' }))
    expect(within(view).getByRole('button', { name: 'Xem lớn: Mẫu gốc 1' })).toBeTruthy()
    expect(within(view).getByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 2' })).toBeTruthy()

    await userEvent.click(within(view).getByRole('button', { name: 'Thanh trượt' }))
    expect(within(view).getByRole('img', { name: 'Mẫu gốc 1' }).getAttribute('src')).toBe('https://files.test/original.png')
    expect(within(view).getByRole('img', { name: 'Lần 1 · ảnh 2' }).getAttribute('src')).toBe('https://files.test/result-2.png')
    expect(within(view).getByRole('slider', { name: 'Vị trí thanh chia' })).toBeTruthy()
    await userEvent.click(within(view).getByRole('button', { name: 'Chồng ảnh' }))
    fireEvent.change(within(view).getByRole('slider', { name: 'Độ hiện của ảnh kết quả' }), { target: { value: '30' } })
    expect((within(view).getByRole('img', { name: 'Lần 1 · ảnh 2' }) as HTMLImageElement).style.opacity).toBe('0.3')
  })

  it('offers only the image results of a round that also holds a PDF', async () => {
    renderCompare(waiting({ reference_files: ['https://files.test/brief.png'], rounds: [round({ result_files: 'https://files.test/print.pdf\nhttps://files.test/art.png\nhttps://files.test/back.png' })] }))
    await userEvent.click(screen.getByRole('button', { name: COMPARE }))
    const view = screen.getByRole('region', { name: COMPARE })
    expect(within(within(view).getByRole('group', { name: 'Ảnh kết quả' })).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Lần 1 · ảnh 2', 'Lần 1 · ảnh 3'])
    expect(within(view).getByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 2' })).toBeTruthy()
  })

  it('is in "Duyệt kết quả" too', () => {
    renderPage(waiting({ reference_files: ['https://files.test/brief.png'], actions: actions(['approve', 'return'], {}, NOT_NOW) }), true)
    const step = screen.getByRole('dialog', { name: 'Duyệt kết quả' })
    expect(within(step).getByRole('button', { name: COMPARE })).toBeTruthy()
    // Only there while the step is open.
    expect(screen.getAllByRole('button', { name: COMPARE })).toHaveLength(1)
  })
})
