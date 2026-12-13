// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { DEBOUNCE_MS, OPEN_RECORD_GAP_MS, SCREEN_GAP_MS } from '@vet/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DESIGN_TASK, useDesignTaskChanged } from './design-board-realtime'

const heard = vi.hoisted(() => ({ gaps: [] as number[], events: [] as string[] }))
vi.mock('@vet/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vet/ui')>()),
  useLimitedRead: (read: () => void, settle: number, gap: number) => {
    heard.gaps.push(settle, gap)
    return read
  },
  useAnnouncement: (event: string) => {
    heard.events.push(event)
  },
}))

afterEach(() => {
  heard.gaps = []
  heard.events = []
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
