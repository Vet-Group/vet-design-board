// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockViewport, query } from '@vet/ui/test-support'
import { choose, listed } from '../test-support/combobox'
import { DESIGNER, OTHER_DESIGNER, fields, options, round } from '../test-support/design-board-fixtures'
import type { DesignDuplicate, DesignSkuMatch } from '../types/design-board'
import { replacementOf } from './design-task-decide-dialogs'
import { addImages, AnnotateStep, AssignStep, CreateTaskDialog, EditBriefStep, SubmitStep, type TaskPrefill, resultTakes } from './design-task-dialogs'

const runs = { create: vi.fn(), update: vi.fn(), assign: vi.fn(), submit: vi.fn(), annotate: vi.fn(), edit: vi.fn(), upload: vi.fn() }
const lookup: { matches: DesignSkuMatch[] } = { matches: [] }
const duplicates = { found: [] as DesignDuplicate[], ask: vi.fn() }
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useCreateDesignTask: () => ({ run: runs.create, busy: false }),
  useUpdateDesignTask: () => ({ run: runs.update, busy: false }),
  useAssignDesignTask: () => ({ run: runs.assign, busy: false }),
  useSubmitDesignTask: () => ({ run: runs.submit, busy: false }),
  useEditSubmission: () => ({ run: runs.edit, busy: false }),
  uploadImages: (files: File[]) => runs.upload(files),
  useAnnotateDesignTask: () => ({ run: runs.annotate, busy: false }),
  useSkuLookup: (q: string) => query(q ? lookup.matches : null),
  useDesignDuplicates: (...asked: string[]) => {
    duplicates.ask(...asked)
    return query(duplicates.found)
  },
}))

const match = (extra: Partial<DesignSkuMatch> = {}): DesignSkuMatch => ({
  name: 'SKU-0001',
  sku: 'MUG-ABC61',
  origin: 'minted',
  design_store: 'E2EDS',
  seq: 61,
  design_code: 'ABC61',
  product: 'MUG',
  personalized: 0,
  work_type: 'design',
  ...extra,
})

const duplicate = (extra: Partial<DesignDuplicate> = {}): DesignDuplicate => ({
  name: 'DT-0007',
  sku: 'MUG-ABC55',
  theme: 'Cats and dogs',
  status: 'in_progress',
  designer_name: 'Lan Designer',
  creation: '2026-11-20 09:15:00.123456',
  ...extra,
})

function openCreate(prefill: TaskPrefill | null = null, given = options()) {
  const onCreated = vi.fn()
  const onOpenTask = vi.fn()
  render(
    <MemoryRouter>
      <CreateTaskDialog open options={given} prefill={prefill} onClose={vi.fn()} onCreated={onCreated} onOpenTask={onOpenTask} />
    </MemoryRouter>,
  )
  return { onCreated, onOpenTask, dialog: screen.getByRole('dialog', { name: 'Tạo task' }) }
}
const createButton = () => screen.getByRole('button', { name: 'Tạo task' }) as HTMLButtonElement

beforeEach(() => {
  mockViewport(1440)
  lookup.matches = []
  duplicates.found = []
  duplicates.ask.mockReset()
  for (const run of Object.values(runs)) run.mockReset()
  runs.create.mockResolvedValue({ task: 'DT-0009', sku: 'MUG-ABC70' })
})
afterEach(cleanup)

