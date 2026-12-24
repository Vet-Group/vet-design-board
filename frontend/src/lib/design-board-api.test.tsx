// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { FrappeContext, useFrappeGetCall, useSWRConfig } from 'frappe-react-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useQuery, type UiError } from '@vet/ui'
import { board, card, options, row, sheet } from '../test-support/design-board-fixtures'
import type { DesignBoardChanges, DesignBoardColumns, DesignColumnStatus, DesignOrderCategory, DesignTaskRow } from '../types/design-board'
import { boardKey, claimEntry, DESIGN_COLUMNS, designTaskPath, taskShareLink, moveCard, patchBoard, useAssignDesignTask, useBoardPatch, useClaimDesignTask, useUnclaimDesignTask, MAX_UPLOAD_BYTES, UPLOADS_AT_ONCE, uploadImages, useDesignGrid, useDesignTask, useOptimisticMove, usePrefetchDesignTask } from './design-board-api'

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
  it('is the page of the task, with the decision when asked, and is shared as the notices link it', () => {
    expect(designTaskPath('a/b?c')).toBe('/design/task/a%2Fb%3Fc')
    expect(designTaskPath('DT-1', true)).toBe('/design/task/DT-1?decide=1')
    expect(taskShareLink('DT 1')).toBe('/design/board?task=DT%201')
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
  // The board is read through the SWR inside `frappe-react-sdk` (`useQuery`), so the test reads and seeds that one: a
  // move that wrote another cache would show nothing moved here.
  const reads = vi.fn()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <FrappeContext.Provider value={{ call: { get: reads, post: vi.fn() } } as never}>{children}</FrappeContext.Provider>
  )
  const columnOf = (data: unknown, name: string) => {
    const columns: Partial<DesignBoardColumns['columns']> = (data as { message: DesignBoardColumns } | undefined)?.message.columns ?? {}
    return Object.entries(columns).find(([, column]) => column?.cards.some((entry) => entry.name === name))?.[0]
  }
  /**
   * The board as the screen reads it (left out while `boardOn` is false, as `useQuery` is offline), a move on it, and
   * unless `seed` is false the cache seeded with one card in "Chờ làm".
   */
  async function openBoard(store: string, seed = true) {
    const filters = { design_store: store }
    const key = boardKey(filters)
    const view = renderHook(
      ({ boardOn }: { boardOn: boolean }) => ({
        board: useFrappeGetCall<{ message: DesignBoardColumns }>('vet_design_board.screens.design_board.board', { filters: JSON.stringify(filters) }, boardOn ? key : null),
        move: useOptimisticMove(filters),
        closed: useOptimisticMove(null),
        swr: useSWRConfig(),
      }),
      { wrapper, initialProps: { boardOn: seed } },
    )
    if (seed) await act(() => view.result.current.swr.mutate(key, { message: board([card({ name: 'DT-1' })]) }, { revalidate: false }))
    return view
  }
  afterEach(() => {
    reads.mockReset()
    vi.useRealTimers()
  })

  it('shows the claimed card in "Đang thiết kế" on the board while asking, and puts it back with the server words verbatim when refused', async () => {
    reads.mockResolvedValueOnce({ message: board([card({ name: 'DT-1' })]) })
    const { result } = await openBoard('E2E-REFUSED')
    // The read after the move never answers: only the rollback can put the card back.
    reads.mockReturnValue(new Promise(() => undefined))
    const refused: UiError = { kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã giao cho người khác.' }
    let during: string | undefined
    let caught: unknown
    await act(async () => {
      try {
        await result.current.move('DT-1', 'in_progress', async () => {
          await Promise.resolve()
          during = columnOf(result.current.board.data, 'DT-1')
          throw refused
        })
      } catch (error) {
        caught = error
      }
    })
    expect(during).toBe('in_progress')
    expect(caught).toBe(refused)
    expect((caught as UiError).detail).toBe('Task đã giao cho người khác.')
    expect(columnOf(result.current.board.data, 'DT-1')).toBe('todo')
  })

  it('reads the board again after the move, so the board shows where the server put the card', async () => {
    reads.mockResolvedValue({ message: board([card({ name: 'DT-1', status: 'in_progress' })]) })
    const { result } = await openBoard('E2E-DONE')
    let answer: unknown
    await act(async () => {
      answer = await result.current.move('DT-1', 'in_progress', () => Promise.resolve('in_progress'))
    })
    expect(answer).toBe('in_progress')
    expect(reads).toHaveBeenCalledWith('vet_design_board.screens.design_board.board', { filters: '{"design_store":"E2E-DONE"}' })
    await waitFor(() => expect(columnOf(result.current.board.data, 'DT-1')).toBe('in_progress'))
  })

  it('only runs the move without a board open, and asks nothing of the server itself', async () => {
    reads.mockResolvedValue({ message: board([card({ name: 'DT-1' })]) })
    const { result } = await openBoard('E2E-CLOSED')
    // One read on opening, the board's: the move's hook reads nothing on mounting.
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(1))
    reads.mockClear()
    await expect(result.current.closed('DT-1', 'done', () => Promise.resolve('done'))).resolves.toBe('done')
    expect(reads).not.toHaveBeenCalled()
  })

  it('reads the board of filters not read yet again after the move, since a read already asking may predate it', async () => {
    reads.mockResolvedValue({ message: board([card({ name: 'DT-1', status: 'in_progress' })]) })
    const { result } = await openBoard('E2E-UNREAD', false)
    await act(async () => {
      await result.current.move('DT-1', 'in_progress', () => Promise.resolve('in_progress'))
    })
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(1))
  })

  it('still reads the board again on focus after the read of the board left while offline and came back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    reads.mockResolvedValue({ message: board([card({ name: 'DT-1' })]) })
    const view = await openBoard('E2E-FOCUS')
    view.rerender({ boardOn: false })
    view.rerender({ boardOn: true })
    await waitFor(() => expect(view.result.current.board.data).toBeTruthy())
    reads.mockClear()
    // Past SWR's window that folds a read into the one just made.
    await act(async () => {
      vi.advanceTimersByTime(10_000)
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(1))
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

  it('refuses a file over 50 MB before sending any, and names it', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeUpload)
    const heavy = new File(['x'], 'file in.png', { type: 'image/png' })
    Object.defineProperty(heavy, 'size', { value: MAX_UPLOAD_BYTES + 1 })
    const done = uploadImages([new File(['x'], 'a.png', { type: 'image/png' }), heavy])
    await expect(done).rejects.toMatchObject({ status: 413, title: 'File quá 50 MB', detail: expect.stringContaining('file in.png nặng 50,0 MB') })
    expect(sent).toEqual([])
  })

  it('says the file is too heavy when the server refuses it with 413', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeUpload)
    const done = uploadImages([new File(['x'], 'a.png', { type: 'image/png' })])
    const request = sent[0]!
    sent.splice(0, 1)
    request.status = 413
    request.responseText = '<html>413 Request Entity Too Large</html>'
    request.onload?.()
    await expect(done).rejects.toMatchObject({ status: 413, title: 'File quá 50 MB' })
  })

  it('answers nothing when no image was picked', async () => {
    expect(await uploadImages([])).toBeUndefined()
  })
})

