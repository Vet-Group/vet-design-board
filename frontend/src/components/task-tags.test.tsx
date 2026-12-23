// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { DESIGN_STATUS_LABEL } from '../lib/design-board-api'
import { card, options } from '../test-support/design-board-fixtures'
import type { DesignTaskCard, DesignTaskStatus } from '../types/design-board'
import { Due, KindTag, LarkTag, StatusTag } from './task-tags'

afterEach(cleanup)

const NOW = new Date('2026-12-21T19:30:00+07:00')

describe('StatusTag', () => {
  it.each<[DesignTaskStatus, string]>([
    ['todo', 'Mới, chờ nhận'],
    ['returned', 'Cần sửa'],
    ['in_progress', 'Đang làm'],
    ['submitted', 'Chờ duyệt'],
    ['done', 'Xong'],
    ['paused', 'Tạm ngưng'],
    ['void', 'Đã huỷ'],
  ])('says %s as "%s", and in the words of the older screens when given them', (status, label) => {
    render(<StatusTag task={{ status }} />)
    expect(screen.getByText(label)).toBeTruthy()
    cleanup()
    render(<StatusTag task={{ status }} labels={DESIGN_STATUS_LABEL} />)
    expect(screen.getByText(DESIGN_STATUS_LABEL[status])).toBeTruthy()
  })

  it('reads an order task done with a fix asked of it as "Cần sửa", in both sets of words', () => {
    render(<StatusTag task={{ status: 'done', fix_requested: 1 }} />)
    render(<StatusTag task={{ status: 'done', fix_requested: 1 }} labels={DESIGN_STATUS_LABEL} />)
    expect(screen.getAllByText('Cần sửa')).toHaveLength(2)
    expect(screen.queryByText('Xong')).toBeNull()
  })

  it('marks a task to fix with an icon, and strikes a void one out inside a dashed edge', () => {
    render(<StatusTag task={{ status: 'returned' }} />)
    expect(screen.getByText('Cần sửa').querySelector('svg')).toBeTruthy()
    render(<StatusTag task={{ status: 'void' }} />)
    const gone = screen.getByText('Đã huỷ')
    expect(gone.querySelector('svg')).toBeNull()
    expect(gone.className).toContain('line-through')
    expect(gone.className).toContain('border-dashed')
  })
})

describe('KindTag and LarkTag', () => {
  it('names the kind of the work', () => {
    render(<KindTag task={card({ work_type: 'order' })} stores={options().stores} />)
    render(<KindTag task={card()} stores={options().stores} />)
    render(<LarkTag />)
    for (const text of ['Trả đơn', 'Mẫu store', 'Lark']) expect(screen.getByText(text)).toBeTruthy()
  })
})

describe('Due', () => {
  const due = (extra: Partial<DesignTaskCard>) => {
    render(<Due task={card({ deadline: '2026-12-21 17:00:00', ...extra })} now={NOW} />)
    return screen.queryAllByText('21/12/2026 17:00').at(-1)
  }

  it('is red once late and orange when near, as the server says', () => {
    expect(due({ overdue: true })?.className).toContain('text-danger-strong')
    expect(screen.getByText('trễ 2 giờ')).toBeTruthy()
    cleanup()
    expect(due({ due_soon: true })?.className).toContain('text-warn')
    cleanup()
    expect(due({})?.className).not.toMatch(/danger|warn/)
  })

  it('says what a task in review, paused or ended waits for, and that a late one is late', () => {
    due({ status: 'submitted', rounds_count: 2 })
    expect(screen.getByText('đã gửi V2')).toBeTruthy()
    due({ status: 'paused' })
    expect(screen.getByText('tạm ngưng')).toBeTruthy()
    due({ status: 'done' })
    expect(screen.getByText('đã xong')).toBeTruthy()
    due({ status: 'void' })
    expect(screen.getByText('đã huỷ')).toBeTruthy()
    cleanup()
    due({ status: 'submitted', rounds_count: 2, overdue: true })
    expect(screen.getByText('trễ 2 giờ')).toBeTruthy()
  })

  it('is a dash without a deadline', () => {
    due({ deadline: null })
    expect(screen.getByText('—')).toBeTruthy()
  })
})
