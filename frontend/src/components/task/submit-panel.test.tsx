// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UiError } from '@vet/ui'
import { allowForLoadedMachine, mockViewport, query } from '@vet/ui/test-support'
import { MAX_MOCKUP_BYTES, MAX_UPLOAD_BYTES } from '../../lib/design-board-api'
import { actions, DESIGNER, fields, options, OTHER_DESIGNER, round, sheet } from '../../test-support/design-board-fixtures'
import { pngFile } from '../../test-support/image-files'
import { renderTaskPage } from '../../test-support/task-page'
import type { DesignOrderSheet, DesignTaskSheet } from '../../types/design-board'

const runs = { submit: vi.fn(), upload: vi.fn() }
const state: { sheet: DesignTaskSheet | null } = { sheet: null }
const live = { changed: null as (() => void) | null }

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({ useDesignTaskChanged: (reload: () => void) => void (live.changed = reload) }))
vi.mock('../../lib/design-queue-api', () => ({ useNextWork: () => () => Promise.resolve(null) }))
vi.mock('../../lib/design-board-api', async (original) => {
  const idle = () => ({ run: vi.fn(), busy: false })
  const api = await original<typeof import('../../lib/design-board-api')>()
  const moves = Object.keys(api).filter((name) => /^use(Create|Claim|Unclaim|Resume|CancelDesign|Lock|Approve|Return|Assign|SetDesign|Update|Edit|Recall|Pause|Void|Withdraw|Revise|Annotate|Change|AddDesign|RemoveDesign)/.test(name))
  return {
    ...api,
    ...Object.fromEntries(moves.map((name) => [name, idle])),
    useDesignTask: () => query(state.sheet),
    useDesignBoardOptions: () => query(options()),
    useDesignDuplicates: () => query([]),
    useSkuLookup: () => query(null),
    useSubmitDesignTask: () => ({ run: runs.submit, busy: false }),
    uploadImages: (files: File[], onProgress: (index: number, share: number) => void) => runs.upload(files, onProgress),
  }
})

allowForLoadedMachine()

const ORDER: DesignOrderSheet = {
  sku: 'TEE-1', variant: 'Áo thun', blank_variant: null, colour: null, size: null, store: 'ABC', picture: null, order: 'DEMO-1', order_open: true, brief: [],
  print_specs: [{ offering: 'OFF-1', placement: 'Front', min_width_px: 4500, min_height_px: 5400, dpi: 300, aspect_ratio: null, background: 'any', formats: 'png' }],
} as DesignOrderSheet
const working = (task: Partial<DesignTaskSheet['task']> = {}, more: Partial<DesignTaskSheet> = {}) => sheet({ task: fields({ status: 'in_progress', designer: DESIGNER, ...task }), actions: actions(['submit']), ...more })
const orderWork = (task: Partial<DesignTaskSheet['task']> = {}, more: Partial<DesignTaskSheet> = {}) => working({ work_type: 'order', ...task }, { order: ORDER, ...more })
const returned = (n: number) => round({ round_no: n, decision: 'returned', result_files: `/files/v${n}.png` })

const stage = () => within(screen.getByRole('region', { name: 'Thiết kế' }))
const panel = () => within(screen.getByRole('region', { name: 'Gửi kết quả' }))
const send = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Gửi duyệt V/ })
const said = () => screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent
const art = (name = 'art.png') => pngFile(3000, 3000, { name, perMetre: 11811 })
const pick = (file: File | File[], name = 'file thiết kế') => userEvent.upload(stage().getByLabelText(`Chọn ${name}`), file, { applyAccept: false })

function open(data: DesignTaskSheet) {
  state.sheet = data
  const view = renderTaskPage(data.task.name, { features: ['design.board.read', 'design.task.work'] })
  /** The page reads the task again and finds it so. */
  return (now: DesignTaskSheet) => {
    state.sheet = now
    view.again()
  }
}

/** An upload that ends when the test says so. */
function slowUpload() {
  let end: (names: string) => void = () => undefined
  runs.upload.mockReturnValue(new Promise<string>((resolve) => (end = resolve)))
  return (names = '["FILE-art.png"]') => act(async () => end(names))
}

beforeEach(() => {
  mockViewport(1440)
  runs.submit.mockReset().mockResolvedValue('submitted')
  runs.upload.mockReset().mockImplementation((files: File[]) => Promise.resolve(files.length ? JSON.stringify(files.map((file) => `FILE-${file.name}`)) : undefined))
  let made = 0
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => `blob:${++made}`), revokeObjectURL: vi.fn() }))
})
afterEach(cleanup)