describe('patchBoard', () => {
  const before = board([card({ name: 'DT-1' }), card({ name: 'DT-2', sku: 'MUG-ABC62' }), card({ name: 'DT-3', status: 'in_progress' })], { todo: 40 })
  const changes = (names: Partial<Record<DesignColumnStatus, string[]>>, cards: DesignBoardChanges['cards'], counts: Partial<Record<DesignColumnStatus, number>> = {}): DesignBoardChanges => ({
    columns: Object.fromEntries(DESIGN_COLUMNS.map((status) => [status, { count: counts[status] ?? (names[status] ?? []).length, late: 0, late_lark: 0, names: names[status] ?? [] }])) as DesignBoardChanges['columns'],
    cards,
  })
  const namesOf = (after: DesignBoardColumns | null, status: DesignColumnStatus) => after?.columns[status].cards.map((entry) => entry.name)

  it('puts the moved card where the server says, keeps the cards it holds, and takes the counts given', () => {
    const moved = card({ name: 'DT-2', sku: 'MUG-ABC62', status: 'in_progress' })
    const after = patchBoard(before, changes({ todo: ['DT-1', 'DT-9'], in_progress: ['DT-3', 'DT-2'] }, { 'DT-2': moved, 'DT-9': card({ name: 'DT-9' }) }, { todo: 39 }), ['DT-2'])
    expect(namesOf(after, 'todo')).toEqual(['DT-1', 'DT-9'])
    expect(namesOf(after, 'in_progress')).toEqual(['DT-3', 'DT-2'])
    expect(after?.columns.todo.count).toBe(39)
    expect(after?.columns.in_progress.cards[1]).toBe(moved)
    // A card the board held and nothing moved is the same object: its row does not render again.
    expect(after?.columns.todo.cards[0]).toBe(before.columns.todo.cards[0])
  })

  it('takes a moved task off the board when no column names it (filtered out, or not of the person\u2019s stores)', () => {
    const after = patchBoard(before, changes({ todo: ['DT-1'], in_progress: ['DT-3'] }, {}), ['DT-2'])
    expect(DESIGN_COLUMNS.flatMap((status) => namesOf(after, status) ?? [])).toEqual(['DT-1', 'DT-3'])
  })

  it('gives up when a task is named in two columns (it moved between the reads of the two)', () => {
    expect(patchBoard(before, changes({ todo: ['DT-1', 'DT-2'], in_progress: ['DT-3', 'DT-2'] }, { 'DT-2': card({ name: 'DT-2' }) }), ['DT-2'])).toBeNull()
  })

  it('never keeps the old card of a moved task, and gives up when a named card is in neither', () => {
    expect(patchBoard(before, changes({ todo: ['DT-1', 'DT-2'], in_progress: ['DT-3'] }, {}), ['DT-2'])).toBeNull()
    expect(patchBoard(before, changes({ todo: ['DT-1', 'DT-7'], in_progress: ['DT-3'] }, {}), [])).toBeNull()
  })
})

