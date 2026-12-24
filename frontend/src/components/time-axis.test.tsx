// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { AxisSection, TimeAxis } from './time-axis'

interface Row {
  name: string
  deadline: string | null
}
const NOW = new Date('2026-12-24T10:20:00+07:00')
const at = (name: string, deadline: string | null): Row => ({ name, deadline })
const cell = (row: Row, faint: boolean) => (
  <a href={`#${row.name}`} tabIndex={faint ? -1 : undefined}>
    {row.name}
  </a>
)
const axis = (rows: Row[], extra: { now?: Date; kept?: (row: Row) => boolean; lead?: string } = {}) => (
  <TimeAxis
    rows={rows}
    now={extra.now ?? NOW}
    kept={extra.kept}
    cell={cell}
    empty="Không có việc nào hạn hôm nay."
    lead={extra.lead ? { name: extra.lead, card: <a href="#lead">card of {extra.lead}</a> } : null}
  />
)
const headings = () => screen.getAllByRole('heading').map((heading) => heading.textContent)
const group = (name: string) => screen.getByRole('region', { name })
const names = (name: string) =>
  within(group(name))
    .queryAllByRole('link', { hidden: true })
    .map((link) => link.textContent)

const WEEK = [
  at('late', '2026-12-23 23:59:59'),
  at('today', '2026-12-24 23:59:59'),
  at('tomorrow', '2026-12-25 00:00:00'),
  at('later', '2026-12-26 00:00:00'),
  at('none', null),
]

afterEach(cleanup)

describe('TimeAxis', () => {
  it('parts the days at midnight, and puts what has no deadline last', () => {
    render(axis(WEEK))
    expect(headings()).toEqual(['Trễ', 'Hôm nay', 'Mai', 'Từ T7 26/12', 'Chưa có hạn'])
    expect(['Trễ', 'Hôm nay', 'Mai', 'Từ T7 26/12', 'Chưa có hạn'].map(names)).toEqual([['late'], ['today'], ['tomorrow'], ['later'], ['none']])
    expect(group('Mai').textContent).toContain('T6 25/12, 1 việc')
    expect(screen.getByText('Bây giờ 10:20')).toBeTruthy()
  })

  it('moves a task over to "Trễ" once its deadline has passed', () => {
    const rows = [at('soon', '2026-12-24 10:30:00')]
    const view = render(axis(rows))
    expect(names('Hôm nay')).toEqual(['soon'])
    view.rerender(axis(rows, { now: new Date('2026-12-24T10:31:00+07:00') }))
    expect(names('Trễ')).toEqual(['soon'])
    expect(group('Hôm nay').textContent).toContain('Không có việc nào hạn hôm nay.')
  })

  it('shows an empty "Hôm nay" and nothing else without work', () => {
    render(axis([]))
    expect(headings()).toEqual(['Hôm nay'])
    expect(group('Hôm nay').textContent).toContain('0 việc')
  })

  it('draws twelve of a group and the rest when asked', async () => {
    render(axis(Array.from({ length: 13 }, (_, index) => at(`t${index}`, '2026-12-24 15:00:00'))))
    expect(names('Hôm nay')).toHaveLength(12)
    await userEvent.click(screen.getByRole('button', { name: 'Xem thêm 1 việc' }))
    expect(names('Hôm nay')).toHaveLength(13)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('keeps every cell in its place under a filter, and lets only those it keeps take the focus', async () => {
    render(axis(WEEK, { kept: (row) => row.name === 'tomorrow' || row.name === 'none' }))
    expect(headings()).toHaveLength(5)
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(['tomorrow', 'none'])
    const reached = []
    for (let step = 0; step < 2; step++) {
      await userEvent.tab()
      reached.push(document.activeElement?.textContent)
    }
    expect(reached).toEqual(['tomorrow', 'none'])
    await userEvent.tab()
    expect(document.activeElement).toBe(document.body)
  })

  it('shows what a filter keeps also past the twelfth cell', () => {
    render(axis(Array.from({ length: 30 }, (_, index) => at(`t${index}`, '2026-12-24 15:00:00')), { kept: (row) => row.name === 't29' }))
    expect(screen.getByRole('link', { name: 't29' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Xem thêm 17 việc' })).toBeTruthy()
  })

  it('puts the large card first in its group, counts it there, and goes by Tab in the order of time', async () => {
    render(axis([at('a', '2026-12-24 12:00:00'), at('b', '2026-12-24 15:00:00'), at('c', '2026-12-25 09:00:00')], { lead: 'b' }))
    expect(names('Hôm nay')).toEqual(['card of b', 'a'])
    expect(group('Hôm nay').textContent).toContain('2 việc')
    const reached = []
    for (let step = 0; step < 3; step++) {
      await userEvent.tab()
      reached.push(document.activeElement?.textContent)
    }
    expect(reached).toEqual(['card of b', 'a', 'c'])
  })
})

describe('AxisSection', () => {
  it('stands alone for work that is on no day', () => {
    render(<AxisSection title="Chờ người khác" look="dashed" count={1} rows={[at('sent', null)]} cell={cell} />)
    expect(names('Chờ người khác')).toEqual(['sent'])
  })
})
