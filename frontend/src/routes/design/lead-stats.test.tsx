// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Query } from '@vet/ui'
import { mockViewport, query, settleThenCleanup } from '@vet/ui/test-support'
import { DESIGNER, OTHER_DESIGNER, leadStats } from '../../test-support/design-board-fixtures'
import type { DesignOverview, DesignOverviewCell, LeadStats } from '../../types/design-board'
import { LeadStatsView } from './lead-stats'

const ZERO = { todo: 0, in_progress: 0, submitted: 0, returned: 0, paused: 0, done: 0, overdue: 0 }
const cell = (extra: Partial<DesignOverviewCell>): DesignOverviewCell => ({ designer: DESIGNER, designer_name: 'Designer One', design_store: 'E2EDS', ...ZERO, ...extra })
const CELLS = [
  cell({ todo: 2, in_progress: 1, submitted: 3, overdue: 1 }),
  cell({ design_store: 'E2EOLD', in_progress: 1, overdue: 2 }),
  cell({ designer: OTHER_DESIGNER, designer_name: 'Designer Two', returned: 2, paused: 1, overdue: 4 }),
  cell({ designer: null, designer_name: null, todo: 4 }),
]
const link = (extra: Record<string, string>): string => `/design/board?${new URLSearchParams({ view: 'list', ...extra })}`

function renderLead(props: { stats?: Query<LeadStats>; overview?: Query<DesignOverview> | null; filtered?: boolean; onClear?: () => void } = {}) {
  return render(
    <MemoryRouter>
      <LeadStatsView
        stats={props.stats ?? query(leadStats())}
        overview={props.overview === undefined ? query({ month: '2026-12', cells: CELLS }) : props.overview}
        month="2026-12"
        filtered={props.filtered ?? false}
        onClear={props.onClear ?? vi.fn()}
        link={link}
      />
    </MemoryRouter>,
  )
}

const kpi = (label: string): HTMLElement => screen.getByText(new RegExp(`^${label} · `)).parentElement as HTMLElement

beforeEach(() => mockViewport(1440))
afterEach(settleThenCleanup)