describe('useBoardPatch', () => {
  const filters = { design_store: 'E2E-PATCH' }
  const key = boardKey(filters)
  const before = board([card({ name: 'DT-1' }), card({ name: 'DT-2', sku: 'MUG-ABC62' })])
  const answer: DesignBoardChanges = {
    columns: Object.fromEntries(DESIGN_COLUMNS.map((status) => [status, { count: status === 'todo' ? 1 : status === 'in_progress' ? 1 : 0, late: 0, late_lark: 0, names: status === 'todo' ? ['DT-1'] : status === 'in_progress' ? ['DT-2'] : [] }])) as DesignBoardChanges['columns'],
    cards: { 'DT-2': card({ name: 'DT-2', sku: 'MUG-ABC62', status: 'in_progress' }) },
  }
  const posts = vi.fn()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <FrappeContext.Provider value={{ call: { get: vi.fn(() => new Promise(() => undefined)), post: posts } } as never}>{children}</FrappeContext.Provider>
  )
  async function open() {
    const view = renderHook(
      () => ({
        board: useFrappeGetCall<{ message: DesignBoardColumns }>('vet_design_board.screens.design_board.board', { filters: JSON.stringify(filters) }, key),
        patch: useBoardPatch(filters),
        move: useOptimisticMove(filters),
        swr: useSWRConfig(),
      }),
      { wrapper },
    )
    await act(() => view.result.current.swr.mutate(key, { message: before }, { revalidate: false }))
    return view
  }
  const namesIn = (data: unknown, status: DesignColumnStatus) => (data as { message: DesignBoardColumns } | undefined)?.message.columns[status].cards.map((entry) => entry.name)
  afterEach(() => posts.mockReset())

  it('asks `changed` for the moved tasks only and writes the answer into the board on screen', async () => {
    posts.mockResolvedValue({ message: answer })
    const { result } = await open()
    let patched: string | undefined
    await act(async () => {
      patched = await result.current.patch(['DT-2'])
    })
    expect(patched).toBe('patched')
    expect(posts).toHaveBeenCalledWith('vet_design_board.screens.design_board.changed', { filters: JSON.stringify(filters), names: '["DT-2"]' })
    expect(namesIn(result.current.board.data, 'in_progress')).toEqual(['DT-2'])
    expect(namesIn(result.current.board.data, 'todo')).toEqual(['DT-1'])
  })

  it('patches nothing while a move of the person is on its way, which reads the board itself', async () => {
    posts.mockResolvedValue({ message: answer })
    const { result } = await open()
    let finish: () => void = () => undefined
    let moving: Promise<unknown> = Promise.resolve()
    act(() => {
      moving = result.current.move('DT-1', 'in_progress', () => new Promise<void>((resolve) => (finish = resolve)))
    })
    let patched: string | undefined
    await act(async () => {
      patched = await result.current.patch(['DT-2'])
    })
    expect(patched).toBe('skip')
    expect(posts).not.toHaveBeenCalled()
    await act(async () => {
      finish()
      await moving
    })
  })

  it('drops an older answer that comes back after a newer patch was asked', async () => {
    let first: (value: unknown) => void = () => undefined
    posts.mockReturnValueOnce(new Promise((resolve) => (first = resolve))).mockResolvedValueOnce({ message: answer })
    const { result } = await open()
    let older: Promise<string> = Promise.resolve('patched')
    act(() => {
      older = result.current.patch(['DT-1'])
    })
    await act(async () => {
      await result.current.patch(['DT-2'])
      first({ message: answer })
    })
    expect(await older).toBe('fallback')
  })

  it('drops an answer asked before a move that came and went meanwhile: the move read the whole board after it', async () => {
    let first: (value: unknown) => void = () => undefined
    posts.mockReturnValueOnce(new Promise((resolve) => (first = resolve)))
    const { result } = await open()
    let patching: Promise<string> = Promise.resolve('patched')
    act(() => {
      patching = result.current.patch(['DT-2'])
    })
    await act(async () => {
      await result.current.move('DT-1', 'in_progress', () => Promise.resolve())
      first({ message: answer })
    })
    expect(await patching).toBe('skip')
    expect(namesIn(result.current.board.data, 'in_progress')).not.toContain('DT-2')
  })
})

