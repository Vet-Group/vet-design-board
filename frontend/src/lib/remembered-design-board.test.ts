// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { presetFor, readPresetChoice, writePresetChoice } from './remembered-design-board'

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

describe('remembered choice', () => {
  it('opens the view of the role until the person chooses all, and keeps that per person', () => {
    expect(readPresetChoice('a@example.test')).toBe('preset')
    writePresetChoice('a@example.test', 'all')
    expect(readPresetChoice('a@example.test')).toBe('all')
    expect(readPresetChoice('b@example.test')).toBe('preset')
    writePresetChoice('a@example.test', 'preset')
    expect(window.localStorage.getItem('vet.design.board.preset:a@example.test')).toBeNull()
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
