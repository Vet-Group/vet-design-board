// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockViewport, query, allowForLoadedMachine } from '@vet/ui/test-support'
import { DESIGNER, NOT_NOW, SELLER, actions, fields, options, round, sheet } from '../../test-support/design-board-fixtures'
import type { DesignTaskSheet as SheetData } from '../../types/design-board'
import { renderTaskPage } from '../../test-support/task-page'

const runs = { claim: vi.fn(), resume: vi.fn(), withdraw: vi.fn(), void: vi.fn(), pause: vi.fn() }
const state: { sheet: SheetData | null } = { sheet: null }
const idle = (run: () => unknown = vi.fn()) => ({ run, busy: false })

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({ useDesignTaskChanged: () => undefined }))
vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  useDesignTask: () => query(state.sheet),
  useDesignBoardOptions: () => query(options()),
  useCreateDesignTask: () => idle(),
  useDesignDuplicates: () => query([]),
  useClaimDesignTask: () => idle(runs.claim),
  useUnclaimDesignTask: () => idle(),
  useWithdrawDesignTask: () => idle(runs.withdraw),
  useResumeDesignTask: () => idle(runs.resume),
  useCancelDesignFix: () => idle(),
  useLockDesignPoints: () => idle(),
  useApproveDesignTask: () => idle(),
  useReturnDesignTask: () => idle(),
  useAssignDesignTask: () => idle(),
  useSetDesignPriority: () => idle(),
  useUpdateDesignTask: () => idle(),
  useSubmitDesignTask: () => idle(),
  usePauseDesignTask: () => idle(runs.pause),
  useVoidDesignTask: () => idle(runs.void),
  useVoidDesignSku: () => idle(),
  useWithdrawDesignApproval: () => idle(),
  useReviseDesignTask: () => idle(),
  useAnnotateDesignTask: () => idle(),
  useChangeDesignCategory: () => idle(),
  useAddDesignPin: () => idle(),
  useAddDesignComment: () => idle(),
  useRemoveDesignPin: () => idle(),
  useSkuLookup: () => query(null),
}))

allowForLoadedMachine()

function renderPage(data: SheetData, decide = false, reviewer = false) {
  state.sheet = data
  return renderTaskPage(data.task.name, { search: decide ? '?decide=1' : '', features: ['design.board.read', 'design.task.work', ...(reviewer ? ['design.task.decide'] : [])] })
}

beforeEach(() => {
  mockViewport(1440)
  for (const run of Object.values(runs)) run.mockReset()
})
afterEach(cleanup)

const brief = () => screen.getByRole('region', { name: /yêu cầu$/i })

describe('the page of a task: Lark task', () => {
  const lark = () =>
    sheet({
      task: fields({ status: 'done', is_legacy: 1, legacy_url: 'https://lark.example.test/row' }),
      events: [{ idx: 1, event: 'imported', by_user: SELLER, at: '2026-12-01 09:00:00', note: 'legacy_data, request_text' }],
      actions: actions(['annotate'], {}, 'Task nhập từ Lark chỉ để xem.'),
    })

  it('says only the review still changes, opens it from its fields, and never shows a field key in the history', async () => {
    renderPage(lark())
    expect(screen.getByText('Task nhập từ Lark chỉ để xem. Riêng phần đánh giá vẫn cập nhật được.')).toBeTruthy()
    // The notice says the brief only reads: no second line in the block.
    expect(within(brief()).queryByText('Task nhập từ Lark chỉ để xem.')).toBeNull()
    expect(within(brief()).queryByRole('button', { name: /Sửa / })).toBeNull()
    const history = screen.getByRole('list', { name: 'Trao đổi và lịch sử' })
    expect(within(history).getByText(/Yêu cầu thiết kế$/)).toBeTruthy()
    expect(within(history).queryByText(/request_text|legacy_data/)).toBeNull()
    await userEvent.click(within(screen.getByRole('region', { name: 'Đánh giá' })).getByRole('button', { name: 'Sửa Có Sales' }))
    expect(screen.getByRole('dialog', { name: 'Cập nhật đánh giá' })).toBeTruthy()
  })

  it('says only that it reads when nothing is left to change', () => {
    renderPage(sheet({ task: fields({ status: 'in_progress', is_legacy: 1 }), actions: actions([], {}, 'Task nhập từ Lark chỉ để xem.') }))
    expect(screen.getByText('Task nhập từ Lark chỉ để xem.')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Thao tác' })).toBeNull()
  })
})

describe('the page of a task: refused moves', () => {
  it('looks refused in both themes: no fill, a dashed edge, muted words and a lock', () => {
    const refused = { allowed: false, reason: 'Tháng này đang chốt điểm.' }
    renderPage(sheet({ task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 1 }), rounds: [round()], actions: actions([], { approve: refused, return: refused }, NOT_NOW) }))
    const decide = within(screen.getByRole('group', { name: 'Thao tác' })).getByRole('button', { name: 'Duyệt kết quả' }) as HTMLButtonElement
    expect(decide.disabled).toBe(true)
    for (const name of ['disabled:border-dashed', 'disabled:bg-transparent', 'disabled:text-muted']) expect(decide.className).toContain(name)
    expect(decide.querySelector('svg')).not.toBeNull()
    expect(screen.getByText(refused.reason)).toBeTruthy()
  })

})