describe('useDesignGrid', () => {
  const GRID = 'vet_design_board.screens.design_board.grid'
  const get = vi.fn()
  const post = vi.fn()
  const wrapper = ({ children }: { children: ReactNode }) => <FrappeContext.Provider value={{ call: { get, post } } as never}>{children}</FrappeContext.Provider>
  const totals = (total: number, groups: unknown = null) => ({ message: { total, sums: { rounds_count: 0, points: 0 }, groups } })
  /** The page a read of `total` rows answers for `args`, rows named by their place. */
  const answer = (total: number) => (_method: string, args: { start: number; page_length: number }) =>
    Promise.resolve({ message: { rows: Array.from({ length: Math.max(0, Math.min(args.page_length, total - args.start)) }, (_, at) => row({ name: `DT-${args.start + at}` })), total } })
  afterEach(() => {
    get.mockReset()
    post.mockReset()
  })

  it('asks the first page of rows beside the totals, not after them, then a page at a time, one page at a time for a group', async () => {
    let answerTotals: (value: unknown) => void = () => undefined
    get.mockReturnValue(new Promise((resolve) => (answerTotals = resolve)))
    post.mockImplementation(answer(250))
    const { result } = renderHook(() => useDesignGrid({ design_store: 'PAGES' }, 'status asc', '', true), { wrapper })
    expect(result.current.totals).toBeNull()
    // The totals have not answered, and the first page is there.
    await waitFor(() => expect(result.current.rows['']?.length).toBe(100))
    expect(result.current.totals).toBeNull()
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith(GRID, { filters: '{"design_store":"PAGES"}', group: '', sort: 'status asc', key: '', start: 0, page_length: 100 })
    await act(async () => answerTotals(totals(250)))
    await waitFor(() => expect(result.current.totals?.total).toBe(250))
    expect(get).toHaveBeenCalledWith(GRID, { filters: '{"design_store":"PAGES"}', group: '', page_length: 0 })
    // Two asks in one breath read one page.
    act(() => {
      result.current.more('')
      result.current.more('')
    })
    await waitFor(() => expect(result.current.rows['']?.length).toBe(200))
    expect(post).toHaveBeenCalledTimes(2)
    expect(post).toHaveBeenLastCalledWith(GRID, expect.objectContaining({ start: 100 }))
    expect(result.current.rows['']?.map((one) => one.name).slice(99, 101)).toEqual(['DT-99', 'DT-100'])
    expect(result.current.loading.size).toBe(0)
  })

  it('keeps the rows of each group apart, and starts the rows over for another sort but not the totals', async () => {
    get.mockResolvedValue(totals(3, [{ key: 'todo', label: null, count: 2, points: 0 }, { key: 'done', label: null, count: 1, points: 0 }]))
    post.mockImplementation(answer(2))
    const { result, rerender } = renderHook(({ sort }: { sort: string }) => useDesignGrid({ design_store: 'GROUPS' }, sort, 'status', true), { wrapper, initialProps: { sort: '' } })
    await waitFor(() => expect(result.current.totals?.groups).toHaveLength(2))
    await act(async () => {
      result.current.more('todo')
      result.current.more('done')
    })
    await waitFor(() => expect(Object.keys(result.current.rows).sort()).toEqual(['done', 'todo']))
    expect(post).toHaveBeenCalledWith(GRID, expect.objectContaining({ key: 'done', group: 'status', start: 0 }))
    const asked = get.mock.calls.length
    rerender({ sort: 'sku desc' })
    expect(result.current.rows).toEqual({})
    expect(result.current.totals?.total).toBe(3)
    expect(get).toHaveBeenCalledTimes(asked)
  })

  it('reads again, as they were, the rows read so far, when asked to reload', async () => {
    get.mockResolvedValue(totals(130))
    post.mockImplementation(answer(130))
    const { result } = renderHook(() => useDesignGrid({ design_store: 'RELOAD' }, '', '', true), { wrapper })
    await waitFor(() => expect(result.current.totals?.total).toBe(130))
    await waitFor(() => expect(result.current.rows['']?.length).toBe(100))
    post.mockClear()
    const before = result.current.rows
    act(() => result.current.reload())
    await waitFor(() => expect(result.current.rows).not.toBe(before))
    expect(post).toHaveBeenCalledWith(GRID, expect.objectContaining({ start: 0, page_length: 100 }))
    expect(result.current.rows['']).toHaveLength(100)
  })

  it('stops reading a group when a page comes back short, and reads the totals again when its count is not theirs', async () => {
    // The totals said 250 rows; the server has 120 (its rows were deleted since): the second page is short and ends the group.
    get.mockResolvedValue(totals(250))
    post.mockImplementation(answer(120))
    const { result } = renderHook(() => useDesignGrid({ design_store: 'SHORT' }, '', '', true), { wrapper })
    await waitFor(() => expect(result.current.totals?.total).toBe(250))
    await waitFor(() => expect(result.current.rows['']?.length).toBe(100))
    expect(result.current.done.has('')).toBe(false)
    act(() => result.current.more(''))
    await waitFor(() => expect(result.current.rows['']?.length).toBe(120))
    expect(result.current.done.has('')).toBe(true)
    // The counts differ (120 and 250): the totals are read again, once for each page that says so.
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(1))
    post.mockClear()
    act(() => result.current.more(''))
    expect(post).not.toHaveBeenCalled()
    // A page with no rows at all ends a group too, and is not asked for again.
    get.mockResolvedValue(totals(5))
    post.mockResolvedValue({ message: { rows: [], total: 5 } })
    const empty = renderHook(() => useDesignGrid({ design_store: 'EMPTY' }, '', '', true), { wrapper })
    await waitFor(() => expect(empty.result.current.totals?.total).toBe(5))
    await waitFor(() => expect(empty.result.current.done.has('')).toBe(true))
    act(() => empty.result.current.more(''))
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('drops the page of a read that came back after the filters changed, and a page that no longer starts where the rows end', async () => {
    get.mockResolvedValue(totals(300))
    let slow: (value: unknown) => void = () => undefined
    post.mockImplementationOnce(() => new Promise((resolve) => (slow = resolve))).mockImplementation(answer(300))
    const { result, rerender } = renderHook(({ store }: { store: string }) => useDesignGrid({ design_store: store }, '', '', true), { wrapper, initialProps: { store: 'OLD' } })
    await waitFor(() => expect(result.current.totals?.total).toBe(300))
    rerender({ store: 'NEW' })
    await waitFor(() => expect(result.current.totals?.total).toBe(300))
    await waitFor(() => expect(result.current.rows['']?.length).toBe(100))
    await act(async () => {
      slow({ message: { rows: [row({ name: 'OLD-1' })], total: 300 } })
    })
    // Only the new read's rows are there, and the old answer did not touch the failures or the busy marks of the new one.
    expect(result.current.rows['']?.map((one) => one.name)).not.toContain('OLD-1')
    expect(result.current.rows['']).toHaveLength(100)
    expect(result.current.loading.size).toBe(0)
  })

  it('does not hold a row twice when pages overlap', async () => {
    get.mockResolvedValue(totals(300))
    post.mockResolvedValueOnce({ message: { rows: Array.from({ length: 100 }, (_, at) => row({ name: `DT-${at}` })), total: 300 } })
    post.mockResolvedValueOnce({ message: { rows: Array.from({ length: 100 }, (_, at) => row({ name: `DT-${at + 95}` })), total: 300 } })
    const { result } = renderHook(() => useDesignGrid({ design_store: 'OVERLAP' }, '', '', true), { wrapper })
    await waitFor(() => expect(result.current.rows['']?.length).toBe(100))
    act(() => result.current.more(''))
    await waitFor(() => expect(result.current.rows['']?.length).toBe(195))
    expect(new Set(result.current.rows['']?.map((one) => one.name)).size).toBe(195)
  })

  it('says why the rows read again did not come, and reads them again once for a reload', async () => {
    get.mockResolvedValue(totals(130))
    post.mockImplementation(answer(130))
    const { result } = renderHook(() => useDesignGrid({ design_store: 'REREAD' }, '', '', true), { wrapper })
    await waitFor(() => expect(result.current.totals?.total).toBe(130))
    await waitFor(() => expect(result.current.rows['']?.length).toBe(100))
    post.mockClear()
    act(() => result.current.reload())
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(result.current.rows['']).toHaveLength(100))
    expect(post).toHaveBeenCalledTimes(1)
    post.mockRejectedValue({ httpStatus: 500 })
    act(() => result.current.reload())
    await waitFor(() => expect(result.current.failed['']?.kind).toBe('server'))
    expect(result.current.rows['']).toHaveLength(100)
  })

  it('reads the rows once more when a reread is asked while one is under way, which may predate the change asked for', async () => {
    get.mockResolvedValue(totals(130))
    post.mockImplementation(answer(130))
    const { result } = renderHook(() => useDesignGrid({ design_store: 'QUEUE' }, '', '', true), { wrapper })
    await waitFor(() => expect(result.current.rows['']?.length).toBe(100))
    await waitFor(() => expect(result.current.totals?.total).toBe(130))
    post.mockClear()
    let slow: (value: unknown) => void = () => undefined
    post.mockImplementationOnce(() => new Promise((resolve) => (slow = resolve)))
    act(() => result.current.reload())
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    act(() => result.current.reload())
    expect(post).toHaveBeenCalledTimes(1)
    await act(async () => slow({ message: { rows: Array.from({ length: 100 }, (_, at) => row({ name: `DT-${at}` })), total: 130 } }))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    expect(post).toHaveBeenLastCalledWith(GRID, expect.objectContaining({ start: 0, page_length: 100 }))
  })

  it('says a reread is answered only once a whole read that started after it came, and reads again a group it passed by while paging', async () => {
    get.mockResolvedValue(totals(300))
    post.mockImplementation(answer(300))
    const { result } = renderHook(() => useDesignGrid({ design_store: 'FRESH' }, '', '', true), { wrapper })
    await waitFor(() => expect(result.current.rows['']?.length).toBe(100))
    await waitFor(() => expect(result.current.totals?.total).toBe(300))
    expect(result.current.fresh).toBe(0)
    // A page is on its way when the reread is asked: the reread passes the group by, and is not answered yet.
    let slow: (value: unknown) => void = () => undefined
    post.mockImplementationOnce(() => new Promise((resolve) => (slow = resolve)))
    act(() => result.current.more(''))
    post.mockClear()
    act(() => result.current.reload())
    const asked = result.current.asked()
    expect(asked).toBeGreaterThan(0)
    await act(async () => undefined)
    expect(post).not.toHaveBeenCalled()
    expect(result.current.fresh).toBeLessThan(asked)
    // The page came: the group is read again, the page kept after the rows read again, and the reread answered.
    await act(async () => slow({ message: { rows: Array.from({ length: 100 }, (_, at) => row({ name: `DT-${100 + at}` })), total: 300 } }))
    await waitFor(() => expect(result.current.fresh).toBeGreaterThanOrEqual(asked))
    expect(post).toHaveBeenCalledWith(GRID, expect.objectContaining({ start: 0, page_length: 100 }))
    expect(result.current.rows['']).toHaveLength(200)
    expect(new Set(result.current.rows['']?.map((one) => one.name)).size).toBe(200)
  })

  it('reads the totals and the first page of other filters once each, whichever answers first', async () => {
    let answerTotals: (value: unknown) => void = () => undefined
    get.mockImplementation((_method: string, args: { filters: string }) => (args.filters.includes('BEFORE') ? Promise.resolve(totals(130)) : new Promise((resolve) => (answerTotals = resolve))))
    post.mockImplementation((method: string, args: { filters: string; start: number; page_length: number }) => answer(args.filters.includes('BEFORE') ? 130 : 50)(method, args))
    const { result, rerender } = renderHook(({ store }: { store: string }) => useDesignGrid({ design_store: store }, '', '', true), { wrapper, initialProps: { store: 'BEFORE' } })
    await waitFor(() => expect(result.current.totals?.total).toBe(130))
    await waitFor(() => expect(result.current.rows['']?.length).toBe(100))
    rerender({ store: 'AFTER' })
    // The page says 50 rows while the totals of the filters before say 130: that is no reason to read the totals again.
    await waitFor(() => expect(result.current.rows['']?.length).toBe(50))
    await act(async () => answerTotals(totals(50)))
    await waitFor(() => expect(result.current.totals?.total).toBe(50))
    const after = (mock: typeof get) => mock.mock.calls.filter(([, args]) => (args as { filters: string }).filters.includes('AFTER')).length
    expect(after(get)).toBe(1)
    expect(after(post)).toBe(1)
  })

  it('tells why a page did not come, and reads nothing while it is off', async () => {
    get.mockResolvedValue(totals(10))
    post.mockRejectedValue({ httpStatus: 500 })
    const { result } = renderHook(() => useDesignGrid({ design_store: 'FAILS' }, '', '', true), { wrapper })
    await waitFor(() => expect(result.current.failed['']?.kind).toBe('server'))
    expect(result.current.rows['']).toBeUndefined()
    get.mockClear()
    post.mockClear()
    renderHook(() => useDesignGrid({ design_store: 'OFF' }, '', '', false), { wrapper })
    expect(get).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
  })
})