describe('sending', () => {
  it('uploads nothing before the person sends', async () => {
    open(working())
    await pick(art())
    await panel().findByText('3.000×3.000 px')
    expect(runs.upload).not.toHaveBeenCalled()
    await userEvent.click(send())
    await waitFor(() => expect(runs.submit).toHaveBeenCalledTimes(1))
    expect(runs.upload).toHaveBeenCalledTimes(1)
  })

  it('sends the note trimmed, and none when only blanks were typed', async () => {
    for (const [typed, sent] of [['  Đã đổi màu  ', 'Đã đổi màu'], ['   ', undefined]] as const) {
      open(working())
      await pick(art())
      await userEvent.type(panel().getByRole('textbox', { name: /^Ghi chú cho/ }), typed)
      await userEvent.click(send())
      await waitFor(() => expect(runs.submit).toHaveBeenCalledTimes(1))
      expect(runs.submit.mock.calls[0]![0].note).toBe(sent)
      cleanup()
      runs.submit.mockClear()
    }
  })

  it('sends once for two presses in one turn, and shows how much is sent with nothing left to change', async () => {
    const end = slowUpload()
    open(working())
    await pick(art())
    const button = send()
    act(() => {
      button.click()
      button.click()
    })
    expect(runs.upload).toHaveBeenCalledTimes(1)
    act(() => (runs.upload.mock.calls[0]![1] as (index: number, share: number) => void)(0, 0.4))
    expect(panel().getByText('Đang gửi 40%')).toBeTruthy()
    expect(panel().getByRole<HTMLProgressElement>('progressbar', { name: 'Đang tải art.png' }).value).toBe(40)
    expect(panel().queryByRole('button', { name: 'Bỏ art.png' })).toBeNull()
    expect(panel().queryByLabelText('Đổi art.png')).toBeNull()
    await end()
    expect(runs.submit).toHaveBeenCalledTimes(1)
  })

  it('keeps the file when the connection breaks, and sends it all again when asked', async () => {
    runs.upload.mockRejectedValueOnce({ kind: 'network', status: 0, title: 'Không kết nối được máy chủ', detail: null } as unknown as UiError)
    open(working())
    await pick(art())
    await userEvent.click(send())
    const alert = await panel().findByRole('alert')
    expect(alert.textContent).toContain('Chưa gửi được. File vẫn giữ trên màn.')
    expect(alert.textContent).toContain('Không kết nối được máy chủ')
    expect(panel().getByText('art.png')).toBeTruthy()
    await userEvent.click(within(alert).getByRole('button', { name: 'Gửi lại' }))
    await waitFor(() => expect(runs.submit).toHaveBeenCalledTimes(1))
    expect(runs.upload).toHaveBeenCalledTimes(2)
  })

  it('says a refusal of the server word for word and keeps the file', async () => {
    runs.submit.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'File này đã có trong đơn DEMO-1.' } satisfies UiError)
    open(working())
    await pick(art())
    await userEvent.click(send())
    expect(await panel().findByText('File này đã có trong đơn DEMO-1.')).toBeTruthy()
    expect(panel().getByText('art.png')).toBeTruthy()
  })
})

