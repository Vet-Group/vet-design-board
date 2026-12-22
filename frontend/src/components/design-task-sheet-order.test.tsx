// @vitest-environment jsdom
import type { ReactElement } from 'react'
import { cleanup, render as renderUi, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockViewport, query, allowForLoadedMachine } from '@vet/ui/test-support'
import { choose } from '../test-support/combobox'
import { DESIGNER, NOT_NOW, actions, fields, options, round, sheet } from '../test-support/design-board-fixtures'
import { ORDER_REFUSED } from '../lib/design-board-api'
import type { DesignOrderSheet, DesignTaskAction, DesignTaskSheet as SheetData } from '../types/design-board'
import { DesignTaskSheet } from './design-task-sheet'

// The order number links with the router's Link.
const render = (ui: ReactElement) => renderUi(ui, { wrapper: MemoryRouter })

const runs = { submit: vi.fn(), approve: vi.fn(), cancelFix: vi.fn(), claim: vi.fn() }
const state: { sheet: SheetData | null } = { sheet: null }
const idle = (run: () => unknown = vi.fn()) => ({ run, busy: false })

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useDesignTask: () => query(state.sheet),
  uploadImages: async (files: readonly File[]) => JSON.stringify(files.map((file) => `FILE-${file.name}`)),
  useClaimDesignTask: () => idle(runs.claim),
  useUnclaimDesignTask: () => idle(),
  useResumeDesignTask: () => idle(),
  useCancelDesignFix: () => idle(runs.cancelFix),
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
  order: 'SO-0042',
  order_open: true,
  print_specs: [{ offering: 'OFF-1', placement: 'front', min_width_px: 4500, min_height_px: 5400, dpi: 300, aspect_ratio: null, background: 'Trong suốt', formats: 'PNG' }],
  brief: [{ name: 'Tên', value: 'Zebulon' }],
}
const REFUSED = { approve: { allowed: false, reason: ORDER_REFUSED }, return: { allowed: false, reason: ORDER_REFUSED }, revise: { allowed: false, reason: ORDER_REFUSED }, void_sku: { allowed: false, reason: ORDER_REFUSED }, sibling: { allowed: false, reason: ORDER_REFUSED }, withdraw_approval: { allowed: false, reason: ORDER_REFUSED } }

const orderTask = (extra = {}) => fields({ work_type: 'order', sku: 'TEE-ABC61', sku_ref: null, placement: 'front', order_line: 'LINE-1', order_design: 'TEE-ABC61', designer: DESIGNER, first_designer: DESIGNER, ...extra })
const orderSheet = (extra: Partial<SheetData> = {}) => sheet({ task: orderTask(), order: ORDER, ...extra })

const MATCHED = 'Đã khớp tên/số/màu với yêu cầu'
const ORDER_CATEGORIES = [{ name: 'CAT-WRAP', category_name: 'Đổi tên', points: 1, difficulty: null }]

function renderSheet(data: SheetData) {
  state.sheet = data
  const props = { onClose: vi.fn(), onOpenTask: vi.fn(), onSearch: vi.fn(), onCreateFrom: vi.fn(), onDone: vi.fn(), move: vi.fn((_task: string, _to: unknown, run: () => Promise<unknown>) => run()) }
  render(<DesignTaskSheet task={data.task.name} decide={false} reviewer={false} options={{ ...options(), order_categories: ORDER_CATEGORIES }} {...props} move={props.move as never} />)
  return props
}

const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent)

beforeEach(() => {
  mockViewport(1440)
  runs.submit.mockReset()
  runs.approve.mockReset()
  runs.cancelFix.mockReset()
})
afterEach(cleanup)