describe('usePrefetchDesignTask', () => {
  const get = vi.fn()
  const wrapper = ({ children }: { children: ReactNode }) => <FrappeContext.Provider value={{ call: { get, post: vi.fn() } } as never}>{children}</FrappeContext.Provider>
  const TASK = 'vet_design_board.screens.design_board.task'
  afterEach(() => {
    // A sheet left mounted over a cached answer reads again a frame later, into the count of the next test.
    cleanup()
    get.mockReset()
    vi.useRealTimers()
  })

  it('puts the sheet where `useDesignTask` reads it, so that opening it shows the task with no wait', async () => {
    get.mockResolvedValue({ message: sheet() })
    const { result } = renderHook(() => usePrefetchDesignTask(), { wrapper })
    await act(async () => result.current('DT-READ-AHEAD'))
    expect(get).toHaveBeenCalledWith(TASK, { name: 'DT-READ-AHEAD' })
    const opened = renderHook(() => useDesignTask('DT-READ-AHEAD'), { wrapper })
    expect(opened.result.current.loading).toBe(false)
    expect(opened.result.current.data?.task.name).toBe(sheet().task.name)
    // The sheet still reads again, a frame after it opened: left on its way, that read would be counted by the next test.
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
    opened.unmount()
  })

  it('reads a task once when the pointer passes again before the first read is answered', async () => {
    let answer: (value: unknown) => void = () => {}
    get.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const { result } = renderHook(() => usePrefetchDesignTask(), { wrapper })
    act(() => {
      result.current('DT-TWICE')
      result.current('DT-TWICE')
    })
    act(() => result.current('DT-TWICE'))
    expect(get.mock.calls).toEqual([[TASK, { name: 'DT-TWICE' }]])
    await act(async () => answer({ message: sheet() }))
    act(() => result.current('DT-TWICE'))
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('reads a task once in 30 seconds, and again after, and tries again after a read that failed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    get.mockResolvedValue({ message: sheet() })
    const { result } = renderHook(() => usePrefetchDesignTask(), { wrapper })
    await act(async () => result.current('DT-FRESH'))
    await act(async () => result.current('DT-FRESH'))
    expect(get).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 31_000)
    await act(async () => result.current('DT-FRESH'))
    expect(get).toHaveBeenCalledTimes(2)
    get.mockRejectedValueOnce({ httpStatus: 500 })
    await act(async () => result.current('DT-FAILS'))
    await act(async () => result.current('DT-FAILS'))
    expect(get).toHaveBeenCalledTimes(4)
  })

  it('keeps the read the sheet started while a read ahead was on its way, when the read ahead fails', async () => {
    let fail: (reason: unknown) => void = () => {}
    get.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
    const { result } = renderHook(() => usePrefetchDesignTask(), { wrapper })
    act(() => result.current('DT-RACE'))
    get.mockResolvedValue({ message: sheet() })
    const opened = renderHook(() => useDesignTask('DT-RACE'), { wrapper })
    await waitFor(() => expect(opened.result.current.data?.task.name).toBe(sheet().task.name))
    await act(async () => fail({ httpStatus: 502 }))
    expect(opened.result.current.data?.task.name).toBe(sheet().task.name)
    expect(opened.result.current.error).toBeFalsy()
  })

  it('reads nothing where there is no connection to the server', async () => {
    const { result } = renderHook(() => usePrefetchDesignTask())
    await act(async () => result.current('DT-NO-CALL'))
    expect(get).not.toHaveBeenCalled()
  })
})