describe('picking', () => {
  it('refuses a file of another kind and one too heavy as they are picked', async () => {
    open(orderWork())
    await pick(new File(['x'], 'clip.mp4', { type: 'video/mp4' }), 'Print file')
    expect(stage().getByText(/chỉ nhận PNG, JPG hoặc PDF/)).toBeTruthy()
    const heavy = art('nang.png')
    Object.defineProperty(heavy, 'size', { value: MAX_UPLOAD_BYTES + 1 })
    await pick(heavy, 'Print file')
    expect(stage().getByText(/^nang\.png nặng 50,0 MB\. Giảm dung lượng file xuống dưới 50 MB/)).toBeTruthy()
    expect(stage().getByLabelText('Chọn Print file')).toBeTruthy()
  })

  it('puts another file in the place of one, and takes one out', async () => {
    open(working())
    await pick([art('a.png'), art('b.png'), art('c.png')])
    const names = () => within(panel().getByRole('list', { name: 'file thiết kế đã chọn' })).getAllByText(/^\w\.png$/).map((name) => name.textContent)
    await userEvent.upload(panel().getByLabelText('Đổi b.png'), art('d.png'))
    expect(names()).toEqual(['a.png', 'd.png', 'c.png'])
    await userEvent.click(panel().getByRole('button', { name: 'Bỏ a.png' }))
    expect(names()).toEqual(['d.png', 'c.png'])
    await userEvent.upload(panel().getByLabelText('Thêm file thiết kế'), art('e.png'))
    expect(names()).toEqual(['d.png', 'c.png', 'e.png'])
  })

  it('leaves the focus on what stands there once a file is picked, and once it is taken out', async () => {
    open(working())
    await pick(art('mot.png'))
    await waitFor(() => expect(document.activeElement).toBe(panel().getByLabelText('Đổi mot.png')))
    await userEvent.click(panel().getByRole('button', { name: 'Bỏ mot.png' }))
    await waitFor(() => expect(document.activeElement).toBe(stage().getByLabelText('Chọn file thiết kế')))
  })

  it('takes one mockup of an order, puts another in its place, and measures nothing on it', async () => {
    open(orderWork())
    const field = () => panel().getByLabelText<HTMLInputElement>(/^(Chọn mockup|Đổi )/)
    expect(field().multiple).toBe(false)
    expect(panel().getByRole('heading', { name: 'Mockup không bắt buộc' })).toBeTruthy()
    await userEvent.upload(field(), new File(['x'], 'mockup.psd', { type: 'image/vnd.adobe.photoshop' }), { applyAccept: false })
    expect(panel().getByText(/chỉ nhận PNG, JPG hoặc WebP/)).toBeTruthy()
    const heavy = art('nang.png')
    Object.defineProperty(heavy, 'size', { value: MAX_MOCKUP_BYTES + 1 })
    await userEvent.upload(field(), heavy)
    expect(panel().getByText('nang.png nặng 40,0 MB. Giảm dung lượng file xuống dưới 40 MB.')).toBeTruthy()
    await userEvent.upload(field(), art('ao.png'))
    expect(panel().queryByRole('list', { name: 'Kiểm tra ao.png' })).toBeNull()
    expect(panel().queryByLabelText('Thêm mockup')).toBeNull()
    await userEvent.upload(panel().getByLabelText('Đổi ao.png'), art('coc.png'))
    expect(within(panel().getByRole('list', { name: 'mockup đã chọn' })).getAllByText(/\.png$/).map((name) => name.textContent)).toEqual(['coc.png'])
    // It is no Print file: that one is still missing.
    expect(stage().getByLabelText('Chọn Print file')).toBeTruthy()
  })

  it('takes nine mockups beside one file, and no more than ten files in all', async () => {
    open(working())
    await userEvent.upload(panel().getByLabelText('Chọn mockup'), Array.from({ length: 11 }, (_, index) => art(`m${index}.png`)))
    const mockups = () => within(panel().getByRole('list', { name: 'mockup đã chọn' })).getAllByText(/^m\d+\.png$/)
    expect(mockups()).toHaveLength(9)
    await pick([art('a.png'), art('b.png')])
    expect(within(panel().getByRole('list', { name: 'file thiết kế đã chọn' })).getAllByText(/^\w\.png$/)).toHaveLength(1)
    // With room for one more, that one is added; it does not take the place of what is there.
    await userEvent.click(panel().getByRole('button', { name: 'Bỏ m0.png' }))
    await userEvent.upload(panel().getByLabelText('Thêm file thiết kế'), art('c.png'))
    expect(within(panel().getByRole('list', { name: 'file thiết kế đã chọn' })).getAllByText(/^\w\.png$/).map((name) => name.textContent)).toEqual(['a.png', 'c.png'])
    expect(mockups()).toHaveLength(8)
  })

  it('sends the mockups beside the result, and never in the place of it', async () => {
    open(working())
    await userEvent.upload(panel().getByLabelText('Chọn mockup'), art('ao.png'))
    await userEvent.click(send())
    expect(stage().getByRole('alert').textContent).toContain('trước khi gửi')
    expect(runs.upload).not.toHaveBeenCalled()
    await pick(art())
    await userEvent.click(send())
    await waitFor(() => expect(runs.submit).toHaveBeenCalledWith(expect.objectContaining({ result_files: '["FILE-art.png"]', mockups: '["FILE-ao.png"]' })))
  })

  it('takes a video as a link, with its field open, and no MP4', async () => {
    open(working({ work_type: 'video' }))
    expect(stage().getByText('Video gửi bằng link kết quả. Ảnh xem trước thả vào đây.')).toBeTruthy()
    await pick(new File(['x'], 'clip.mp4', { type: 'video/mp4' }))
    expect(stage().getByText(/chỉ nhận ảnh/)).toBeTruthy()
    await userEvent.type(panel().getByLabelText('Link kết quả'), 'https://a.test/clip')
    await userEvent.click(send())
    await waitFor(() => expect(runs.submit).toHaveBeenCalledWith(expect.objectContaining({ result_links: 'https://a.test/clip', result_files: undefined })))
  })

  it('names the round it is for once one was sent back, and says no size where the Offerings differ', () => {
    open(working({ status: 'returned' }, { rounds: [returned(1), returned(2)] }))
    expect(stage().getByText('Thả bản sửa V3 vào đây')).toBeTruthy()
    expect(stage().getByText('Tối thiểu 2.000×2.000 px, 300 DPI')).toBeTruthy()
    cleanup()
    open(orderWork({}, { order: { ...ORDER, print_specs: [ORDER.print_specs[0]!, { ...ORDER.print_specs[0]!, offering: 'OFF-2', min_width_px: 3000 }] } }))
    expect(stage().queryByText(/Cỡ in/)).toBeNull()
  })
})