describe('CreateTaskDialog', () => {
  it('asks for a category before it creates a design task, and shows the product the category draws on', async () => {
    const { onCreated, dialog } = openCreate()
    expect(within(dialog).queryByText('SKU: cấp khi lưu')).toBeNull()
    // The only live store is chosen; the store of Lark history is never offered for a new task.
    expect(within(dialog).getByRole('combobox', { name: 'Store' }).textContent).toContain('Demo design store')
    expect(await listed(dialog, 'Store')).toEqual(['Demo design storeE2EDS'])
    expect(createButton().disabled).toBe(true)
    // The closed button says what it waits for.
    expect(within(dialog).getByText('Còn thiếu: Loại thiết kế')).toBeTruthy()
    // No product row until a design type names one.
    expect(within(dialog).queryByText('Sản phẩm')).toBeNull()
    // A design task takes only categories that name a product; each shows its product and points under its name.
    expect(await listed(dialog, 'Loại thiết kế')).toEqual(['Mug wrapMUG · 2 điểm', 'Mug full printMUG · 3,5 điểm', 'Tee frontTEE · 1 điểm'])
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    expect(within(dialog).getByRole('combobox', { name: 'Loại thiết kế' }).textContent).toContain('MUG · 2 điểm')
    expect(within(dialog).queryByRole('combobox', { name: 'Sản phẩm' })).toBeNull()
    expect(within(dialog).getByText('MUG')).toBeTruthy()
    expect(within(dialog).queryByText(/^Còn thiếu/)).toBeNull()
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Chủ đề' }), 'Cats')
    await userEvent.click(createButton())
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ task: 'DT-0009', sku: 'MUG-ABC70' }, null, expect.objectContaining({ design_store: 'E2EDS' })))
    expect(runs.create).toHaveBeenCalledWith(
      expect.objectContaining({ work_type: 'design', design_store: 'E2EDS', category: 'CAT-WRAP', personalized: 0, quantity: 1, theme: 'Cats', product: undefined }),
    )
  })

  it('blocks creating with an invalid time and Escape discards its partial prefix', async () => {
    const { dialog } = openCreate()
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    await userEvent.click(within(dialog).getByRole('button', { name: /^Hạn/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Ngày mai' }))
    const input = screen.getByLabelText('Giờ')
    await userEvent.clear(input)
    await userEvent.type(input, '12:60')
    expect(createButton().disabled).toBe(true)
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(runs.create).not.toHaveBeenCalled()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Chọn hạn' })).toBeNull()
    expect(createButton().disabled).toBe(false)
    await userEvent.click(createButton())
    await waitFor(() => expect(runs.create).toHaveBeenCalledTimes(1))
    expect(runs.create.mock.calls[0]?.[0].deadline).toMatch(/17:00:00$/)
  })

  it('marks the fields it waits for, keeps "Tạo task" grey until it can create, and creates with Ctrl+Enter', async () => {
    const { onCreated, dialog } = openCreate()
    // A red mark a screen reader skips: the field keeps its name and says it is required.
    for (const name of ['Store', 'Loại thiết kế']) expect(within(dialog).getByRole('combobox', { name }).getAttribute('aria-required')).toBe('true')
    expect(within(dialog).getAllByText('*')).toHaveLength(2)
    expect(createButton().className).not.toContain('bg-accent')
    const theme = within(dialog).getByRole('textbox', { name: 'Chủ đề' })
    await userEvent.type(theme, 'Cats{Control>}{Enter}{/Control}')
    // Not ready yet: the keys create nothing and take the person to the first field still missing.
    expect(runs.create).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(within(dialog).getByRole('combobox', { name: 'Loại thiết kế' }))
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    expect(createButton().className).toContain('bg-accent')
    await userEvent.type(theme, '{Control>}{Enter}{/Control}')
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
    expect(runs.create).toHaveBeenCalledWith(expect.objectContaining({ category: 'CAT-WRAP', theme: 'Cats' }))
  })

  it('takes Ctrl+Enter in an open list as picking there, never as creating with the value before it', async () => {
    const { dialog } = openCreate()
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Loại thiết kế' }))
    await screen.findByRole('listbox')
    await userEvent.keyboard('{ArrowDown}{Control>}{Enter}{/Control}')
    expect(runs.create).not.toHaveBeenCalled()
    // Nor from a button of the form.
    within(dialog).getByRole('button', { name: 'Huỷ' }).focus()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(runs.create).not.toHaveBeenCalled()
  })

  it('creates again with the same key after a lost answer, so the task and its SKU are made once', async () => {
    runs.create.mockRejectedValueOnce(new Error('network'))
    const { onCreated, dialog } = openCreate()
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    await userEvent.click(createButton())
    await waitFor(() => expect(runs.create).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(createButton().disabled).toBe(false))
    await userEvent.click(createButton())
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ task: 'DT-0009', sku: 'MUG-ABC70' }, null, expect.objectContaining({ design_store: 'E2EDS' })))
    const [first, second] = runs.create.mock.calls.map(([args]) => args.request_key)
    expect(first).toMatch(/^[A-Za-z0-9-]{16,64}$/)
    expect(second).toBe(first)
  })

  it('asks a video for its product', async () => {
    const { dialog } = openCreate()
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Video' }))
    await choose(dialog, 'Loại thiết kế', 'Short reel')
    expect(createButton().disabled).toBe(true)
    expect(within(dialog).getByText('Còn thiếu: Sản phẩm')).toBeTruthy()
    await choose(dialog, 'Sản phẩm', 'REEL-15')
    await userEvent.click(createButton())
    await waitFor(() => expect(runs.create).toHaveBeenCalledWith(expect.objectContaining({ work_type: 'video', category: 'CAT-REEL', product: 'REEL-15' })))
  })

  it('lists only the categories a video may take, and drops a design category when the work turns to video', async () => {
    const { dialog } = openCreate()
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Video' }))
    expect(within(dialog).getByRole('combobox', { name: 'Loại thiết kế' }).textContent).toBe('Chọn loại thiết kế')
    expect(await listed(dialog, 'Loại thiết kế')).toEqual(['Short reel4 điểm'])
  })

  it('reads the deadline as Vietnam time, whatever the clock of the browser', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // 10:00 in Vietnam: 09:30 the same day has passed there, though not yet in a browser set to UTC.
    vi.setSystemTime(new Date('2026-12-07T03:00:00Z'))
    try {
      const { dialog } = openCreate()
      await userEvent.click(within(dialog).getByRole('button', { name: /^Hạn/ }))
      await userEvent.click(screen.getByRole('button', { name: 'Ngày 7 tháng 12 năm 2026' }))
      fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '09:30' } })
      expect(within(dialog).getByText(/Hạn đã qua/)).toBeTruthy()
      fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '10:30' } })
      expect(within(dialog).queryByText(/Hạn đã qua/)).toBeNull()
      expect(within(dialog).getByRole('button', { name: /^Hạn/ }).textContent).toBe('T2 07/12/2026 · 10:30')
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses a deadline that has passed, and lets it be left blank', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T03:00:00Z'))
    try {
      const { dialog } = openCreate()
      await choose(dialog, 'Loại thiết kế', 'Mug wrap')
      const deadline = within(dialog).getByRole('button', { name: /^Hạn/ })
      await userEvent.click(deadline)
      // Today at 09:00 is behind the clock (10:00 in Vietnam): the time is the person's to choose, the rule is the same.
      fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '09:00' } })
      await userEvent.click(screen.getByRole('button', { name: 'Ngày 7 tháng 12 năm 2026' }))
      expect(within(dialog).getByText('Hạn đã qua. Chọn một thời điểm sau bây giờ, hoặc để trống.')).toBeTruthy()
      expect(deadline.getAttribute('aria-describedby')).toBeTruthy()
      expect(deadline.getAttribute('aria-invalid')).toBe('true')
      expect(createButton().disabled).toBe(true)
      await userEvent.click(screen.getByRole('button', { name: 'Xong' }))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Bỏ hạn' }))
      expect(within(dialog).queryByText(/Hạn đã qua/)).toBeNull()
      expect(within(dialog).getByRole('button', { name: /^Hạn/ }).textContent).toBe('Chọn hạn')
      expect(createButton().disabled).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('sets the deadline from a quick choice, in the Vietnam time format of the server', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Monday 14 December 2026, 10:00 in Vietnam.
    vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
    try {
      const { dialog } = openCreate()
      await choose(dialog, 'Loại thiết kế', 'Mug wrap')
      await userEvent.click(within(dialog).getByRole('button', { name: /^Hạn/ }))
      const quick = within(screen.getByRole('group', { name: 'Chọn nhanh' }))
      expect(quick.getAllByRole('button').map((chip) => chip.textContent)).toEqual(['Hôm nay 17:00', 'Ngày mai', '+3 ngày', 'Thứ Sáu tuần này'])
      await userEvent.click(quick.getByRole('button', { name: 'Thứ Sáu tuần này' }))
      expect(within(dialog).getByRole('button', { name: /^Hạn/ }).textContent).toBe('T6 18/12/2026 · 17:00')
      await userEvent.click(screen.getByRole('button', { name: 'Ngày 21 tháng 12 năm 2026' }))
      await userEvent.click(screen.getByRole('button', { name: 'Xong' }))
      await userEvent.click(createButton())
      await waitFor(() => expect(runs.create).toHaveBeenCalledWith(expect.objectContaining({ deadline: '2026-12-21 17:00:00' })))
    } finally {
      vi.useRealTimers()
    }
  })

  it('takes the priority from three segments, normal first, and sends it', async () => {
    const { dialog } = openCreate()
    const group = within(dialog).getByRole('radiogroup', { name: 'Mức ưu tiên' })
    expect(within(group).getAllByRole('radio').map((radio) => (radio as HTMLInputElement).labels?.[0]?.textContent)).toEqual(['Bình thường', 'Cao', 'Khẩn'])
    expect((within(group).getByRole('radio', { name: 'Bình thường' }) as HTMLInputElement).checked).toBe(true)
    // Cao and Khẩn take the tones of the priority chip of the cards.
    expect(within(group).getByRole('radio', { name: 'Khẩn' }).parentElement?.className).toContain('has-[:checked]:text-critical')
    expect(within(group).getByRole('radio', { name: 'Cao' }).parentElement?.className).toContain('has-[:checked]:text-attention')
    // The group is named by a line of text, which is not a label of one control; the sections are named by their headings once.
    expect(group.getAttribute('aria-labelledby')).toBeTruthy()
    expect(within(dialog).getAllByRole('group', { name: 'Ai làm, khi nào' })).toHaveLength(1)
    await userEvent.click(within(group).getByText('Khẩn'))
    expect((within(group).getByRole('radio', { name: 'Khẩn' }) as HTMLInputElement).checked).toBe(true)
    // The arrow keys move the choice, as in any radio group.
    await userEvent.keyboard('{ArrowLeft}')
    expect((within(group).getByRole('radio', { name: 'Cao' }) as HTMLInputElement).checked).toBe(true)
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    await userEvent.click(createButton())
    await waitFor(() => expect(runs.create).toHaveBeenCalledWith(expect.objectContaining({ priority: 1 })))
  })

  it('lists the designers by name only, never by account e-mail (the avatar letters come first)', async () => {
    const { dialog } = openCreate()
    expect(await listed(dialog, 'Designer')).toEqual(['Creative Lead giao việc', 'DODesigner One', 'DTDesigner Two'])
  })

  it('refuses a quantity outside 1 to 1000', async () => {
    const { dialog } = openCreate()
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    const quantity = within(dialog).getByRole('spinbutton', { name: 'Số lượng' })
    await userEvent.clear(quantity)
    await userEvent.type(quantity, '0')
    expect(within(dialog).getByText('Từ 1 đến 1000')).toBeTruthy()
    expect(createButton().disabled).toBe(true)
  })

  it('warns of likely duplicate briefs once a store and a category are chosen, and still lets the brief be created', async () => {
    duplicates.found = [duplicate(), duplicate({ name: 'DT-0008', sku: 'MUG-ABC56', theme: null, status: 'done', designer_name: null })]
    const { onOpenTask, dialog } = openCreate()
    // Nothing is asked until a category is chosen.
    expect(duplicates.ask).not.toHaveBeenCalled()
    expect(within(dialog).queryByText('Có thể đã có task này')).toBeNull()
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    expect(await within(dialog).findByText('Có thể đã có task này')).toBeTruthy()
    expect(duplicates.ask).toHaveBeenCalledWith('E2EDS', 'CAT-WRAP', '')
    // The list is announced politely and holds what a card shows.
    const region = within(dialog).getByRole('status')
    expect(region.getAttribute('aria-live')).toBe('polite')
    // It sits right under the theme it compares.
    expect(within(dialog).getByLabelText('Chủ đề').compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(region).getByText('Cats and dogs · Đang thiết kế · Lan Designer · 20/11/2026')).toBeTruthy()
    expect(within(region).getByText('Chưa có chủ đề · Xong · 20/11/2026')).toBeTruthy()
    // A link is reachable by keyboard and opens the sheet of the task instead of creating a second one.
    const link = within(region).getByRole('link', { name: 'MUG-ABC55' })
    expect(link.getAttribute('href')).toBe('/design/task/DT-0007')
    expect(createButton().disabled).toBe(false)
    await userEvent.click(link)
    expect(onOpenTask).toHaveBeenCalledWith('DT-0007')
  })

  it('shows no notice, and keeps its region, when nothing looks like a duplicate', async () => {
    const { dialog } = openCreate()
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    expect(within(dialog).getByRole('status').childElementCount).toBe(0)
    expect(within(dialog).queryByText('Có thể đã có task này')).toBeNull()
  })

  it('asks for the theme only once typing stops, and for the new category when it changes', async () => {
    const { dialog } = openCreate()
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Chủ đề' }), 'Cats')
    expect(duplicates.ask).not.toHaveBeenCalledWith('E2EDS', 'CAT-WRAP', 'Ca')
    await waitFor(() => expect(duplicates.ask).toHaveBeenLastCalledWith('E2EDS', 'CAT-WRAP', 'Cats'))
    await choose(dialog, 'Loại thiết kế', 'Tee front')
    expect(duplicates.ask).toHaveBeenLastCalledWith('E2EDS', 'CAT-TEE', 'Cats')
  })

  it('reuses the design code of a SKU of the same store and work type found by its start', async () => {
    lookup.matches = [match(), match({ name: 'SKU-0002', sku: 'MUG-ABC99', design_store: 'E2EOTHER' }), match({ name: 'SKU-0003', sku: 'MUG-ABC62', work_type: 'video' })]
    const { dialog } = openCreate()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dùng lại mã thiết kế' }))
    await userEvent.type(within(dialog).getByRole('textbox', { name: /^Dùng lại mã thiết kế/ }), 'MUG-ABC')
    const found = await within(dialog).findByRole('radiogroup', { name: 'SKU dùng lại mã thiết kế' })
    expect(within(found).getAllByRole('radio')).toHaveLength(1)
    await userEvent.click(within(found).getByRole('radio', { name: 'MUG-ABC61' }))
    await choose(dialog, 'Loại thiết kế', 'Tee front')
    await userEvent.click(createButton())
    await waitFor(() => expect(runs.create).toHaveBeenCalledWith(expect.objectContaining({ reuse_sku: 'SKU-0001', category: 'CAT-TEE' })))
  })

  it('waits for a design code typed to reuse to be picked from the list, so it never makes a new SKU instead', async () => {
    lookup.matches = [match()]
    const { dialog } = openCreate()
    await choose(dialog, 'Loại thiết kế', 'Tee front')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dùng lại mã thiết kế' }))
    const field = within(dialog).getByRole('textbox', { name: /^Dùng lại mã thiết kế/ })
    await userEvent.type(field, 'MUG-ABC')
    expect(createButton().disabled).toBe(true)
    expect(within(dialog).getByText('Còn thiếu: chọn SKU dùng lại')).toBeTruthy()
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Chủ đề' }), 'Cats{Control>}{Enter}{/Control}')
    expect(runs.create).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(field)
    // Cleared, the code is no longer asked for: the task makes its own SKU.
    await userEvent.clear(field)
    expect(createButton().disabled).toBe(false)
  })

  it('says that no store is open on ERP yet when every store still works on Lark', async () => {
    const legacy = { name: 'E2EOLD', label: 'E2EOLD', status: 'legacy' as const, default_designer: null, may_ask: true }
    const { dialog } = openCreate(null, options({ stores: [legacy] }))
    expect(within(dialog).getByText('Chưa có store nào mở trên ERP')).toBeTruthy()
    const store = within(dialog).getByRole('combobox', { name: 'Store' })
    expect(store.textContent).toBe('Chọn store')
    await userEvent.click(store)
    expect(screen.queryByRole('option')).toBeNull()
    expect(screen.getByText('Không có store khớp.')).toBeTruthy()
  })

  it('says nothing about stores when one is open on ERP, or when the person sees no store at all', () => {
    const { dialog } = openCreate()
    expect(within(dialog).queryByText('Chưa có store nào mở trên ERP')).toBeNull()
    cleanup()
    const none = openCreate(null, options({ stores: [] }))
    expect(within(none.dialog).queryByText('Chưa có store nào mở trên ERP')).toBeNull()
  })

  it('offers only the live stores where the person may ask, and keeps the Lark notice for a board with no live store', async () => {
    const store = (name: string, may_ask: boolean, status: 'live' | 'legacy' = 'live') => ({ name, label: name, status, default_designer: null, may_ask })
    const { dialog } = openCreate(null, options({ stores: [store('E2EDS', true), store('E2EREAD', false), store('E2EOLD', true, 'legacy')] }))
    // One store is left to ask in, so it is chosen already.
    expect(within(dialog).getByRole('combobox', { name: 'Store' }).textContent).toContain('E2EDS')
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Store' }))
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([expect.stringContaining('E2EDS')])
    cleanup()
    // Live stores the person only reads are not "no store open on ERP": the Lark notice stays for a board with none live.
    const reading = openCreate(null, options({ stores: [store('E2EREAD', false)] }))
    expect(within(reading.dialog).queryByText('Chưa có store nào mở trên ERP')).toBeNull()
    expect(within(reading.dialog).getByRole('combobox', { name: 'Store' }).textContent).toBe('Chọn store')
    cleanup()
    // A board filtered to a store the person only reads does not prefill it: the form waits for a store they may ask in.
    const filtered = openCreate({ work_type: 'design', design_store: 'E2EREAD', personalized: 0 }, options({ stores: [store('E2EDS', true), store('E2EOTHER', true), store('E2EREAD', false)] }))
    expect(within(filtered.dialog).getByText('Còn thiếu: Store, Loại thiết kế')).toBeTruthy()
  })

  it("leaves the designer empty whatever the store's own designer", async () => {
    // Owner decision 2026-12-16: empty is the default, so a design task waits for the Creative Lead to give it out.
    const live = (name: string, default_designer: string | null) => ({ name, label: name, status: 'live' as const, default_designer, may_ask: true })
    const { dialog } = openCreate(null, options({ stores: [live('E2EDS', DESIGNER), live('E2ESECOND', OTHER_DESIGNER)] }))
    const designer = within(dialog).getByRole('combobox', { name: 'Designer' })
    await choose(dialog, 'Store', /^E2EDS/)
    expect(designer.textContent).toBe('Creative Lead giao việc')
    // A designer the person picked stays when the store changes.
    await choose(dialog, 'Designer', /^Designer Two/)
    await choose(dialog, 'Store', /^E2ESECOND/)
    expect(designer.textContent).toContain('Designer Two')
  })

  it('says what an empty designer means: the Creative Lead gives out a design task, any designer takes a video', async () => {
    const { dialog } = openCreate(null)
    const designer = within(dialog).getByRole('combobox', { name: 'Designer' })
    expect(designer.textContent).toBe('Creative Lead giao việc')
    expect(within(dialog).getByText('Để trống thì task chờ Creative Lead giao.')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Video' }))
    expect(designer.textContent).toBe('Chưa giao')
    expect(within(dialog).getByText('Để trống: designer nào rảnh sẽ nhận.')).toBeTruthy()
    expect(within(dialog).queryByText('Để trống thì task chờ Creative Lead giao.')).toBeNull()
  })

  const twoStores = () => {
    const given = options()
    return options({ stores: [...given.stores.slice(0, 1), { name: 'E2EOTHER', label: 'Other design store', status: 'live', default_designer: null, may_ask: true }] })
  }

  it('folds the design code field until it is asked for, and focuses it once, as it opens', async () => {
    const { dialog } = openCreate()
    expect(within(dialog).queryByRole('textbox', { name: /^Dùng lại mã thiết kế/ })).toBeNull()
    const open = within(dialog).getByRole('button', { name: 'Dùng lại mã thiết kế' })
    expect(open.getAttribute('aria-expanded')).toBe('false')
    await userEvent.click(open)
    const field = within(dialog).getByRole('textbox', { name: /^Dùng lại mã thiết kế/ })
    expect(document.activeElement).toBe(field)
    expect(within(dialog).queryByRole('button', { name: 'Dùng lại mã thiết kế' })).toBeNull()
  })

  it('does not take the focus back when the store or the kind of work changes after it opened', async () => {
    const { dialog } = openCreate(null, twoStores())
    await choose(dialog, 'Store', /^Demo design store/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dùng lại mã thiết kế' }))
    lookup.matches = [match()]
    await userEvent.type(within(dialog).getByRole('textbox', { name: /^Dùng lại mã thiết kế/ }), 'MUG-ABC')
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'MUG-ABC61' }))
    // The chosen SKU is dropped with the store: the field comes back, but not with the focus.
    await choose(dialog, 'Store', /^Other design store/)
    expect(document.activeElement).not.toBe(within(dialog).getByRole('textbox', { name: /^Dùng lại mã thiết kế/ }))
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Video' }))
    expect(document.activeElement).not.toBe(within(dialog).getByRole('textbox', { name: /^Dùng lại mã thiết kế/ }))
  })

  it('keeps the toggle of the design code closed until a store is chosen', async () => {
    const { dialog } = openCreate(null, twoStores())
    const open = () => within(dialog).getByRole('button', { name: 'Dùng lại mã thiết kế' }) as HTMLButtonElement
    expect(open().disabled).toBe(true)
    // The reason stands beside the disabled button, not only in a tooltip.
    expect(within(dialog).getByText('Chọn store trước')).toBeTruthy()
    await choose(dialog, 'Store', /^Demo design store/)
    expect(open().disabled).toBe(false)
    expect(within(dialog).queryByText('Chọn store trước')).toBeNull()
  })

  it('shows the design code of a prefill without a button to open it', () => {
    const { dialog } = openCreate({ work_type: 'design', design_store: 'E2EDS', personalized: 0, reuse: { name: 'SKU-0001', sku: 'MUG-ABC61' } })
    expect(within(dialog).getByText('MUG-ABC61')).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Dùng lại mã thiết kế' })).toBeNull()
  })

  it('says when no SKU matches what was typed', async () => {
    const { dialog } = openCreate()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dùng lại mã thiết kế' }))
    await userEvent.type(within(dialog).getByRole('textbox', { name: /^Dùng lại mã thiết kế/ }), 'TEE-Z')
    expect(await within(dialog).findByText('Không có SKU khớp.')).toBeTruthy()
  })

  it('fills the brief of a voided task for the task that replaces it', async () => {
    const voided = fields({ status: 'void', designer: DESIGNER, quantity: 3, deadline: '2999-12-10 17:00:00' })
    const prefill = replacementOf(voided)
    const { onCreated, dialog } = openCreate(prefill)
    expect(within(dialog).getByRole('combobox', { name: 'Loại thiết kế' }).textContent).toContain('Mug wrap')
    expect((within(dialog).getByRole('textbox', { name: 'Chủ đề' }) as HTMLInputElement).value).toBe('Cats')
    expect((within(dialog).getByRole('textbox', { name: 'Yêu cầu thiết kế' }) as HTMLTextAreaElement).value).toBe('Cat on a mug')
    expect(within(dialog).getByRole('combobox', { name: 'Designer' }).textContent).toContain('Designer One')
    await userEvent.click(createButton())
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ task: 'DT-0009', sku: 'MUG-ABC70' }, prefill, expect.objectContaining({ design_store: 'E2EDS' })))
    expect(runs.create).toHaveBeenCalledWith(expect.objectContaining({ replaces: 'DT-0001', quantity: 3, designer: DESIGNER, deadline: '2999-12-10 17:00:00' }))
  })

  it('leaves out the deadline of a voided task once it has passed', () => {
    expect(replacementOf(fields({ status: 'void', deadline: '2020-01-01 09:00:00' })).deadline).toBeNull()
  })

  it('keeps the store and work type of the SKU whose code another product takes', async () => {
    const { dialog } = openCreate({ work_type: 'design', design_store: 'E2EDS', personalized: 0, reuse: { name: 'SKU-0001', sku: 'MUG-ABC61' } })
    expect((within(dialog).getByRole('combobox', { name: 'Store' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(dialog).getByRole('radio', { name: 'Video' }).matches(':disabled')).toBe(true)
    expect(within(dialog).getByText('MUG-ABC61')).toBeTruthy()
    await choose(dialog, 'Loại thiết kế', 'Tee front')
    await userEvent.click(createButton())
    await waitFor(() => expect(runs.create).toHaveBeenCalledWith(expect.objectContaining({ reuse_sku: 'SKU-0001' })))
  })

  it('shows a refusal of the server in its words and creates nothing', async () => {
    runs.create.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Store này chưa có mã.' })
    const { onCreated, dialog } = openCreate()
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    await userEvent.click(createButton())
    expect(await within(dialog).findByText('Store này chưa có mã.')).toBeTruthy()
    expect(onCreated).not.toHaveBeenCalled()
  })
})

describe('steps of the sheet', () => {
  const move = vi.fn((_task: string, _to: unknown, run: () => Promise<unknown>) => run())

  it('hands in a round only with a link or an image', async () => {
    runs.submit.mockResolvedValue('submitted')
    const onDone = vi.fn()
    render(<SubmitStep task={fields({ status: 'in_progress', designer: DESIGNER })} move={move as never} onBack={vi.fn()} onDone={onDone} />)
    const send = screen.getByRole('button', { name: 'Gửi kết quả' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    expect(screen.getByText('Cần link hoặc ảnh.')).toBeTruthy()
    await userEvent.type(screen.getByRole('textbox', { name: /^Link kết quả/ }), 'https://example.test/done-1')
    await userEvent.click(send)
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã gửi kết quả MUG-ABC61'))
    expect(move.mock.calls.at(-1)?.slice(0, 2)).toEqual(['DT-0001', 'submitted'])
    expect(runs.submit).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress', result_links: 'https://example.test/done-1', result_files: undefined })
  })

  it('hands in the pins of the earlier round the designer ticked as fixed', async () => {
    runs.submit.mockResolvedValue('submitted')
    const note = (name: string, text: string, resolved_at: string | null = null) => ({ name, file_url: '/private/files/a.png', x: 0.5, y: 0.5, note: text, author: 'seller@example.test', creation: '2026-12-02 10:00:00', mine: 0 as const, resolved_at })
    const pinned = round({
      round_no: 1,
      decision: 'returned',
      result_files: '/private/files/a.png\n/private/files/b.png',
      pins: [note('p1', 'Chữ lệch'), { ...note('p2', 'Màu nhạt', '2026-12-02 11:00:00'), file_url: '/private/files/b.png' }],
    })
    render(<SubmitStep task={fields({ status: 'returned', designer: DESIGNER })} pinned={pinned} move={move as never} onBack={vi.fn()} onDone={vi.fn()} />)
    const group = screen.getByRole('group', { name: 'Ý góp ý lần 1 đã sửa' })
    const [first, second] = within(group).getAllByRole('checkbox') as HTMLInputElement[]
    expect([first!.checked, second!.checked]).toEqual([false, true])
    await userEvent.click(within(group).getByRole('checkbox', { name: '1. ảnh 1 · Chữ lệch' }))
    await userEvent.click(within(group).getByRole('checkbox', { name: '2. ảnh 2 · Màu nhạt' }))
    await userEvent.type(screen.getByRole('textbox', { name: /^Link kết quả/ }), 'https://example.test/done-2')
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    await waitFor(() => expect(runs.submit).toHaveBeenCalled())
    expect(runs.submit.mock.calls.at(-1)?.[0].fixed_pins).toBe('["p1"]')
  })

  it('hands in the optional note with the round, trimmed, and none when it is left empty', async () => {
    runs.submit.mockResolvedValue('submitted')
    render(<SubmitStep task={fields({ status: 'in_progress', designer: DESIGNER })} move={move as never} onBack={vi.fn()} onDone={vi.fn()} />)
    const note = screen.getByRole('textbox', { name: /^Ghi chú/ })
    expect(screen.getByRole('textbox', { name: 'Ghi chú (không bắt buộc)' })).toBeTruthy()
    await userEvent.type(screen.getByRole('textbox', { name: /^Link kết quả/ }), 'https://example.test/done-2')
    await userEvent.type(note, '  Đã đổi màu theo ý chị  ')
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    await waitFor(() => expect(runs.submit).toHaveBeenCalled())
    expect(runs.submit.mock.calls.at(-1)?.[0]).toMatchObject({ result_links: 'https://example.test/done-2', note: 'Đã đổi màu theo ý chị' })
    cleanup()
    runs.submit.mockClear()
    render(<SubmitStep task={fields({ status: 'in_progress', designer: DESIGNER })} move={move as never} onBack={vi.fn()} onDone={vi.fn()} />)
    await userEvent.type(screen.getByRole('textbox', { name: /^Link kết quả/ }), 'https://example.test/done-3')
    await userEvent.type(screen.getByRole('textbox', { name: /^Ghi chú/ }), '   ')
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    await waitFor(() => expect(runs.submit).toHaveBeenCalled())
    expect(runs.submit.mock.calls.at(-1)?.[0].note).toBeUndefined()
  })

  it('takes images dropped or pasted on the round, checked as the picker checks them', async () => {
    render(<SubmitStep task={fields({ status: 'in_progress', designer: DESIGNER })} move={vi.fn() as never} onBack={vi.fn()} onDone={vi.fn()} />)
    const send = screen.getByRole('button', { name: 'Gửi kết quả' }) as HTMLButtonElement
    expect(screen.getByText('Kéo thả, chọn hoặc dán ảnh (Ctrl+V), tối đa 10.')).toBeTruthy()
    const zone = document.querySelector('[data-dropzone]')!
    const art = new File(['a'], 'art.png', { type: 'image/png' })
    const brief = new File(['b'], 'brief.pdf', { type: 'application/pdf' })
    fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [art, brief] } })
    expect(screen.getByText('Đã bỏ qua 1 tệp: chỉ nhận ảnh, tối đa 10 ảnh.')).toBeTruthy()
    expect(send.disabled).toBe(false)
    // Pasted anywhere while the step is open, the image joins the dropped one.
    const shot = new File(['c'], 'shot.jpg', { type: 'image/jpeg' })
    fireEvent.paste(document.body, { clipboardData: { files: [shot] } })
    expect(within(screen.getByRole('list', { name: 'Ảnh kết quả đã chọn' })).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['art.pngBỏ', 'shot.jpgBỏ'])
  })

  it('leaves text pasted into a field as text, even when the copy also carries a picture of it', () => {
    render(<SubmitStep task={fields({ status: 'in_progress', designer: DESIGNER })} move={vi.fn() as never} onBack={vi.fn()} onDone={vi.fn()} />)
    const field = screen.getByRole('textbox', { name: /^Link kết quả/ })
    const cells = new File(['x'], 'cells.png', { type: 'image/png' })
    // Excel and Word put the text and a bitmap of it on the clipboard together.
    const kept = fireEvent.paste(field, { clipboardData: { types: ['text/plain', 'Files'], files: [cells], getData: () => 'https://example.test/sheet' } })
    expect(kept).toBe(true)
    expect(screen.queryByText('cells.png')).toBeNull()
    // A paste another handler already took is left alone too.
    const taken = new Event('paste', { bubbles: true, cancelable: true })
    Object.assign(taken, { clipboardData: { types: ['Files'], files: [cells] } })
    taken.preventDefault()
    document.body.dispatchEvent(taken)
    expect(screen.queryByText('cells.png')).toBeNull()
  })

  it('adds dropped images up to the most the server takes, and only images', () => {
    const image = (name: string) => new File(['x'], name, { type: 'image/png' })
    const nine = Array.from({ length: 9 }, (_, index) => image(`${index}.png`))
    const added = addImages(nine, [image('a.png'), image('b.png'), new File(['x'], 'c.txt', { type: 'text/plain' })])
    expect(added.files.map((file) => file.name)).toEqual([...nine.map((file) => file.name), 'a.png'])
    expect(added.skipped).toBe(2)
    expect(addImages([], [image('a.png')])).toEqual({ files: [expect.objectContaining({ name: 'a.png' })], skipped: 0 })
  })

  it('shows each picked image with its preview, and drops one with "Bỏ" before it is sent', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() }))
    render(<SubmitStep task={fields({ status: 'in_progress', designer: DESIGNER })} move={move as never} onBack={vi.fn()} onDone={vi.fn()} />)
    const picker = screen.getByLabelText('Ảnh kết quả: Chọn ảnh')
    await userEvent.upload(picker, [new File(['a'], 'front.png', { type: 'image/png' }), new File(['b'], 'back.png', { type: 'image/png' })])
    const picked = screen.getByRole('list', { name: 'Ảnh kết quả đã chọn' })
    expect(within(picked).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['front.pngBỏ', 'back.pngBỏ'])
    expect(picked.querySelector('img')?.getAttribute('src')).toBe('blob:preview')
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ front.png' }))
    expect(within(picked).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['back.pngBỏ'])
    vi.unstubAllGlobals()
  })

  it('counts the picked images beside its own picker button, which the browser would show as "no file chosen"', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() }))
    render(<SubmitStep task={fields({ status: 'in_progress', designer: DESIGNER })} move={move as never} onBack={vi.fn()} onDone={vi.fn()} />)
    expect(screen.queryByText(/Đã chọn/)).toBeNull()
    await userEvent.upload(screen.getByLabelText('Ảnh kết quả: Chọn ảnh'), [new File(['a'], 'front.png', { type: 'image/png' }), new File(['b'], 'back.png', { type: 'image/png' })])
    expect(screen.getByText('Đã chọn 2/10 ảnh')).toBeTruthy()
    expect(screen.getByText('Chọn ảnh').tagName).toBe('LABEL')
    vi.unstubAllGlobals()
  })

  describe('"Gửi file khác thay" of the round waiting for a decision', () => {
    const waiting = round({ round_no: 2, edits: 1, result_links: 'https://example.test/r2', result_files: '/private/files/front.png\n/private/files/back.png' })
    const task = fields({ status: 'submitted', designer: DESIGNER })
    const image = (name: string) => new File([name], name, { type: 'image/png' })
    const open = (onDone = vi.fn()) => {
      render(<SubmitStep task={task} round={waiting} move={move as never} onBack={vi.fn()} onDone={onDone} />)
      return onDone
    }
    beforeEach(() => {
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() }))
      vi.stubGlobal('matchMedia', () => ({ matches: true }))
      // The fresh uploads come back as File names, in the order they were given.
      runs.upload.mockImplementation(async (files: File[]) => (files.length ? JSON.stringify(files.map((file) => `F-${file.name}`)) : undefined))
      runs.edit.mockImplementation(async (args: { seen_edits: number }) => ({ status: 'submitted', edits: args.seen_edits + 1 }))
    })
    afterEach(() => vi.unstubAllGlobals())

    it('opens with the round as it is and saves nothing until something changed', () => {
      open()
      expect(screen.getByRole('heading', { name: 'Gửi file khác thay' })).toBeTruthy()
      expect((screen.getByRole('textbox', { name: /^Link kết quả/ }) as HTMLTextAreaElement).value).toBe('https://example.test/r2')
      const images = screen.getByRole('list', { name: 'Ảnh kết quả lần 2' })
      expect(within(images).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['front.pngThay', 'back.pngThay'])
      expect((screen.getByRole('button', { name: 'Lưu' }) as HTMLButtonElement).disabled).toBe(true)
    })

    it('leaves the mockups of the round alone, and says how many files fit beside them', async () => {
      render(<SubmitStep task={task} round={{ ...waiting, mockups: Array.from({ length: 8 }, (_, at) => `/private/files/m${at}.png`) }} move={move as never} onBack={vi.fn()} onDone={vi.fn()} />)
      expect(screen.getByText('Lần gửi này có 8 mockup, giữ nguyên, nên nhận tối đa 2 file.')).toBeTruthy()
      expect(resultTakes(task, { ...waiting, mockups: ['/private/files/m.png'] }).max).toBe(7)
    })

    it('removes one image, puts a picked file in the place of another and adds one, against the edit the designer saw', async () => {
      const onDone = open()
      await userEvent.click(screen.getByRole('button', { name: 'Gỡ ảnh front.png' }))
      await userEvent.upload(screen.getByLabelText('Thay ảnh back.png'), image('back-v2.png'))
      expect(screen.getByText('Thay cho back.png')).toBeTruthy()
      await userEvent.upload(screen.getByLabelText('Thêm ảnh: Chọn ảnh'), image('extra.png'))
      await userEvent.type(screen.getByRole('textbox', { name: /^Ghi chú/ }), ' Đổi màu nền ')
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã sửa kết quả MUG-ABC61', expect.any(Function)))
      expect(runs.upload).toHaveBeenCalledWith([expect.objectContaining({ name: 'back-v2.png' }), expect.objectContaining({ name: 'extra.png' })])
      expect(runs.edit).toHaveBeenCalledWith({
        task: 'DT-0001',
        seen_round: 2,
        seen_edits: 1,
        result_links: 'https://example.test/r2',
        result_files: JSON.stringify(['F-back-v2.png', 'F-extra.png']),
        note: 'Đổi màu nền',
      })
    })

    it('takes the edit back with the round as it was, against the edit it made', async () => {
      const onDone = open()
      await userEvent.click(screen.getByRole('button', { name: 'Gỡ ảnh back.png' }))
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(onDone).toHaveBeenCalled())
      expect(runs.edit.mock.calls[0]?.[0]).toMatchObject({ result_files: JSON.stringify(['/private/files/front.png']), seen_edits: 1 })
      const undo = onDone.mock.calls[0]?.[1] as (again: typeof move) => Promise<unknown>
      move.mockClear()
      await undo(move)
      expect(move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', null])
      expect(runs.edit.mock.calls[1]?.[0]).toEqual({
        task: 'DT-0001',
        seen_round: 2,
        seen_edits: 2,
        result_links: 'https://example.test/r2',
        result_files: JSON.stringify(['/private/files/front.png', '/private/files/back.png']),
      })
    })

    it('moves the focus to the next image to remove, then the previous one, then to adding images', async () => {
      open()
      await userEvent.click(screen.getByRole('button', { name: 'Gỡ ảnh front.png' }))
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Gỡ ảnh back.png' }))
      await userEvent.click(screen.getByRole('button', { name: 'Gỡ ảnh back.png' }))
      expect(document.activeElement).toBe(screen.getByLabelText('Thêm ảnh: Chọn ảnh'))
    })

    it('says so and offers no way back when the server found nothing changed', async () => {
      runs.edit.mockResolvedValue({ status: 'submitted', edits: 1 })
      const onDone = open()
      await userEvent.click(screen.getByRole('button', { name: 'Gỡ ảnh back.png' }))
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(onDone).toHaveBeenCalledWith('Kết quả MUG-ABC61 không đổi'))
    })

    it('keeps the round it opened on when the sheet reads a newer edit meanwhile', async () => {
      const onDone = vi.fn()
      const view = render(<SubmitStep task={task} round={waiting} move={move as never} onBack={vi.fn()} onDone={onDone} />)
      // Another tab edited the round: the sheet behind the step reads it again.
      view.rerender(<SubmitStep task={task} round={{ ...waiting, edits: 2, result_files: '/private/files/other.png' }} move={move as never} onBack={vi.fn()} onDone={onDone} />)
      expect(screen.getByRole('button', { name: 'Gỡ ảnh front.png' })).toBeTruthy()
      await userEvent.click(screen.getByRole('button', { name: 'Gỡ ảnh back.png' }))
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(onDone).toHaveBeenCalled())
      // The edit names the round as shown, so the server refuses it rather than pairing a new count with old images.
      expect(runs.edit.mock.calls[0]?.[0]).toMatchObject({ seen_edits: 1, result_files: JSON.stringify(['/private/files/front.png']) })
    })

    it("shows the server's refusal when the round changed meanwhile, word for word", async () => {
      runs.edit.mockRejectedValue({ kind: 'server', status: 417, title: 'Không lưu được', detail: 'Designer vừa sửa kết quả. Xem lại rồi duyệt.' })
      const onDone = open()
      await userEvent.click(screen.getByRole('button', { name: 'Gỡ ảnh back.png' }))
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      expect(await screen.findByText('Designer vừa sửa kết quả. Xem lại rồi duyệt.')).toBeTruthy()
      expect(onDone).not.toHaveBeenCalled()
    })
  })

  it('sends only the changed fields of the brief, then the new designer', async () => {
    runs.update.mockResolvedValue('todo')
    runs.assign.mockResolvedValue('todo')
    const onDone = vi.fn()
    render(<EditBriefStep task={fields({ designer: DESIGNER })} options={options()} onBack={vi.fn()} onDone={onDone} />)
    const theme = screen.getByRole('textbox', { name: 'Chủ đề' })
    await userEvent.clear(theme)
    await userEvent.type(theme, 'Dogs')
    await choose(null, 'Designer', /^Designer Two/)
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã lưu yêu cầu'))
    expect(runs.update).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo', changes: JSON.stringify({ theme: 'Dogs' }) })
    expect(runs.assign).toHaveBeenCalledWith({ task: 'DT-0001', designer: OTHER_DESIGNER, seen_status: 'todo' })
  })

  it('offers no empty designer for a task already given out, and says what empty means for one that is not', async () => {
    const { unmount } = render(<EditBriefStep task={fields({ designer: DESIGNER })} options={options()} onBack={vi.fn()} onDone={vi.fn()} />)
    await userEvent.click(screen.getByRole('combobox', { name: 'Designer' }))
    expect(screen.queryByRole('option', { name: /Creative Lead giao việc/ })).toBeNull()
    unmount()
    render(<EditBriefStep task={fields({ designer: null })} options={options()} onBack={vi.fn()} onDone={vi.fn()} />)
    expect(screen.getByRole('combobox', { name: 'Designer' }).textContent).toBe('Creative Lead giao việc')
  })

  it('saves the brief with Ctrl+Enter from a field', async () => {
    runs.update.mockResolvedValue('todo')
    const onDone = vi.fn()
    render(<EditBriefStep task={fields()} options={options()} onBack={vi.fn()} onDone={onDone} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Chủ đề' }), ' too{Control>}{Enter}{/Control}')
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã lưu yêu cầu'))
    expect(runs.update).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo', changes: JSON.stringify({ theme: 'Cats too' }) })
  })

  it('hands a task to another designer', async () => {
    runs.assign.mockResolvedValue('todo')
    const onDone = vi.fn()
    render(<AssignStep task={fields({ designer: DESIGNER })} options={options()} onBack={vi.fn()} onDone={onDone} />)
    const give = screen.getByRole('button', { name: 'Giao' }) as HTMLButtonElement
    expect(give.disabled).toBe(true)
    expect(screen.queryByText('Chưa có designer nào khác để giao task này.')).toBeNull()
    await choose(null, 'Designer', /^Designer Two/)
    await userEvent.click(give)
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã giao MUG-ABC61 cho Designer Two'))
  })

  it('hands a pending fix of an order task to another designer and says the points stay', async () => {
    runs.assign.mockResolvedValue('done')
    const onDone = vi.fn()
    render(<AssignStep task={fields({ status: 'done', fix_requested: 1, designer: DESIGNER })} options={options()} onBack={vi.fn()} onDone={onDone} />)
    expect(screen.getByText(/Điểm và hạn sửa giữ nguyên/)).toBeTruthy()
    await choose(null, 'Designer', /^Designer Two/)
    await userEvent.click(screen.getByRole('button', { name: 'Giao' }))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã giao MUG-ABC61 cho Designer Two'))
    expect(runs.assign).toHaveBeenCalledWith({ task: 'DT-0001', designer: expect.any(String), seen_status: 'done' })
  })

  it('says nothing about points when a task is given before it is done', () => {
    render(<AssignStep task={fields({ designer: DESIGNER })} options={options()} onBack={vi.fn()} onDone={vi.fn()} />)
    expect(screen.queryByText(/Điểm và hạn sửa giữ nguyên/)).toBeNull()
  })

  it('says so, and gives nothing to send, when no other designer can take the task', async () => {
    const onDone = vi.fn()
    const given = options()
    given.designers = given.designers.filter((entry) => entry.name === DESIGNER)
    render(<AssignStep task={fields({ designer: DESIGNER })} options={given} onBack={vi.fn()} onDone={onDone} />)
    expect(screen.getByText('Chưa có designer nào khác để giao task này.')).toBeTruthy()
    const give = screen.getByRole('button', { name: 'Giao' }) as HTMLButtonElement
    expect(give.disabled).toBe(true)
    // The notice is the button's description, and no alert: nothing went wrong.
    const notice = screen.getByText('Chưa có designer nào khác để giao task này.').closest('[id]') as HTMLElement
    expect(give.getAttribute('aria-describedby')).toBe(notice.id)
    expect(screen.queryByRole('alert')).toBeNull()
    cleanup()
    given.designers = []
    render(<AssignStep task={fields({ designer: null })} options={given} onBack={vi.fn()} onDone={onDone} />)
    expect(screen.getByText('Chưa có designer nào khác để giao task này.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Giao' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('records each changed note of a done design task in its own call, without "Đánh giá video"', async () => {
    runs.annotate.mockResolvedValue('done')
    const onDone = vi.fn()
    render(<AnnotateStep task={fields({ status: 'done' })} onBack={vi.fn()} onDone={onDone} />)
    expect(screen.queryByRole('combobox', { name: 'Đánh giá video' })).toBeNull()
    const save = screen.getByRole('button', { name: 'Lưu' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Có Sales' }))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Mức sáng tạo' }), 'original')
    await userEvent.click(save)
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã cập nhật đánh giá'))
    expect(runs.annotate.mock.calls.map(([args]) => args)).toEqual([
      { task: 'DT-0001', field: 'has_sales', value: 1 },
      { task: 'DT-0001', field: 'creative_ratio', value: 'original' },
    ])
  })

  it('asks a video for "Đánh giá video"', () => {
    render(<AnnotateStep task={fields({ status: 'done', work_type: 'video' })} onBack={vi.fn()} onDone={vi.fn()} />)
    expect(screen.getByRole('combobox', { name: 'Đánh giá video' })).toBeTruthy()
  })
})
