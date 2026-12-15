// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockViewport, query, allowForLoadedMachine } from '@vet/ui/test-support'
import { DESIGNER, NOT_NOW, actions, fields, options, round, sheet } from '../test-support/design-board-fixtures'
import { ORDER_REFUSED } from '../lib/design-board-api'
import type { DesignOrderSheet, DesignTaskSheet as SheetData } from '../types/design-board'
import { DesignTaskSheet } from './design-task-sheet'

const runs = { submit: vi.fn(), approve: vi.fn() }
const state: { sheet: SheetData | null } = { sheet: null }
const idle = (run: () => unknown = vi.fn()) => ({ run, busy: false })

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useDesignTask: () => query(state.sheet),
  uploadImages: async (files: readonly File[]) => JSON.stringify(files.map((file) => `FILE-${file.name}`)),
  useClaimDesignTask: () => idle(),
  useUnclaimDesignTask: () => idle(),
  useResumeDesignTask: () => idle(),
  useLockDesignPoints: () => idle(),
  useApproveDesignTask: () => idle(runs.approve),
  useReturnDesignTask: () => idle(),
  useAssignDesignTask: () => idle(),
  useSetDesignPriority: () => idle(),
  useUpdateDesignTask: () => idle(),
  useSubmitDesignTask: () => idle(runs.submit),
  usePauseDesignTask: () => idle(),
  useVoidDesignTask: () => idle(),
  useVoidDesignSku: () => idle(),
  useReviseDesignTask: () => idle(),
  useAnnotateDesignTask: () => idle(),
  useChangeDesignCategory: () => idle(),
  useAddDesignPin: () => idle(),
  useAddDesignComment: () => idle(),
  useRemoveDesignPin: () => idle(),
  useSkuLookup: () => query(null),
}))

allowForLoadedMachine()

const ORDER: DesignOrderSheet = {
  sku: 'TEE-ABC61',
  variant: 'Classic Tee',
  blank_variant: 'TEE-RED-M',
  colour: 'Red',
  size: 'Medium',
  store: 'ABC',
  picture: 'https://pictures.example.test/tee.jpg',
  print_specs: [{ offering: 'OFF-1', placement: 'front', min_width_px: 4500, min_height_px: 5400, dpi: 300, aspect_ratio: null, background: 'Trong suốt', formats: 'PNG' }],
  brief: [{ name: 'Tên', value: 'Zebulon' }],
}
const REFUSED = { approve: { allowed: false, reason: ORDER_REFUSED }, return: { allowed: false, reason: ORDER_REFUSED }, revise: { allowed: false, reason: ORDER_REFUSED }, void_sku: { allowed: false, reason: ORDER_REFUSED }, sibling: { allowed: false, reason: ORDER_REFUSED } }

const orderTask = (extra = {}) => fields({ work_type: 'order', sku: 'TEE-ABC61', sku_ref: null, placement: 'front', order_line: 'LINE-1', order_design: 'TEE-ABC61', designer: DESIGNER, first_designer: DESIGNER, ...extra })
const orderSheet = (extra: Partial<SheetData> = {}) => sheet({ task: orderTask(), order: ORDER, ...extra })

function renderSheet(data: SheetData) {
  state.sheet = data
  const props = { onClose: vi.fn(), onOpenTask: vi.fn(), onSearch: vi.fn(), onCreateFrom: vi.fn(), onDone: vi.fn(), move: vi.fn((_task: string, _to: unknown, run: () => Promise<unknown>) => run()) }
  render(<DesignTaskSheet task={data.task.name} decide={false} reviewer={false} options={options()} {...props} move={props.move as never} />)
  return props
}

const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent)

beforeEach(() => {
  mockViewport(1440)
  runs.submit.mockReset()
  runs.approve.mockReset()
})
afterEach(cleanup)

describe('the sheet of an order task', () => {
  it('shows the item, its placement and print size, and the brief the server sent', () => {
    renderSheet(orderSheet({ actions: actions(['submit'], REFUSED, NOT_NOW) }))
    const block = screen.getByRole('region', { name: 'Đơn hàng' })
    expect(within(block).getByText('TEE-ABC61')).toBeTruthy()
    expect(within(block).getByText('Classic Tee · Red · Medium')).toBeTruthy()
    expect(within(block).getByText('front')).toBeTruthy()
    expect(within(block).getByText(/tối thiểu 4\.500×5\.400 px|tối thiểu 4,500×5,400 px/)).toBeTruthy()
    expect(within(block).getByText('Zebulon')).toBeTruthy()
    expect(within(block).getByRole('img', { name: 'Ảnh sản phẩm TEE-ABC61' })).toBeTruthy()
    expect(screen.getByText('Trả đơn')).toBeTruthy()
  })

  it('says so when the person may not read the line, and shows no brief then', () => {
    renderSheet(orderSheet({ order: null, actions: actions([], REFUSED, NOT_NOW) }))
    expect(screen.getByText('Bạn không xem được dòng đơn hàng của task này.')).toBeTruthy()
    expect(screen.queryByText('Yêu cầu của khách')).toBeNull()
  })

  it('has no decision of a seller: nothing to approve, return, revise or add a SKU to', () => {
    renderSheet(orderSheet({ task: orderTask({ status: 'done', done_day: '2026-12-15', rounds_count: 1 }), rounds: [round()], actions: actions([], REFUSED, NOT_NOW) }))
    expect(buttons().filter((name) => /Duyệt|sửa thêm|SKU/.test(name ?? ''))).toEqual([])
    expect(screen.queryByText(ORDER_REFUSED)).toBeNull()
  })

  it('shows the fix Fulfillment asked for, and the designer hands in one file again', () => {
    renderSheet(orderSheet({ task: orderTask({ status: 'done', fix_requested: 1, fix_note: 'Cạnh bị cắt', rounds_count: 1 }), rounds: [round()], actions: actions(['submit'], REFUSED, NOT_NOW) }))
    expect(screen.getAllByText('Cần sửa file').length).toBeGreaterThan(0)
    expect(screen.getByText('Cạnh bị cắt')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Nộp bài' })).toBeTruthy()
  })

  it('takes exactly one image for the submit, with no link, and sends it as a move to done', async () => {
    const props = renderSheet(orderSheet({ task: orderTask({ status: 'in_progress' }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    runs.submit.mockResolvedValue('done')
    await userEvent.click(screen.getByRole('button', { name: 'Nộp bài' }))
    expect(screen.getByText('Nộp file in')).toBeTruthy()
    expect(screen.queryByLabelText('Link kết quả')).toBeNull()
    const send = screen.getByRole('button', { name: 'Nộp bài' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    const input = screen.getByLabelText('File in: Chọn ảnh') as HTMLInputElement
    expect(input.multiple).toBe(false)
    await userEvent.upload(input, new File(['x'], 'front.png', { type: 'image/png' }))
    expect(input.disabled).toBe(true)
    expect(send.disabled).toBe(false)
    await userEvent.click(send)
    await waitFor(() => expect(runs.submit).toHaveBeenCalled())
    expect(runs.submit).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress', result_links: undefined, result_files: JSON.stringify(['FILE-front.png']), note: undefined })
    expect(props.move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'done'])
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã nộp file TEE-ABC61, file đã vào đơn'))
  })
})
