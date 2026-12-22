// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Query } from '@vet/ui'
import { mockViewport, query, settleThenCleanup } from '@vet/ui/test-support'
import { DESIGNER, leadStats } from '../../test-support/design-board-fixtures'
import type { LeadStats } from '../../types/design-board'
import { LeadStatsView } from './lead-stats'

const link = (extra: Record<string, string>): string => `/design/board?${new URLSearchParams({ view: 'list', ...extra })}`

function renderLead(props: { stats?: Query<LeadStats>; filtered?: boolean; onClear?: () => void; link?: typeof link | null; onLoad?: (() => void) | null } = {}) {
  return render(
    <MemoryRouter>
      <LeadStatsView
        stats={props.stats ?? query(leadStats())}
        month="2026-12"
        filtered={props.filtered ?? false}
        onClear={props.onClear ?? vi.fn()}
        link={props.link === undefined ? link : props.link}
        onLoad={props.onLoad === undefined ? vi.fn() : props.onLoad}
      />
    </MemoryRouter>,
  )
}

const kpi = (label: string): HTMLElement => screen.getByText(new RegExp(`^${label} · `)).parentElement as HTMLElement

beforeEach(() => mockViewport(1440))
afterEach(settleThenCleanup)

describe('LeadStatsView', () => {
  it('shows the four figures of the month and the moment, each with its period and the list it opens', () => {
    renderLead()
    const waiting = kpi('Chờ duyệt lâu nhất')
    expect(waiting.textContent).toContain('bây giờ')
    // How many wait is a count of the page's first view, not said here again.
    expect(within(waiting).queryByText(/task chờ duyệt/)).toBeNull()
    expect(within(waiting).getByRole('link', { name: 'Chờ duyệt lâu nhất: 26,5 giờ' }).getAttribute('href')).toBe(link({ status: 'submitted' }))
    // Clock hours, said so in the title of the card.
    expect(waiting.getAttribute('title')).toBe('Giờ đồng hồ, tính cả đêm và Chủ nhật.')
    const wait = kpi('Chờ duyệt TB')
    expect(wait.textContent).toContain('tháng 12')
    expect(within(wait).getByText('14,5 giờ')).toBeTruthy()
    expect(within(wait).getByText('75% trong 24 giờ')).toBeTruthy()
    const returned = kpi('Tỉ lệ trả lại')
    expect(within(returned).getByText('42%')).toBeTruthy()
    expect(within(returned).getByText('12 vòng')).toBeTruthy()
    const done = kpi('Task xong mỗi ngày TB')
    expect(within(done).getByText('2,0')).toBeTruthy()
    expect(within(done).queryByText(/task xong/)).toBeNull()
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
    // A long name is cut, never the counts or the note beside it.
    const note = within(people[0] as HTMLElement).getByText(/ít dữ liệu/)
    expect(note.className).toContain('shrink-0')
    expect(note.parentElement?.className.split(' ')).toContain('font-sans')
    expect(note.previousElementSibling?.className).toContain('truncate')
    expect(within(people[1] as HTMLElement).getByRole('link', { name: 'Designer One' }).getAttribute('href')).toBe(link({ designer: DESIGNER }))
  })

  it('leaves the load and the late tasks to the counts, which its button opens', async () => {
    const onLoad = vi.fn()
    renderLead({ onLoad })
    expect(screen.queryByText(/^Quá hạn · /)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Xem tải và task quá hạn theo designer' }))
    expect(onLoad).toHaveBeenCalled()
  })

  it('shows a dash and says there is nothing yet for a month without decided rounds or done tasks', async () => {
    const onClear = vi.fn()
    const nothing = leadStats({
      review: { decided: 0, avg_hours: null, buckets: { le4h: 0, h4_24: 0, over24h: 0 } },
      pending: { count: 0, oldest_at: null, oldest_hours: null },
      returns: { total: { decided: 0, returned: 0, rate: null }, by_kind: [], by_designer: [] },
      throughput: { days: [{ day: '2026-12-01', n: 0 }], weeks: [], per_day: 0, total: 0 },
    })
    renderLead({ stats: query(nothing), filtered: true, onClear })
    expect(within(kpi('Chờ duyệt TB')).getByText('Chưa có dữ liệu')).toBeTruthy()
    expect(within(kpi('Tỉ lệ trả lại')).getByText('Chưa có dữ liệu')).toBeTruthy()
    expect(within(kpi('Chờ duyệt lâu nhất')).queryByRole('link')).toBeNull()
    expect(within(kpi('Chờ duyệt lâu nhất')).getByText('Không có task chờ duyệt')).toBeTruthy()
    // One empty block for the rounds, one button to clear the filters.
    expect(screen.getAllByText('Chưa có vòng nào được duyệt hay trả lại trong tháng này theo bộ lọc.')).toHaveLength(1)
    expect(screen.getByText('Chưa có task nào xong trong tháng này theo bộ lọc.')).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Xoá lọc' })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
    expect(onClear).toHaveBeenCalled()
  })

  it('says it is loading, and a failure with a retry, the way to the counts in sight', async () => {
    const reload = vi.fn()
    const view = renderLead({ stats: query<LeadStats>(null, { loading: true }) })
    expect(screen.getByRole('status', { name: 'Đang tải' })).toBeTruthy()
    view.unmount()
    renderLead({ stats: query<LeadStats>(null, { error: { kind: 'server', status: 500, title: 'Máy chủ đang lỗi.', detail: null }, reload }) })
    expect(screen.getByText('Máy chủ đang lỗi.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(reload).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Xem tải và task quá hạn theo designer' })).toBeTruthy()
  })

  it('leaves out the way to the counts and every link for a person who does not read the board', () => {
    renderLead({ link: null, onLoad: null })
    expect(screen.queryByRole('button', { name: /^Xem tải/ })).toBeNull()
    // This person has no other view with the two counts: they stay here.
    expect(within(kpi('Chờ duyệt lâu nhất')).getByText('4 task chờ duyệt')).toBeTruthy()
    expect(within(kpi('Task xong mỗi ngày TB')).getByText('6 task xong')).toBeTruthy()
    expect(screen.queryAllByRole('link')).toEqual([])
  })

  it('never rounds a part up to all of it, and tells a share under one percent', () => {
    const data = leadStats({
      review: { decided: 400, avg_hours: 3, buckets: { le4h: 100, h4_24: 299, over24h: 1 } },
      returns: { total: { decided: 400, returned: 1, rate: 0.0025 }, by_kind: [], by_designer: [] },
    })
    renderLead({ stats: query(data) })
    // 399 of 400 within a day is 99.75%: not "100%".
    expect(within(kpi('Chờ duyệt TB')).getByText('99% trong 24 giờ')).toBeTruthy()
    expect(within(kpi('Tỉ lệ trả lại')).getByText('<1%')).toBeTruthy()
  })

  it('colours the wait groups so that the red series marks the longest waits', () => {
    renderLead()
    const bar = screen.getByRole('img', { name: /vòng đến 4 giờ/ })
    const parts = [...bar.children] as HTMLElement[]
    expect(parts.map((part) => [part.getAttribute('title'), part.className.match(/bg-series-\d/)?.[0]])).toEqual([
      ['Đến 4 giờ: 3 vòng', 'bg-series-1'],
      ['4–24 giờ: 6 vòng', 'bg-series-3'],
      ['Trên 24 giờ: 3 vòng', 'bg-series-2'],
    ])
  })

  it('names the first week of a month that starts midway by the first day of the month', async () => {
    renderLead()
    await userEvent.click(screen.getByRole('button', { name: 'Tuần' }))
    const chart = screen.getByRole('table', { name: 'Task xong mỗi tuần trong tháng 12' })
    expect(within(chart).getByRole('rowheader', { name: /^01\/12/ })).toBeTruthy()
    expect(within(chart).queryByText('30/11')).toBeNull()
  })

  it('says how many more rows a list cut at its places leaves out', () => {
    const many = Array.from({ length: 11 }, (_, index) => ({ designer: `d${index}@example.test`, designer_name: `Designer ${index}`, decided: 6, returned: 1, rate: 0.1667 }))
    renderLead({ stats: query(leadStats({ returns: { total: { decided: 66, returned: 11, rate: 0.1667 }, by_kind: [], by_designer: many } })) })
    expect(screen.getByText('và 3 designer khác')).toBeTruthy()
  })

})