describe('claimEntry', () => {
  const CATEGORIES: DesignOrderCategory[] = [
    { name: 'CAT-NAME', category_name: 'Đổi tên', points: 1, difficulty: null },
    { name: 'CAT-PHOTO', category_name: 'Vẽ lại ảnh', points: 2, difficulty: null },
  ]
  const order = (extra: Partial<DesignTaskRow> = {}) => row({ work_type: 'order', category: null, category_name: null, claimable: true, ...extra })
  const chosen = options({ order_categories: CATEGORIES })
  it.each([
    ['the options are not read yet', order(), null, { way: 'wait' }],
    ['a video, whatever its category', row({ work_type: 'video', category: 'CAT-REEL' }), chosen, { way: 'direct' }],
    ['a category the Lead locked', order({ category: 'CAT-OLD', category_locked: true }), chosen, { way: 'direct', category: 'CAT-OLD' }],
    ['a category still offered', order({ category: 'CAT-NAME' }), chosen, { way: 'direct', category: 'CAT-NAME' }],
    ['no category, with some to pick', order(), chosen, { way: 'step' }],
    ['a category no longer offered, with others to pick', order({ category: 'CAT-OLD' }), chosen, { way: 'step' }],
    ['a category no longer offered, with none to pick', order({ category: 'CAT-OLD' }), options({ order_categories: [] }), { way: 'direct' }],
    ['no category, with none to pick', order(), options(), { way: 'direct' }],
  ] as const)('%s', (_case, task, given, entry) => {
    expect(claimEntry(task, given)).toEqual(entry)
  })
})