describe('the task changes under the files picked', () => {
  it('keeps them while the round, the person and the way stay the same', async () => {
    const read = open(working())
    await pick(art())
    act(() => live.changed?.())
    read(working({ priority: 2, comments_count: 3 } as never))
    expect(panel().getByText('art.png')).toBeTruthy()
  })

  it('drops them once the task went to another person, also when it comes back, and a late upload hands nothing in', async () => {
    const end = slowUpload()
    const read = open(working({ status: 'returned' }, { rounds: [returned(1)] }))
    await pick(art())
    await userEvent.click(send())
    read(working({ status: 'returned', designer: OTHER_DESIGNER }, { rounds: [returned(1)], actions: actions([]) }))
    expect(said()).toContain('Đã bỏ file vừa chọn vì task đã đổi người giữ.')
    read(working({ status: 'returned' }, { rounds: [returned(1), returned(2)] }))
    await end()
    expect(runs.submit).not.toHaveBeenCalled()
    expect(screen.queryByText('art.png')).toBeNull()
    expect(stage().getByText('Thả bản sửa V3 vào đây')).toBeTruthy()
  })

  it('closes the question of an order with the files it asked about', async () => {
    const read = open(orderWork({ category: 'CAT-NAME' }))
    await userEvent.upload(stage().getByLabelText('Chọn Print file'), art())
    await userEvent.click(screen.getByRole('button', { name: /^Gửi vào đơn/ }))
    expect(screen.getByRole('dialog', { name: /^Gửi vào đơn/ })).toBeTruthy()
    read(orderWork({ category: 'CAT-NAME', designer: OTHER_DESIGNER }, { actions: actions([]) }))
    expect(screen.queryByRole('dialog')).toBeNull()
    read(orderWork({ category: 'CAT-NAME' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(runs.upload).not.toHaveBeenCalled()
  })

  it('drops them for a new round, even with the same person', async () => {
    const read = open(working({ status: 'returned' }, { rounds: [returned(1)] }))
    await pick(art())
    read(working({ status: 'returned' }, { rounds: [returned(1), returned(2)] }))
    expect(said()).toContain('Đã bỏ file vừa chọn vì task đã có lần gửi mới.')
    expect(screen.queryByText('art.png')).toBeNull()
  })

  it('says nothing of the kind when the new round is the one just handed in', async () => {
    let answer: (status: string) => void = () => undefined
    runs.submit.mockReturnValue(new Promise<string>((resolve) => (answer = resolve)))
    const read = open(working())
    await pick(art())
    await userEvent.click(send())
    await waitFor(() => expect(runs.submit).toHaveBeenCalled())
    // The change of the task is told before the call that made it is answered.
    read(working({ status: 'submitted' }, { rounds: [round()], actions: actions([]) }))
    expect(said()).not.toContain('Đã bỏ file')
    await act(async () => answer('submitted'))
    expect(said()).toContain('Đã gửi V1 cho')
  })

  it('drops them with a change of the way they go', async () => {
    const read = open(orderWork())
    await pick(art(), 'Print file')
    await userEvent.click(panel().getByRole('button', { name: 'File quá lớn? Gửi ảnh xem trước và link NAS' }))
    expect(screen.queryByText('art.png')).toBeNull()
    expect(said()).toContain('Đã bỏ file vừa chọn vì đổi cách gửi.')
    await pick(art('xem.png'), 'ảnh xem trước')
    // A fix of a file the order holds takes no link.
    read(orderWork({ fix_requested: 1 }))
    expect(screen.queryByText('xem.png')).toBeNull()
    expect(stage().getByLabelText('Chọn Print file')).toBeTruthy()
  })
})
