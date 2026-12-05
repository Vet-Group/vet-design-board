// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { SWRConfig, useSWRConfig } from 'swr'
import { describe, expect, it } from 'vitest'
import type { UiError } from '@/lib/errors'
import { board, card } from '@/test-support/design-board-fixtures'
import type { DesignBoardColumns } from '@/types/design-board'
import { boardKey, designTaskPath, moveCard, useOptimisticMove } from './design-board-api'

describe('moveCard', () => {
  const before = board([card({ name: 'DT-1' }), card({ name: 'DT-2', sku: 'MUG-ABC62' }), card({ name: 'DT-3', status: 'in_progress' })], { todo: 40 })

  it('takes the card out of its column and puts it first in the column it moves to, counts following', () => {
    const after = moveCard(before, 'DT-2', 'in_progress')
    expect(after.columns.todo.count).toBe(39)
    expect(after.columns.todo.cards.map((entry) => entry.name)).toEqual(['DT-1'])
    expect(after.columns.in_progress.count).toBe(2)
    expect(after.columns.in_progress.cards.map((entry) => [entry.name, entry.status])).toEqual([
      ['DT-2', 'in_progress'],
      ['DT-3', 'in_progress'],
    ])
  })

  it('drops a voided task from the board and leaves a board without the card as it was', () => {
    const after = moveCard(before, 'DT-1', 'void')
    expect(after.columns.todo.count).toBe(39)
    expect(Object.values(after.columns).flatMap((column) => column.cards.map((entry) => entry.name))).not.toContain('DT-1')
    expect(moveCard(before, 'DT-9', 'done')).toBe(before)
    expect(moveCard(before, 'DT-1', 'todo')).toBe(before)
  })
})

describe('designTaskPath', () => {
  it('opens the sheet, and the decision when asked, as the notices link it', () => {
    expect(designTaskPath('DT 1')).toBe('/design/board?task=DT%201')
    expect(designTaskPath('DT-1', true)).toBe('/design/board?task=DT-1&decide=1')
  })
})

describe('useOptimisticMove', () => {
  const key = boardKey({ design_store: 'E2EDS' })
  const wrapper = ({ children }: { children: ReactNode }) => <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{children}</SWRConfig>
  const columnOf = (data: unknown, name: string) => {
    const columns = (data as { message: DesignBoardColumns }).message.columns
    return Object.entries(columns).find(([, column]) => column.cards.some((entry) => entry.name === name))?.[0]
  }

  it('shows the claimed card in "Đang thiết kế" while asking, and puts it back with the server words verbatim when refused', async () => {
    const { result } = renderHook(() => ({ move: useOptimisticMove(key), swr: useSWRConfig() }), { wrapper })
    await act(() => result.current.swr.mutate(key, { message: board([card({ name: 'DT-1' })]) }, { revalidate: false }))
    const refused: UiError = { kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã giao cho người khác.' }
    let during: string | undefined
    let caught: unknown
    await act(async () => {
      try {
        await result.current.move('DT-1', 'in_progress', () => {
          during = columnOf(result.current.swr.cache.get(key)?.data, 'DT-1')
          return Promise.reject(refused)
        })
      } catch (error) {
        caught = error
      }
    })
    expect(during).toBe('in_progress')
    expect(caught).toBe(refused)
    expect((caught as UiError).detail).toBe('Task đã giao cho người khác.')
    expect(columnOf(result.current.swr.cache.get(key)?.data, 'DT-1')).toBe('todo')
  })

  it('answers what the move answered, and only runs it without a board open', async () => {
    const { result } = renderHook(() => ({ open: useOptimisticMove(key), closed: useOptimisticMove(null), swr: useSWRConfig() }), { wrapper })
    await act(() => result.current.swr.mutate(key, { message: board([card({ name: 'DT-1' })]) }, { revalidate: false }))
    let answer: unknown
    await act(async () => {
      answer = await result.current.open('DT-1', 'in_progress', () => Promise.resolve('in_progress'))
    })
    expect(answer).toBe('in_progress')
    await expect(result.current.closed('DT-1', 'done', () => Promise.resolve('done'))).resolves.toBe('done')
  })
})
