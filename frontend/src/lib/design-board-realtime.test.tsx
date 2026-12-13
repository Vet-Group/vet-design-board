// @vitest-environment jsdom
import { render, renderHook } from '@testing-library/react'
import { FrappeContext } from 'frappe-react-sdk'
import { DEBOUNCE_MS, OPEN_RECORD_GAP_MS, SCREEN_GAP_MS } from '@vet/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DESIGN_TASK, DesignTaskBridge, useDesignTaskChanged, useDesignTaskMoves } from './design-board-realtime'

const heard = vi.hoisted(() => ({ gaps: [] as number[], events: [] as string[], reads: [] as (() => void)[] }))
vi.mock('@vet/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vet/ui')>()),
  useLimitedRead: (read: () => void, settle: number, gap: number) => {
    heard.gaps.push(settle, gap)
    heard.reads.push(read)
    return read
  },
  useAnnouncement: (event: string) => {
    heard.events.push(event)
  },
}))

afterEach(() => {
  heard.gaps = []
  heard.events = []
  heard.reads = []
})

describe('useDesignTaskChanged', () => {
  it('reads an open sheet again at most every 10 s by default', () => {
    renderHook(() => useDesignTaskChanged(() => undefined))
    expect(heard.events).toContain(DESIGN_TASK)
    expect(heard.gaps.slice(0, 2)).toEqual([DEBOUNCE_MS, OPEN_RECORD_GAP_MS])
  })

  it('reads the board again at most every 30 s when it asks for the screen gap', () => {
    renderHook(() => useDesignTaskChanged(() => undefined, SCREEN_GAP_MS))
    expect(heard.gaps.slice(0, 2)).toEqual([DEBOUNCE_MS, 30_000])
  })
})

describe('useDesignTaskMoves', () => {
  it('hands the board the names the socket announced since its last read, each once, and null for a change without one', () => {
    const listeners: ((data?: unknown) => void)[] = []
    const reconnects: (() => void)[] = []
    const socket = {
      on: (_event: string, listener: (data?: unknown) => void) => listeners.push(listener),
      off: vi.fn(),
      io: { on: (_event: string, listener: () => void) => reconnects.push(listener), off: vi.fn() },
    }
    render(
      <FrappeContext.Provider value={{ socket } as never}>
        <DesignTaskBridge />
      </FrappeContext.Provider>,
    )
    const moves: (string[] | null)[] = []
    renderHook(() => useDesignTaskMoves((names) => moves.push(names)))
    expect(heard.gaps.slice(-2)).toEqual([DEBOUNCE_MS, OPEN_RECORD_GAP_MS])
    const read = heard.reads.at(-1)!
    for (const data of [{ task: 'DT-1' }, { task: 'DT-2' }, { task: 'DT-1' }, { nothing: 1 }]) listeners.forEach((listener) => listener(data))
    read()
    read()
    // A socket that came back missed some moves: the next read is of everything, even with names heard since.
    listeners.forEach((listener) => listener({ task: 'DT-3' }))
    reconnects.forEach((listener) => listener())
    read()
    read()
    expect(moves).toEqual([['DT-1', 'DT-2'], null, null, null])
  })
})
