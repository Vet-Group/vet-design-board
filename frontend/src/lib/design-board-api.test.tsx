// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { SWRConfig, useSWRConfig } from 'swr'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UiError } from '@vet/ui'
import { board, card } from '../test-support/design-board-fixtures'
import type { DesignBoardColumns } from '../types/design-board'
import { boardKey, designTaskPath, moveCard, UPLOADS_AT_ONCE, uploadImages, useOptimisticMove } from './design-board-api'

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

  it('forgets the time the card entered its old status, so its days do not count on in the new one', () => {
    const old = board([card({ name: 'DT-1', status_since: '2026-11-01 09:00:00' })])
    expect(moveCard(old, 'DT-1', 'paused').columns.paused.cards[0]?.status_since).toBeNull()
  })

  it('moves the late count with a late card, and adds none to "Xong" or "Tạm ngưng"', () => {
    const late = board([card({ name: 'DT-1', overdue: true }), card({ name: 'DT-2', sku: 'MUG-ABC62' })], { todo: 40 }, { todo: 5 })
    const working = moveCard(late, 'DT-1', 'in_progress')
    expect([working.columns.todo.late, working.columns.in_progress.late]).toEqual([4, 1])
    const done = moveCard(late, 'DT-1', 'done')
    expect([done.columns.todo.late, done.columns.done.late]).toEqual([4, 0])
    expect(moveCard(late, 'DT-2', 'in_progress').columns.todo.late).toBe(5)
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

describe('boardKey', () => {
  it('names the cards "Xem thêm" loaded only once there are some, so the first read keeps its key', () => {
    const filters = { design_store: 'E2EDS' }
    expect(boardKey(filters, {})).toBe(boardKey(filters))
    expect(boardKey(filters)).not.toContain('shown')
    expect(JSON.parse(boardKey(filters, { todo: 60 }))).toEqual(['vet_design_board.screens.design_board.board', { filters: '{"design_store":"E2EDS"}', shown: '{"todo":60}' }])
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

describe('uploadImages', () => {
  /** An upload the test answers by hand: `sent` holds every request still open, in the order sent. */
  const sent: FakeUpload[] = []
  class FakeUpload {
    status = 0
    responseText = ''
    file = ''
    upload: { onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void } = {}
    onload?: () => void
    onerror?: () => void
    open() {}
    setRequestHeader() {}
    send(body: FormData) {
      this.file = (body.get('file') as File).name
      sent.push(this)
    }
    refuse() {
      sent.splice(sent.indexOf(this), 1)
      this.status = 500
      this.responseText = '{}'
      this.onload?.()
    }
    answer(name: string) {
      sent.splice(sent.indexOf(this), 1)
      this.status = 200
      this.responseText = JSON.stringify({ message: { name } })
      this.onload?.()
    }
  }
  afterEach(() => {
    sent.length = 0
    vi.unstubAllGlobals()
  })

  it('sends at most three images at once, tells the share of each, and keeps the names in the order picked', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeUpload)
    const files = ['a.png', 'b.png', 'c.png', 'd.png'].map((name) => new File(['x'], name, { type: 'image/png' }))
    const shares: [number, number][] = []
    const done = uploadImages(files, (index, share) => shares.push([index, share]))
    expect(sent.map((request) => request.file)).toEqual(['a.png', 'b.png', 'c.png'])
    expect(UPLOADS_AT_ONCE).toBe(3)
    sent[1]!.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 })
    expect(shares).toEqual([[1, 0.25]])
    // The second ends first; the fourth takes its place, never a fourth at once.
    sent[1]!.answer('F-B')
    await vi.waitFor(() => expect(sent.map((request) => request.file)).toEqual(['a.png', 'c.png', 'd.png']))
    for (const [request, name] of [[sent[0]!, 'F-A'], [sent[1]!, 'F-C'], [sent[2]!, 'F-D']] as const) request.answer(name)
    expect(await done).toBe(JSON.stringify(['F-A', 'F-B', 'F-C', 'F-D']))
    expect(shares).toContainEqual([3, 1])
  })

  it('starts no other image after a failure, and rejects only once the uploads under way have ended', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeUpload)
    const files = ['a.png', 'b.png', 'c.png', 'd.png'].map((name) => new File(['x'], name, { type: 'image/png' }))
    let settled = false
    const done = uploadImages(files).finally(() => {
      settled = true
    })
    done.catch(() => undefined)
    sent[0]!.refuse()
    await new Promise((resolve) => setTimeout(resolve, 0))
    // The fourth never starts, and the two still sending are waited for.
    expect(sent.map((request) => request.file)).toEqual(['b.png', 'c.png'])
    expect(settled).toBe(false)
    sent[0]!.answer('F-B')
    sent[0]!.answer('F-C')
    await expect(done).rejects.toMatchObject({ kind: 'server' })
    expect(sent).toEqual([])
  })

  it('answers nothing when no image was picked', async () => {
    expect(await uploadImages([])).toBeUndefined()
  })
})