describe('the sheet of an order task', () => {
  it('shows the item, its placement and print size, and the brief the server sent', () => {
    renderSheet(orderSheet({ actions: actions(['submit'], REFUSED, NOT_NOW) }))
    const block = screen.getByRole('region', { name: 'Mặt hàng' })
    expect(within(block).getByText('TEE-ABC61')).toBeTruthy()
    expect(within(block).getByText('Classic Tee · Red · Medium')).toBeTruthy()
    expect(within(block).getByText('front')).toBeTruthy()
    expect(within(block).getByText(/tối thiểu 4\.500×5\.400 px|tối thiểu 4,500×5,400 px/)).toBeTruthy()
    expect(within(block).getByText('Zebulon')).toBeTruthy()
    expect(within(block).getByRole('img', { name: 'Ảnh sản phẩm TEE-ABC61' })).toBeTruthy()
    expect(screen.getByText('Trả đơn')).toBeTruthy()
  })

  it('links the order number back to the order page, and shows none without the order', () => {
    renderSheet(orderSheet({ actions: actions(['submit'], REFUSED, NOT_NOW) }))
    const block = screen.getByRole('region', { name: 'Mặt hàng' })
    expect(within(block).getByText('Số đơn')).toBeTruthy()
    expect(within(block).getByRole('link', { name: 'SO-0042' }).getAttribute('href')).toBe('/fulfillment/orders/SO-0042')
    cleanup()
    renderSheet(orderSheet({ order: { ...ORDER, order: 'SO 0043' } }))
    expect(screen.getByRole('link', { name: 'SO 0043' }).getAttribute('href')).toBe('/fulfillment/orders/SO%200043')
    cleanup()
    // A person without the Fulfillment feature reads the number, not a link to a page they cannot open.
    renderSheet(orderSheet({ order: { ...ORDER, order_open: false } }))
    expect(within(screen.getByRole('region', { name: 'Mặt hàng' })).getByText('SO-0042').closest('a')).toBeNull()
    cleanup()
    renderSheet(orderSheet({ order: { ...ORDER, order: null } }))
    expect(screen.queryByText('Số đơn')).toBeNull()
  })

  it('shows the product once: the empty one of the brief is left out for an order task, not for another', () => {
    renderSheet(orderSheet({ task: orderTask({ product: null }) }))
    expect(screen.getAllByText('Sản phẩm')).toHaveLength(1)
    expect(within(screen.getByRole('region', { name: 'Mặt hàng' })).getByText('Sản phẩm')).toBeTruthy()
    cleanup()
    // A product the task does hold still shows beside the item's.
    renderSheet(orderSheet({ task: orderTask({ product: 'MUG' }) }))
    expect(screen.getAllByText('Sản phẩm')).toHaveLength(2)
    cleanup()
    renderSheet(sheet({ task: fields({ product: null }) }))
    expect(within(screen.getByRole('region', { name: 'Yêu cầu' })).getByText('Sản phẩm')).toBeTruthy()
  })

  it('says so when the person may not read the line, and shows no brief then', () => {
    renderSheet(orderSheet({ order: null, actions: actions([], REFUSED, NOT_NOW) }))
    expect(screen.getByText('Bạn không xem được mặt hàng của task này.')).toBeTruthy()
    expect(screen.queryByText('Yêu cầu của khách')).toBeNull()
  })

  it('has no decision of a seller: nothing to approve, return, revise or add a SKU to', () => {
    renderSheet(orderSheet({ task: orderTask({ status: 'done', done_day: '2026-12-15', rounds_count: 1 }), rounds: [round()], actions: actions([], REFUSED, NOT_NOW) }))
    expect(buttons().filter((name) => /duyệt|sửa thêm|SKU/i.test(name ?? ''))).toEqual([])
    expect(screen.queryByText(ORDER_REFUSED)).toBeNull()
  })

  it('says "Cần sửa" for a done task with a fix asked of it, and "Xong" for a plain done one', () => {
    renderSheet(orderSheet({ task: orderTask({ status: 'done', fix_requested: 1, rounds_count: 1 }), rounds: [round()], actions: actions(['submit'], REFUSED, NOT_NOW) }))
    expect(screen.getByText('Cần sửa')).toBeTruthy()
    expect(screen.queryByText('Xong')).toBeNull()
    cleanup()
    renderSheet(orderSheet({ task: orderTask({ status: 'done', fix_requested: 0, rounds_count: 1 }), rounds: [round()], actions: actions([], REFUSED, NOT_NOW) }))
    expect(screen.getByText('Xong')).toBeTruthy()
    expect(screen.queryByText('Cần sửa')).toBeNull()
  })

  it('shows the fix Fulfillment asked for, and the designer hands in one file again', () => {
    renderSheet(orderSheet({ task: orderTask({ status: 'done', fix_requested: 1, fix_note: 'Cạnh bị cắt', rounds_count: 1 }), rounds: [round()], actions: actions(['submit'], REFUSED, NOT_NOW) }))
    expect(screen.getAllByText('Cần sửa file').length).toBeGreaterThan(0)
    expect(screen.getByText('Cạnh bị cắt')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Gửi kết quả' })).toBeTruthy()
    expect(screen.queryByText(/điểm không đổi/)).toBeNull()
  })

  it('lets the Creative Lead give a pending fix to another designer, and shows no such control for a done task without a fix', async () => {
    const pending = orderTask({ status: 'done', fix_requested: 1, fix_note: 'Cạnh bị cắt', rounds_count: 1 })
    renderSheet(orderSheet({ task: pending, rounds: [round()], actions: actions(['assign'], REFUSED, NOT_NOW) }))
    expect(screen.getByRole('button', { name: 'Giao cho' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Đổi designer' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Giao cho' }))
    expect(screen.getByRole('button', { name: 'Giao' })).toBeTruthy()
    cleanup()
    renderSheet(orderSheet({ task: orderTask({ status: 'done', rounds_count: 1 }), rounds: [round()], actions: actions([], { ...REFUSED, assign: { allowed: false, reason: NOT_NOW } }, NOT_NOW) }))
    expect(buttons()).not.toContain('Giao cho')
  })

  it('lets Fulfillment take a fix back, which says so and leaves the task done', async () => {
    const props = renderSheet(orderSheet({ task: orderTask({ status: 'done', fix_requested: 1, fix_note: 'Cạnh bị cắt', rounds_count: 1 }), rounds: [round()], actions: actions(['cancel_fix', 'void'], REFUSED, NOT_NOW) }))
    runs.cancelFix.mockResolvedValue('done')
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ yêu cầu sửa' }))
    expect(runs.cancelFix).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'done' })
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã huỷ yêu cầu sửa file TEE-ABC61'))
  })

  it('offers no way to take a fix back when none is asked', () => {
    renderSheet(orderSheet({ task: orderTask({ status: 'done', rounds_count: 1 }), rounds: [round()], actions: actions(['void'], { ...REFUSED, cancel_fix: { allowed: false, reason: NOT_NOW } }, NOT_NOW) }))
    expect(buttons()).not.toContain('Huỷ yêu cầu sửa')
  })

  it('takes exactly one image for the submit, with no link, and sends it as a move to done', async () => {
    const props = renderSheet(orderSheet({ task: orderTask({ status: 'in_progress' }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    runs.submit.mockResolvedValue({ status: 'done', state: 'taken_in' })
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    expect(screen.getByText('Gửi Print file')).toBeTruthy()
    expect(screen.queryByLabelText('Link kết quả')).toBeNull()
    const send = screen.getByRole('button', { name: 'Gửi kết quả' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    const input = screen.getByLabelText('Print file: Chọn file') as HTMLInputElement
    expect(input.multiple).toBe(false)
    expect(input.accept).toBe('image/png,image/jpeg,application/pdf')
    await userEvent.upload(input, new File(['x'], 'front.png', { type: 'image/png' }))
    expect(input.disabled).toBe(true)
    // The designer says they checked the brief before the button is on (the server does not check it).
    expect(send.disabled).toBe(true)
    await userEvent.click(screen.getByLabelText(MATCHED))
    expect(send.disabled).toBe(false)
    await userEvent.click(send)
    await waitFor(() => expect(runs.submit).toHaveBeenCalled())
    expect(runs.submit).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress', result_links: undefined, result_files: JSON.stringify(['FILE-front.png']), note: undefined, category: 'CAT-WRAP' })
    expect(props.move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'done'])
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã gửi Print file TEE-ABC61, file đã vào đơn'))
  })

  it('shows the category a lead set after the claim locked, and sends none with the hand-in', async () => {
    renderSheet(orderSheet({ task: orderTask({ status: 'in_progress', category: 'CAT-WRAP', category_locked: true }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    runs.submit.mockResolvedValue({ status: 'done', state: 'taken_in' })
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    expect((screen.getByRole('combobox', { name: /Loại thiết kế/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Creative Lead đã đổi loại thiết kế, lần gửi này giữ loại đó.')).toBeTruthy()
    await userEvent.upload(screen.getByLabelText('Print file: Chọn file'), new File(['x'], 'front.png', { type: 'image/png' }))
    await userEvent.click(screen.getByLabelText(MATCHED))
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    await waitFor(() => expect(runs.submit).toHaveBeenCalledWith(expect.objectContaining({ category: undefined })))
  })
})

describe('the submit of an order task', () => {
  const submitWith = async (file: File, answer: unknown) => {
    const props = renderSheet(orderSheet({ task: orderTask({ status: 'in_progress' }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    runs.submit.mockResolvedValue(answer)
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    await userEvent.upload(screen.getByLabelText('Print file: Chọn file'), file)
    await userEvent.click(screen.getByLabelText(MATCHED))
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    return props
  }

  it('takes a PDF and leaves out any other kind of file', async () => {
    renderSheet(orderSheet({ task: orderTask({ status: 'in_progress' }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    const input = screen.getByLabelText('Print file: Chọn file') as HTMLInputElement
    await userEvent.upload(input, new File(['x'], 'front.gif', { type: 'image/gif' }), { applyAccept: false })
    expect(screen.getByText(/chỉ nhận PNG, JPG hoặc PDF/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Gửi kết quả' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.upload(input, new File(['x'], 'front.pdf', { type: 'application/pdf' }))
    await userEvent.click(screen.getByLabelText(MATCHED))
    expect((screen.getByRole('button', { name: 'Gửi kết quả' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it.each([
    ['taken_in', 'Đã gửi Print file TEE-ABC61, file đã vào đơn'],
    ['duplicate', 'Đã gửi Print file TEE-ABC61: file này giống file đang dùng trong đơn, đơn không đổi'],
    ['kept_existing', 'Đã gửi Print file TEE-ABC61: đơn đang dùng một file khác nên file này chưa được thay vào'],
  ])('says what the order did with the file: %s', async (state, said) => {
    const props = await submitWith(new File(['x'], 'front.png', { type: 'image/png' }), { status: 'done', state })
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith(said))
  })
})

describe('the hand-in of an order task as a link on the NAS', () => {
  it('takes one preview image and one link, and says the link was sent', async () => {
    const props = renderSheet(orderSheet({ task: orderTask({ status: 'in_progress' }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    runs.submit.mockResolvedValue({ status: 'done', state: 'link' })
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    await choose(null, 'Cách giao', 'Link NAS Print file')
    const input = screen.getByLabelText('Ảnh xem trước: Chọn file') as HTMLInputElement
    expect(input.accept).toBe('image/png,image/jpeg,image/webp')
    await userEvent.upload(input, new File(['x'], 'preview.webp', { type: 'image/webp' }))
    await userEvent.click(screen.getByLabelText(MATCHED))
    const send = screen.getByRole('button', { name: 'Gửi kết quả' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    await userEvent.type(screen.getByLabelText(/Link NAS Print file/), 'https://nas.example.test/front.png')
    expect(send.disabled).toBe(false)
    await userEvent.click(send)
    await waitFor(() =>
      expect(runs.submit).toHaveBeenCalledWith({
        task: 'DT-0001',
        seen_status: 'in_progress',
        result_links: 'https://nas.example.test/front.png',
        result_files: JSON.stringify(['FILE-preview.webp']),
        note: undefined,
        category: 'CAT-WRAP',
      }),
    )
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã gửi link Print file TEE-ABC61'))
  })
})

it('offers no link on the NAS for a fix of a task whose file is in the order', async () => {
  renderSheet(orderSheet({ task: orderTask({ status: 'done', fix_requested: 1, rounds_count: 1 }), rounds: [round({ result_links: null, result_files: 'https://files.example.test/front.png' })], actions: actions(['submit'], REFUSED, NOT_NOW) }))
  await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
  expect(screen.getByLabelText('Print file: Chọn file')).toBeTruthy()
  expect(screen.queryByText('Cách giao')).toBeNull()
})

describe('the brief of an order task', () => {
  it('copies a value of the brief and shows the customer picture with a way to download it', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const photo = 'https://cdn.example.test/u/cat.JPG?v=2'
    renderSheet(orderSheet({ order: { ...ORDER, brief: [{ name: 'Name', value: 'Anna', hidden: false }, { name: 'Photo', value: photo, hidden: false }, { name: 'Raw', value: 'https://cdn.example.test/a.heic', hidden: false }] } }))
    await userEvent.click(screen.getByRole('button', { name: 'Chép Name' }))
    expect(writeText).toHaveBeenCalledWith('Anna')
    expect(await screen.findByRole('button', { name: 'Chép Name' })).toHaveProperty('textContent', 'Đã chép')
    const img = screen.getByRole('img', { name: 'Ảnh khách: Photo' }) as HTMLImageElement
    expect([img.src, img.getAttribute('referrerpolicy')]).toEqual([photo, 'no-referrer'])
    // A HEIC picture is not shown by the browser: only its download.
    expect(screen.queryByRole('img', { name: 'Ảnh khách: Raw' })).toBeNull()
    expect(screen.getAllByRole('link', { name: 'Tải ảnh' }).map((link) => link.getAttribute('href'))).toEqual([photo, 'https://cdn.example.test/a.heic'])
    expect(screen.getByText(/hoặc ảnh xem trước \+ link NAS/)).toBeTruthy()
  })

  it('shows only the shape of the brief to a person who may not read the line', () => {
    renderSheet(orderSheet({ order: null, task: orderTask({ brief_shape: { fields: 3, photos: 1, personalized: true } }) }))
    expect(screen.getByText('3 thông tin của khách · 1 ảnh khách')).toBeTruthy()
  })

  it('marks an order task due within hours as urgent', () => {
    renderSheet(orderSheet({ task: orderTask({ due_soon: true }) }))
    expect(screen.getByText('Gấp')).toBeTruthy()
  })
})

describe('the claim of an order task', () => {
  it('asks for the category, with its points, and claims with it', async () => {
    runs.claim.mockResolvedValue('in_progress')
    const categories = [{ name: 'CAT-PHOTO', category_name: 'Ghép ảnh', points: 2, difficulty: null }]
    state.sheet = orderSheet({ task: orderTask({ status: 'todo', designer: null, category: null }), actions: actions(['claim'], REFUSED, NOT_NOW) })
    const move = vi.fn((_task: string, _to: unknown, run: () => Promise<unknown>) => run())
    const onDone = vi.fn()
    render(<DesignTaskSheet task="DT-0001" decide={false} reviewer={false} options={{ ...options(), order_categories: categories }} onClose={vi.fn()} onOpenTask={vi.fn()} onSearch={vi.fn()} onCreateFrom={vi.fn()} onDone={onDone} move={move as never} />)
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc' }))
    const take = screen.getAllByRole('button', { name: 'Nhận việc' }).at(-1) as HTMLButtonElement
    expect(take.disabled).toBe(true)
    await userEvent.click(screen.getByRole('combobox', { name: /Loại thiết kế/ }))
    await userEvent.click(await screen.findByRole('option', { name: /Ghép ảnh/ }))
    await userEvent.click(take)
    await waitFor(() => expect(runs.claim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo', category: 'CAT-PHOTO' }))
  })
})

describe('an order task while no order category exists', () => {
  it('is claimed and handed in without a category', async () => {
    runs.claim.mockResolvedValue('in_progress')
    runs.submit.mockResolvedValue({ status: 'done', state: 'taken_in' })
    const move = vi.fn((_task: string, _to: unknown, run: () => Promise<unknown>) => run())
    const sheetOf = (status: 'todo' | 'in_progress', actionsOf: DesignTaskAction[]) => orderSheet({ task: orderTask({ status, designer: status === 'todo' ? null : DESIGNER, category: null }), actions: actions(actionsOf, REFUSED, NOT_NOW) })
    const view = (data: SheetData) => {
      state.sheet = data
      return render(<DesignTaskSheet task="DT-0001" decide={false} reviewer={false} options={options()} onClose={vi.fn()} onOpenTask={vi.fn()} onSearch={vi.fn()} onCreateFrom={vi.fn()} onDone={vi.fn()} move={move as never} />)
    }
    const first = view(sheetOf('todo', ['claim']))
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc' }))
    await waitFor(() => expect(runs.claim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' }))
    first.unmount()
    view(sheetOf('in_progress', ['submit']))
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    expect(screen.queryByRole('combobox', { name: /Loại thiết kế/ })).toBeNull()
    await userEvent.upload(screen.getByLabelText('Print file: Chọn file'), new File(['x'], 'front.png', { type: 'image/png' }))
    await userEvent.click(screen.getByLabelText(MATCHED))
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    await waitFor(() => expect(runs.submit).toHaveBeenCalledWith(expect.objectContaining({ category: undefined })))
  })
})

describe('a round handed in as a path on the NAS', () => {
  it('shows a Windows path or an smb link as text to copy, never as a link', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const path = '\\\\nas\\prints\\front.png'
    renderSheet(orderSheet({ task: orderTask({ status: 'done' }), rounds: [round({ result_links: path })] }))
    expect(screen.getByText(path)).toBeTruthy()
    expect(screen.queryByRole('link', { name: path })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: `Chép đường dẫn ${path}` }))
    expect(writeText).toHaveBeenCalledWith(path)
  })
})