describe('the numbers in the menu', () => {
  const COUNTS = ['vet_design_board.screens.design_queue.menu_count', 'vet_design_board.screens.design_queue.claimable_count']
  const get = vi.fn()
  const post = vi.fn()
  const wrapper = ({ children }: { children: ReactNode }) => <FrappeContext.Provider value={{ call: { get, post } } as never}>{children}</FrappeContext.Provider>
  /** The menu as the shell reads it, beside the three moves that change who holds a task. */
  const open = () =>
    renderHook(
      () => ({
        mine: useQuery<number>(COUNTS[0]!, undefined).data,
        waiting: useQuery<number>(COUNTS[1]!, undefined).data,
        claim: useClaimDesignTask().run,
        unclaim: useUnclaimDesignTask().run,
        assign: useAssignDesignTask().run,
      }),
      { wrapper },
    )

  it('are read again once a task was claimed, given back or given to someone, and not after a refusal', async () => {
    let held = 3
    get.mockImplementation((method: string) => Promise.resolve({ message: method === COUNTS[0] ? held : 10 - held }))
    post.mockResolvedValue({ message: 'in_progress' })
    const { result } = open()
    await waitFor(() => expect([result.current.mine, result.current.waiting]).toEqual([3, 7]))

    held = 4
    await act(() => result.current.claim({ task: 'DT-1', seen_status: 'todo' }))
    await waitFor(() => expect([result.current.mine, result.current.waiting]).toEqual([4, 6]))
    held = 3
    await act(() => result.current.unclaim({ task: 'DT-1', seen_status: 'in_progress' }))
    await waitFor(() => expect([result.current.mine, result.current.waiting]).toEqual([3, 7]))
    held = 5
    await act(() => result.current.assign({ task: 'DT-1', designer: 'an@example.com', seen_status: 'todo' }))
    await waitFor(() => expect([result.current.mine, result.current.waiting]).toEqual([5, 5]))

    const reads = get.mock.calls.length
    post.mockRejectedValue({ httpStatus: 417 })
    await act(() => result.current.claim({ task: 'DT-1', seen_status: 'todo' }).catch(() => undefined))
    expect(get.mock.calls.length).toBe(reads)
  })
})
