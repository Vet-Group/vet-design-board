// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BOARD_PRESETS, presetFor, readPresetChoice, writePresetChoice } from './remembered-design-board'

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe('presetFor', () => {
  it('picks the view of the first matching role: Creative Lead, Designer, then Seller or Customer Support', () => {
    expect(presetFor(['VET Seller', 'VET Designer', 'VET Creative Lead'])).toBe('review')
    expect(presetFor(['VET Seller', 'VET Designer'])).toBe('mine')
    expect(presetFor(['VET Seller'])).toBe('requested')
    expect(presetFor(['VET CS'])).toBe('requested')
    expect(presetFor(['VET HR'])).toBe('requested')
    expect(presetFor(['VET Staff'])).toBe('requested')
    expect(presetFor(['VET Staff', 'VET Designer'])).toBe('mine')
    expect(presetFor(['VET Warehouse', 'System Manager'])).toBeNull()
  })
})

describe('presetFor on a screen', () => {
  const OPEN_QUEUE = { lead: 'review', designer: 'queue', requester: 'requested' } as const
  const ORDERS = { lead: null, designer: 'queue', requester: null } as const

  it('is the board\'s own table unless a screen gives another', () => {
    expect(presetFor(['VET Creative Lead'], BOARD_PRESETS)).toBe('review')
    expect(presetFor(['VET Designer'], BOARD_PRESETS)).toBe('mine')
  })

  it('gives the Lead no view where nothing is reviewed, and hands a Lead who is also a Designer over to the Designer view', () => {
    expect(presetFor(['VET Creative Lead'], ORDERS)).toBeNull()
    expect(presetFor(['VET Creative Lead', 'VET Staff'], ORDERS)).toBeNull()
    expect(presetFor(['VET Creative Lead', 'VET Designer'], ORDERS)).toBe('queue')
    expect(presetFor(['VET Creative Lead', 'VET Designer'], OPEN_QUEUE)).toBe('review')
    expect(presetFor(['VET Creative Lead'], OPEN_QUEUE)).toBe('review')
  })

  it('gives the requesters no view where the tasks are not theirs to ask for', () => {
    for (const role of ['VET Seller', 'VET CS', 'VET HR', 'VET Staff']) expect(presetFor([role], ORDERS)).toBeNull()
    expect(presetFor(['VET Seller'], OPEN_QUEUE)).toBe('requested')
  })

  it('gives a Designer the open queue where the work nobody holds is claimed, and keeps the other roles', () => {
    expect(presetFor(['VET Designer', 'VET Staff'], ORDERS)).toBe('queue')
    expect(presetFor(['VET Designer'], OPEN_QUEUE)).toBe('queue')
    expect(presetFor(['VET Warehouse'], ORDERS)).toBeNull()
  })
})

describe('remembered choice', () => {
  it('opens the view of the role until the person chooses all, and keeps that per person', () => {
    expect(readPresetChoice('a@example.test')).toBe('preset')
    writePresetChoice('a@example.test', 'all')
    expect(readPresetChoice('a@example.test')).toBe('all')
    expect(readPresetChoice('b@example.test')).toBe('preset')
    writePresetChoice('a@example.test', 'preset')
    expect(window.localStorage.getItem('vet.design.board.preset:a@example.test')).toBeNull()
  })

  it('keeps one choice per screen, and the board\'s own under the key it always had', () => {
    writePresetChoice('a@example.test', 'all', 'order')
    expect(readPresetChoice('a@example.test', 'order')).toBe('all')
    expect(readPresetChoice('a@example.test', 'video')).toBe('preset')
    expect(readPresetChoice('a@example.test')).toBe('preset')
    expect(window.localStorage.getItem('vet.design.board.preset:a@example.test:order')).toBe('all')
    writePresetChoice('a@example.test', 'all')
    expect(window.localStorage.getItem('vet.design.board.preset:a@example.test')).toBe('all')
    writePresetChoice('a@example.test', 'preset', 'order')
    expect(readPresetChoice('a@example.test', 'order')).toBe('preset')
    expect(readPresetChoice('a@example.test')).toBe('all')
  })

  it('takes the choice made on the board before the screens had their own on the first read of a screen, and keeps it as its own', () => {
    writePresetChoice('a@example.test', 'all')
    expect(readPresetChoice('a@example.test', 'video')).toBe('all')
    expect(window.localStorage.getItem('vet.design.board.preset:a@example.test:video')).toBe('all')
    // Turned back on there, it stays on: the board's choice is not taken again.
    writePresetChoice('a@example.test', 'preset', 'video')
    expect(readPresetChoice('a@example.test', 'video')).toBe('preset')
    // A person who never chose on the board starts on the view of their role.
    expect(readPresetChoice('b@example.test', 'video')).toBe('preset')
  })

  it('does not throw when the browser blocks storage', () => {
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(blocked)

    expect(readPresetChoice('a@example.test')).toBe('preset')
    expect(() => writePresetChoice('a@example.test', 'all')).not.toThrow()
    expect(() => writePresetChoice('a@example.test', 'preset')).not.toThrow()
  })
})