describe('LeadStatsView', () => {
  it('shows the five figures of the month and the moment, each with its period and the list it opens', () => {
    renderLead()
    const waiting = kpi('Chờ duyệt')
    expect(waiting.textContent).toContain('bây giờ')
    expect(within(waiting).getByText('4')).toBeTruthy()
    expect(within(waiting).getByText('lâu nhất 26,5 giờ')).toBeTruthy()
    expect(within(waiting).getByRole('link', { name: '4' }).getAttribute('href')).toBe(link({ status: 'submitted' }))
    // Clock hours, said so in the title of the card.
    expect(waiting.getAttribute('title')).toBe('Giờ đồng hồ, tính cả đêm và Chủ nhật.')
    const wait = kpi('Chờ duyệt TB')
    expect(wait.textContent).toContain('tháng 12')
    expect(within(wait).getByText('14,5 giờ')).toBeTruthy()
    expect(within(wait).getByText('75% trong 24 giờ')).toBeTruthy()
    const returned = kpi('Tỉ lệ trả lại')
    expect(within(returned).getByText('42%')).toBeTruthy()
    expect(within(returned).getByText('12 vòng')).toBeTruthy()
    const done = kpi('Task xong')
    expect(within(done).getByText('6')).toBeTruthy()
    expect(within(done).getByText('TB 2,0/ngày')).toBeTruthy()
    // 1 + 2 + 4 of the overview, whatever the store or the person.
    const late = kpi('Quá hạn')
    expect(within(late).getByRole('link', { name: '7' }).getAttribute('href')).toBe(link({ due: 'overdue' }))
  })

  it('draws the throughput by day and by week, the partial week named', async () => {
    renderLead()
    expect(screen.getByRole('img', { name: 'Task xong mỗi ngày trong tháng 12' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ngày' }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(screen.getByRole('button', { name: 'Tuần' }))
    expect(screen.getByRole('img', { name: 'Task xong mỗi tuần trong tháng 12' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Tuần' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getAllByText('(chưa đủ tuần)').length).toBeGreaterThan(0)
  })

  it('splits the wait into three groups and ranks the returns by kind and designer, a thin sample dimmed', () => {
    renderLead()
    expect(screen.getByRole('img', { name: /3 vòng đến 4 giờ, 6 vòng từ 4 đến 24 giờ, 3 vòng trên 24 giờ/ })).toBeTruthy()
    const kinds = within(screen.getByRole('list', { name: 'Tỉ lệ trả lại theo loại thiết kế tháng 12' })).getAllByRole('listitem').filter((item) => item.getAttribute('title'))
    expect(kinds.map((item) => item.getAttribute('title'))).toEqual(['Chưa phân loại: 100% trả lại', 'Mug: 30% trả lại'])
    expect(kinds[0]?.textContent).toContain('2/2 vòng · ít dữ liệu')
    expect(kinds[1]?.textContent).toContain('3/10 vòng')
    expect(kinds[1]?.textContent).not.toContain('ít dữ liệu')
    const people = within(screen.getByRole('list', { name: 'Tỉ lệ trả lại theo designer tháng 12' })).getAllByRole('listitem').filter((item) => item.getAttribute('title'))
    expect(people.map((item) => item.getAttribute('title'))).toEqual(['Designer Two: 67% trả lại', 'Designer One: 33% trả lại'])
    expect(people[0]?.textContent).toContain('ít dữ liệu')
    expect(within(people[1] as HTMLElement).getByRole('link', { name: 'Designer One' }).getAttribute('href')).toBe(link({ designer: DESIGNER }))
  })

  it('lists what each designer holds, sortable, the tasks nobody holds last', async () => {
    renderLead()
    const table = screen.getByRole('table', { name: 'Việc mỗi designer đang ôm' })
    expect(within(table).getAllByRole('columnheader').map((head) => head.textContent)).toEqual(['Designer', 'Chờ làm', 'Đang thiết kế', 'Cần sửa', 'Chờ duyệt', 'Tạm ngưng', 'Quá hạn'])
    const names = () => within(table).getAllByRole('rowheader').map((head) => head.textContent)
    expect(names()).toEqual(['Designer One', 'Designer Two', 'Chưa nhận'])
    const row = (name: string) => within(screen.getByRole('rowheader', { name }).closest('tr') as HTMLElement).getAllByRole('cell').map((td) => td.textContent)
    expect(row('Designer One')).toEqual(['2', '2', '0', '3', '0', '3'])
    expect(row('Chưa nhận')).toEqual(['4', '0', '0', '0', '0', '0'])
    expect(within(table).getByRole('link', { name: 'Designer Two' }).getAttribute('href')).toBe(link({ designer: OTHER_DESIGNER }))
    expect(within(table).queryByRole('link', { name: 'Chưa nhận' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Quá hạn' }))
    expect(names()).toEqual(['Designer Two', 'Designer One', 'Chưa nhận'])
    expect(screen.getByRole('columnheader', { name: 'Quá hạn' }).getAttribute('aria-sort')).toBe('descending')
  })

  it('turns the table into cards on a phone, each with the numbers above zero', () => {
    mockViewport(400)
    renderLead()
    expect(screen.queryByRole('table', { name: 'Việc mỗi designer đang ôm' })).toBeNull()
    const cards = within(screen.getByRole('list', { name: 'Việc mỗi designer đang ôm' })).getAllByRole('listitem')
    expect(cards.map((card) => card.textContent)).toEqual([
      'Designer OneChờ làm 2Đang thiết kế 2Chờ duyệt 3Quá hạn 3',
      'Designer TwoCần sửa 2Tạm ngưng 1Quá hạn 4',
      'Chưa nhậnChờ làm 4',
    ])
  })

  it('shows a dash and says there is nothing yet for a month without decided rounds or done tasks', async () => {
    const onClear = vi.fn()
    const nothing = leadStats({
      review: { decided: 0, avg_hours: null, buckets: { le4h: 0, le24h: 0, over24h: 0 } },
      pending: { count: 0, oldest_at: null, oldest_hours: null },
      returns: { total: { decided: 0, returned: 0, rate: null }, by_kind: [], by_designer: [] },
      throughput: { days: [{ day: '2026-12-01', n: 0 }], weeks: [], per_day: 0, total: 0 },
    })
    renderLead({ stats: query(nothing), filtered: true, onClear })
    expect(within(kpi('Chờ duyệt TB')).getByText('Chưa có dữ liệu')).toBeTruthy()
    expect(within(kpi('Tỉ lệ trả lại')).getByText('Chưa có dữ liệu')).toBeTruthy()
    expect(within(kpi('Chờ duyệt')).queryByRole('link')).toBeNull()
    expect(screen.getAllByText('Chưa có vòng nào được duyệt hay trả lại trong tháng này theo bộ lọc.')).toHaveLength(3)
    expect(screen.getByText('Chưa có task nào xong trong tháng này theo bộ lọc.')).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
    await userEvent.click(screen.getAllByRole('button', { name: 'Xoá bộ lọc' })[0] as HTMLElement)
    expect(onClear).toHaveBeenCalled()
  })

  it('shows each block as soon as its own read is in, and each failure with a retry', async () => {
    const reload = vi.fn()
    const view = renderLead({ stats: query<LeadStats>(null, { loading: true }) })
    expect(screen.getByRole('status', { name: 'Đang tải' })).toBeTruthy()
    // The table of the other read is already there.
    expect(screen.getByRole('table', { name: 'Việc mỗi designer đang ôm' })).toBeTruthy()
    view.unmount()
    const second = renderLead({ overview: query<DesignOverview>(null, { loading: true }) })
    expect(within(kpi('Chờ duyệt')).getByText('4')).toBeTruthy()
    expect(screen.queryByRole('table', { name: 'Việc mỗi designer đang ôm' })).toBeNull()
    expect(screen.getByRole('status', { name: 'Đang tải' })).toBeTruthy()
    expect(within(kpi('Quá hạn')).queryByText('7')).toBeNull()
    second.unmount()
    renderLead({ stats: query<LeadStats>(null, { error: { kind: 'permission', status: 403, title: 'Bạn không có quyền này.', detail: null }, reload }) })
    expect(screen.getByText('Bạn không có quyền này.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(reload).toHaveBeenCalled()
    expect(screen.getByRole('table', { name: 'Việc mỗi designer đang ôm' })).toBeTruthy()
  })

  it('leaves out the counts of the board for a person who does not read it', () => {
    renderLead({ overview: null })
    expect(screen.queryByText(/^Quá hạn · /)).toBeNull()
    expect(screen.queryByRole('table', { name: 'Việc mỗi designer đang ôm' })).toBeNull()
    expect(within(kpi('Chờ duyệt')).getByText('4')).toBeTruthy()
  })
})
