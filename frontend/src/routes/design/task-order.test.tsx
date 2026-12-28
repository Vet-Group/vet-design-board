// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockViewport, query, allowForLoadedMachine } from '@vet/ui/test-support'
import { DESIGNER, NOT_NOW, actions, fields, options, round, sheet } from '../../test-support/design-board-fixtures'
import { ORDER_REFUSED } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignOrderSheet, DesignTaskAction, DesignTaskSheet as SheetData } from '../../types/design-board'
import { menuMoves, pressMove, renderTaskPage } from '../../test-support/task-page'

const runs = { submit: vi.fn(), cancelFix: vi.fn(), claim: vi.fn() }
const state: { sheet: SheetData | null; categories: NonNullable<DesignBoardOptions['order_categories']> } = { sheet: null, categories: [] }
const idle = (run: () => unknown = vi.fn()) => ({ run, busy: false })

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({ useDesignTaskChanged: () => undefined }))
vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  useDesignTask: () => query(state.sheet),
  uploadImages: async (files: readonly File[]) => JSON.stringify(files.map((file) => `FILE-${file.name}`)),
  useDesignBoardOptions: () => query(options({ order_categories: state.categories })),
  useCreateDesignTask: () => idle(),
  useDesignDuplicates: () => query([]),
  useClaimDesignTask: () => idle(runs.claim),
  useUnclaimDesignTask: () => idle(),
  useResumeDesignTask: () => idle(),
  useCancelDesignFix: () => idle(runs.cancelFix),
  useLockDesignPoints: () => idle(),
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
  picture: { url: 'https://pictures.example.test/tee.jpg', scope: 'variant' },
  order: 'SO-0042',
  order_open: true,
  print_specs: [{ offering: 'OFF-1', placement: 'front', min_width_px: 4500, min_height_px: 5400, dpi: 300, aspect_ratio: null, background: 'Trong suốt', formats: 'PNG' }],
  brief: [{ name: 'Tên', value: 'Zebulon' }],
}
const REFUSED = { approve: { allowed: false, reason: ORDER_REFUSED }, return: { allowed: false, reason: ORDER_REFUSED }, revise: { allowed: false, reason: ORDER_REFUSED }, void_sku: { allowed: false, reason: ORDER_REFUSED }, sibling: { allowed: false, reason: ORDER_REFUSED }, withdraw_approval: { allowed: false, reason: ORDER_REFUSED } }

const orderTask = (extra = {}) => fields({ work_type: 'order', sku: 'TEE-ABC61', sku_ref: null, placement: 'front', order_line: 'LINE-1', order_design: 'TEE-ABC61', designer: DESIGNER, first_designer: DESIGNER, ...extra })
const orderSheet = (extra: Partial<SheetData> = {}) => sheet({ task: orderTask(), order: ORDER, ...extra })

const ORDER_CATEGORIES = [{ name: 'CAT-WRAP', category_name: 'Đổi tên', points: 1, difficulty: null }]

const said = () => screen.getByRole('status', { name: 'Kết quả thao tác' }).querySelector('p')?.textContent ?? ''

function renderPage(data: SheetData, decide = false, reviewer = false) {
  state.sheet = data
  return renderTaskPage(data.task.name, { search: decide ? '?decide=1' : '', features: ['design.board.read', 'design.task.work', ...(reviewer ? ['design.task.decide'] : [])] })
}

const facts = () => screen.getByRole('region', { name: 'Khách ghi' })
const panel = () => screen.getByRole('region', { name: 'Gửi kết quả' })
const zone = (name = 'Print file') => within(screen.getByRole('region', { name: 'Thiết kế' })).getByLabelText(`Chọn ${name}`) as HTMLInputElement
const sendButton = () => within(screen.getByRole('region', { name: 'Thao tác với task' })).getByRole('button', { name: /^Gửi (vào đơn|link)/ }) as HTMLButtonElement
/** Presses the button and says yes to the question it asks. */
const send = async () => {
  await userEvent.click(sendButton())
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Gửi / }))
}
const png = () => new File(['x'], 'front.png', { type: 'image/png' })

const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent)

beforeEach(() => {
  mockViewport(1440)
  runs.submit.mockReset()
  runs.cancelFix.mockReset()
  state.categories = ORDER_CATEGORIES
})
afterEach(cleanup)

describe('the page of an order task', () => {
  it('shows the item, its placement and print size, and the brief the server sent', () => {
    renderPage(orderSheet({ actions: actions(['submit'], REFUSED, NOT_NOW) }))
    const block = screen.getByRole('region', { name: 'Thông tin để làm' })
    expect(within(block).getByText('TEE-ABC61')).toBeTruthy()
    expect(within(block).getByText('Classic Tee, Red, Medium')).toBeTruthy()
    expect(within(block).getByText('front')).toBeTruthy()
    expect(within(block).getByText(/^4\.500×5\.400 px/)).toBeTruthy()
    expect(within(facts()).getByText('Zebulon')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Thiết kế' })).getByRole('img', { name: 'Ảnh sản phẩm' })).toBeTruthy()
    expect(screen.getByText('Trả đơn')).toBeTruthy()
  })

  it('puts the picture of the listing beside the result, by its address', () => {
    renderPage(orderSheet({ rounds: [round({ result_files: '/private/files/result.png' })] }))
    const pictures = [...document.querySelectorAll('img')].map((img) => img.getAttribute('src') ?? '')
    expect(screen.getAllByText(/Mẫu đang bán/).length).toBeGreaterThan(0)
    expect(pictures.some((src) => src.includes('pictures.example.test/tee.jpg'))).toBe(true)
    expect(pictures.join()).not.toContain('[object')
  })

  it('links the order number back to the order page, and shows none without the order', () => {
    renderPage(orderSheet({ actions: actions(['submit'], REFUSED, NOT_NOW) }))
    const block = screen.getByRole('region', { name: 'Thông tin để làm' })
    expect(within(block).getByText('Đơn')).toBeTruthy()
    expect(within(block).getByRole('link', { name: 'SO-0042' }).getAttribute('href')).toBe('/fulfillment/orders/SO-0042')
    cleanup()
    renderPage(orderSheet({ order: { ...ORDER, order: 'SO 0043' } }))
    expect(screen.getByRole('link', { name: 'SO 0043' }).getAttribute('href')).toBe('/fulfillment/orders/SO%200043')
    cleanup()
    // A person without the Fulfillment feature reads the number, not a link to a page they cannot open.
    renderPage(orderSheet({ order: { ...ORDER, order_open: false } }))
    expect(within(screen.getByRole('region', { name: 'Thông tin để làm' })).getByText('SO-0042').closest('a')).toBeNull()
    cleanup()
    renderPage(orderSheet({ order: { ...ORDER, order: null } }))
    expect(screen.queryByText('Đơn')).toBeNull()
  })

  it('tells who may not read the line only how much the customer sent', () => {
    renderPage(orderSheet({ order: null, task: orderTask({ status: 'in_progress', brief_shape: { fields: 3, photos: 1, personalized: true } }), actions: actions([], REFUSED, NOT_NOW) }))
    expect(within(facts()).getByText('Có 3 thông tin của khách và 1 ảnh khách.')).toBeTruthy()
    expect(within(facts()).getByText('Bạn không xem được nội dung khách gửi.')).toBeTruthy()
    expect(screen.queryByText('Zebulon')).toBeNull()
  })

  it.each([
    ['file_waits', 'Đã gửi file, chờ Fulfillment duyệt, 2 điểm.'],
    ['file_taken_in', 'File đã vào đơn SO-0042, 2 điểm.'],
  ] as const)('says where the file of a finished task is: %s', (event, text) => {
    const events = [{ idx: 1, event, by_user: DESIGNER, at: '2026-12-02 09:00:00', note: null }]
    renderPage(orderSheet({ task: orderTask({ status: 'done', points: 2, rounds_count: 1 }), rounds: [round()], events, actions: actions([], REFUSED, NOT_NOW) }))
    expect(screen.getByText(text)).toBeTruthy()
  })

  it('has no decision of a seller: nothing to approve, return, revise or add a SKU to', () => {
    renderPage(orderSheet({ task: orderTask({ status: 'done', done_day: '2026-12-15', rounds_count: 1 }), rounds: [round()], actions: actions([], REFUSED, NOT_NOW) }))
    expect(buttons().filter((name) => /duyệt|sửa thêm|SKU/i.test(name ?? ''))).toEqual([])
    expect(screen.queryByText(ORDER_REFUSED)).toBeNull()
  })

  it('says "Cần sửa" for a done task with a fix asked of it, and "Xong" for a plain done one', () => {
    renderPage(orderSheet({ task: orderTask({ status: 'done', fix_requested: 1, rounds_count: 1 }), rounds: [round()], actions: actions(['submit'], REFUSED, NOT_NOW) }))
    expect(screen.getByText('Cần sửa')).toBeTruthy()
    expect(screen.queryByText('Xong')).toBeNull()
    cleanup()
    renderPage(orderSheet({ task: orderTask({ status: 'done', fix_requested: 0, rounds_count: 1 }), rounds: [round()], actions: actions([], REFUSED, NOT_NOW) }))
    expect(screen.getByText('Xong')).toBeTruthy()
    expect(screen.queryByText('Cần sửa')).toBeNull()
  })

  it('shows the fix Fulfillment asked for, and the designer hands in one file again', () => {
    renderPage(orderSheet({ task: orderTask({ status: 'done', fix_requested: 1, fix_note: 'Cạnh bị cắt', rounds_count: 1 }), rounds: [round()], actions: actions(['submit'], REFUSED, NOT_NOW) }))
    expect(within(screen.getByRole('region', { name: 'Fulfillment dặn sửa' })).getByRole('alert').textContent).toBe('Cạnh bị cắt')
    expect(sendButton().textContent).toBe('Gửi vào đơn SO-0042')
    expect(screen.queryByText(/điểm không đổi/)).toBeNull()
  })

  it('lets the Creative Lead give a pending fix to another designer, and shows no such control for a done task without a fix', async () => {
    const pending = orderTask({ status: 'done', fix_requested: 1, fix_note: 'Cạnh bị cắt', rounds_count: 1 })
    renderPage(orderSheet({ task: pending, rounds: [round()], actions: actions(['assign'], REFUSED, NOT_NOW) }))
    expect(screen.getByRole('button', { name: 'Đổi người làm' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Đổi người làm' }))
    expect(screen.getByRole('button', { name: 'Giao' })).toBeTruthy()
    cleanup()
    renderPage(orderSheet({ task: orderTask({ status: 'done', rounds_count: 1 }), rounds: [round()], actions: actions([], { ...REFUSED, assign: { allowed: false, reason: NOT_NOW } }, NOT_NOW) }))
    expect(buttons()).not.toContain('Đổi người làm')
  })

  it('lets Fulfillment take a fix back, which says so and leaves the task done', async () => {
    renderPage(orderSheet({ task: orderTask({ status: 'done', fix_requested: 1, fix_note: 'Cạnh bị cắt', rounds_count: 1 }), rounds: [round()], actions: actions(['cancel_fix', 'void'], REFUSED, NOT_NOW) }))
    runs.cancelFix.mockResolvedValue('done')
    await pressMove('Huỷ yêu cầu sửa')
    expect(runs.cancelFix).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'done' })
    await waitFor(() => expect(said()).toBe('Đã huỷ yêu cầu sửa file TEE-ABC61'))
  })

  it('offers no way to take a fix back when none is asked', async () => {
    renderPage(orderSheet({ task: orderTask({ status: 'done', rounds_count: 1 }), rounds: [round()], actions: actions(['void'], { ...REFUSED, cancel_fix: { allowed: false, reason: NOT_NOW } }, NOT_NOW) }))
    expect(await menuMoves()).not.toContain('Huỷ yêu cầu sửa')
  })

  it('sends one file, once the person said yes to the question, as a move to done', async () => {
    renderPage(orderSheet({ task: orderTask({ status: 'in_progress', category: 'CAT-WRAP' }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    runs.submit.mockResolvedValue({ status: 'done', state: 'taken_in' })
    expect([zone().multiple, zone().accept]).toEqual([false, 'image/png,image/jpeg,application/pdf'])
    await userEvent.upload(zone(), png())
    // The server does not check the file against the request: the person is asked to, beside what the customer wrote.
    await userEvent.click(sendButton())
    const question = await screen.findByRole('dialog', { name: 'Gửi vào đơn SO-0042?' })
    for (const text of ['File vào thẳng đơn và đi in, không ai duyệt lại.', 'Soát lại đúng từng chữ khách ghi.', 'Zebulon', 'Đổi tên', 'front.png']) expect(within(question).getByText(text)).toBeTruthy()
    expect(within(question).getByRole('img', { name: 'Print file sắp gửi' })).toBeTruthy()
    expect(within(question).queryByText(/có thể bị mờ/)).toBeNull()
    await userEvent.click(within(question).getByRole('button', { name: 'Xem lại' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(runs.submit).not.toHaveBeenCalled()
    await send()
    await waitFor(() => expect(runs.submit).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress', result_links: undefined, result_files: JSON.stringify(['FILE-front.png']), note: undefined, category: 'CAT-WRAP', fixed_pins: undefined }))
  })

  it('says before the hand-in that the file of a Customize item waits for Fulfillment', async () => {
    renderPage(orderSheet({ order: { ...ORDER, waits_for_approval: true }, task: orderTask({ status: 'in_progress', category: 'CAT-WRAP' }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    await userEvent.upload(zone(), png())
    expect(await screen.findByText(/Gửi xong file chờ Fulfillment duyệt\./)).toBeTruthy()
    await userEvent.click(sendButton())
    const question = await screen.findByRole('dialog', { name: 'Gửi vào đơn SO-0042?' })
    expect(within(question).getByText('File sẽ chờ Fulfillment so với chữ của khách rồi duyệt.')).toBeTruthy()
    expect(screen.queryByText(/không ai duyệt lại/)).toBeNull()
  })

  it('shows the mockup in the question, says where it goes, and sends it beside the Print file', async () => {
    renderPage(orderSheet({ task: orderTask({ status: 'in_progress', category: 'CAT-WRAP' }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    runs.submit.mockResolvedValue({ status: 'done', state: 'taken_in' })
    await userEvent.upload(zone(), png())
    await userEvent.upload(within(panel()).getByLabelText('Chọn mockup'), new File(['x'], 'ao.jpg', { type: 'image/jpeg' }))
    await userEvent.click(sendButton())
    const question = await screen.findByRole('dialog', { name: 'Gửi vào đơn SO-0042?' })
    expect(within(question).getByRole('img', { name: 'Mockup sắp gửi' })).toBeTruthy()
    expect(within(question).getByText('Fulfillment thấy mockup trên dòng đơn. Mockup không phải Print file.')).toBeTruthy()
    await userEvent.click(within(question).getByRole('button', { name: 'Gửi vào đơn SO-0042' }))
    await waitFor(() => expect(runs.submit).toHaveBeenCalledWith(expect.objectContaining({ result_files: JSON.stringify(['FILE-front.png']), mockups: JSON.stringify(['FILE-ao.jpg']) })))
  })

  it('sends no category with the hand-in when a lead set it after the claim', async () => {
    renderPage(orderSheet({ task: orderTask({ status: 'in_progress', category: 'CAT-WRAP', category_locked: true }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    runs.submit.mockResolvedValue({ status: 'done', state: 'taken_in' })
    await userEvent.upload(zone(), png())
    await send()
    await waitFor(() => expect(runs.submit).toHaveBeenCalledWith(expect.objectContaining({ category: undefined })))
  })
})

describe('the submit of an order task', () => {
  const submitWith = async (file: File, answer: unknown) => {
    renderPage(orderSheet({ task: orderTask({ status: 'in_progress', category: 'CAT-WRAP' }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    runs.submit.mockResolvedValue(answer)
    await userEvent.upload(zone(), file)
    await send()
  }

  it('takes a PDF and leaves out any other kind of file', async () => {
    renderPage(orderSheet({ task: orderTask({ status: 'in_progress', category: 'CAT-WRAP' }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    await userEvent.upload(zone(), new File(['x'], 'front.gif', { type: 'image/gif' }), { applyAccept: false })
    expect(await screen.findByText(/chỉ nhận PNG, JPG hoặc PDF/)).toBeTruthy()
    await userEvent.upload(zone(), new File(['x'], 'front.pdf', { type: 'application/pdf' }))
    await userEvent.click(sendButton())
    expect(within(await screen.findByRole('dialog')).getByText('front.pdf')).toBeTruthy()
  })

  it.each([
    ['taken_in', 'Đã gửi vào đơn SO-0042.'],
    ['waits', 'Đã gửi file, chờ Fulfillment duyệt'],
    ['duplicate', 'Đã gửi Print file TEE-ABC61: file này giống file đang dùng trong đơn, đơn không đổi'],
    ['kept_existing', 'Đã gửi Print file TEE-ABC61: đơn đang dùng một file khác nên file này chưa được thay vào'],
  ])('says what the order did with the file: %s', async (state, text) => {
    await submitWith(png(), { status: 'done', state })
    await waitFor(() => expect(said()).toBe(text))
  })
})

describe('the hand-in of an order task as a link on the NAS', () => {
  it('takes one preview image and one link, and says the link was sent', async () => {
    renderPage(orderSheet({ task: orderTask({ status: 'in_progress', category: 'CAT-WRAP' }), actions: actions(['submit'], REFUSED, NOT_NOW) }))
    runs.submit.mockResolvedValue({ status: 'done', state: 'link' })
    await userEvent.click(within(panel()).getByRole('button', { name: 'File quá lớn? Gửi ảnh xem trước và link NAS' }))
    expect(zone('ảnh xem trước').accept).toBe('image/png,image/jpeg,image/webp')
    await userEvent.upload(zone('ảnh xem trước'), new File(['x'], 'preview.webp', { type: 'image/webp' }))
    // Pressed too early it says what is missing, sends nothing and goes to the field.
    await userEvent.click(sendButton())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(within(panel()).getByText('Dán link NAS trước khi gửi.')).toBeTruthy()
    expect(document.activeElement).toBe(within(panel()).getByLabelText(/Link NAS Print file/))
    await userEvent.type(within(panel()).getByLabelText(/Link NAS Print file/), 'https://nas.example.test/front.png')
    expect(within(panel()).queryByText('Dán link NAS trước khi gửi.')).toBeNull()
    await send()
    await waitFor(() => expect(runs.submit).toHaveBeenCalledWith(expect.objectContaining({ seen_status: 'in_progress', result_links: 'https://nas.example.test/front.png', result_files: JSON.stringify(['FILE-preview.webp']) })))
    await waitFor(() => expect(said()).toBe('Đã gửi link Print file TEE-ABC61'))
  })
})

describe('the brief of an order task', () => {
  it('copies a value of the brief and shows the customer picture with a way to download it', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const photo = 'https://cdn.example.test/u/cat.JPG?v=2'
    renderPage(orderSheet({ order: { ...ORDER, brief: [{ name: 'Name', value: 'Anna', hidden: false }, { name: 'Photo', value: photo, hidden: false }, { name: 'Raw', value: 'https://cdn.example.test/a.heic', hidden: false }] }, actions: actions(['submit'], REFUSED, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Chép Name' }))
    expect(writeText).toHaveBeenCalledWith('Anna')
    expect(await screen.findByRole('button', { name: 'Chép Name' })).toHaveProperty('textContent', 'Đã chép')
    const img = screen.getByRole('img', { name: 'Ảnh khách: Photo' }) as HTMLImageElement
    expect([img.src, img.getAttribute('referrerpolicy')]).toEqual([photo, 'no-referrer'])
    // A HEIC picture is not shown by the browser: only its download.
    expect(screen.queryByRole('img', { name: 'Ảnh khách: Raw' })).toBeNull()
    expect(screen.getAllByRole('link', { name: 'Tải ảnh' }).map((link) => link.getAttribute('href'))).toEqual([photo, 'https://cdn.example.test/a.heic'])
  })

})

describe('the claim of an order task', () => {
  it('asks for the category, with its points, and claims with it', async () => {
    runs.claim.mockResolvedValue('in_progress')
    state.categories = [{ name: 'CAT-PHOTO', category_name: 'Ghép ảnh', points: 2, difficulty: null }]
    renderPage(orderSheet({ task: orderTask({ status: 'todo', designer: null, category: null }), actions: actions(['claim'], REFUSED, NOT_NOW) }))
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
    state.categories = []
    const taskIn = (status: 'todo' | 'in_progress', allowed: DesignTaskAction[]) => orderSheet({ task: orderTask({ status, designer: status === 'todo' ? null : DESIGNER, category: null }), actions: actions(allowed, REFUSED, NOT_NOW) })
    renderPage(taskIn('todo', ['claim']))
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc' }))
    await waitFor(() => expect(runs.claim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' }))
    cleanup()
    renderPage(taskIn('in_progress', ['submit']))
    expect(screen.queryByRole('combobox', { name: /Loại thiết kế/ })).toBeNull()
    await userEvent.upload(zone(), png())
    await send()
    await waitFor(() => expect(runs.submit).toHaveBeenCalledWith(expect.objectContaining({ category: undefined })))
  })
})

describe('a round handed in as a path on the NAS', () => {
  it('shows a Windows path or an smb link as text to copy, never as a link', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const path = '\\\\nas\\prints\\front.png'
    renderPage(orderSheet({ task: orderTask({ status: 'done' }), rounds: [round({ result_links: path })] }))
    expect(screen.getByText(path)).toBeTruthy()
    expect(screen.queryByRole('link', { name: path })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: `Chép đường dẫn ${path}` }))
    expect(writeText).toHaveBeenCalledWith(path)
  })
})
