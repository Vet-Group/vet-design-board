// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invert, useCardFlight } from './board-flip'

/** Two columns of cards; `held` is the task being dragged. */
function Columns({ left, right, held = null }: { left: string[]; right: string[]; held?: string | null }) {
  useCardFlight(`${left.join(',')};${right.join(',')}`, held)
  return (
    <>
      {[left, right].map((names, column) => (
        <ul key={column} data-column={column}>
          {names.map((name) => (
            <li key={name} data-flip={name} />
          ))}
        </ul>
      ))}
    </>
  )
}

describe('invert', () => {
  it('is the translation from the new box back to the old one', () => {
    expect(invert({ left: 10, top: 20, width: 100, height: 50 }, { left: 210, top: 70, width: 100, height: 50 })).toEqual({ x: -200, y: -50 })
    expect(invert({ left: 5, top: 5, width: 1, height: 1 }, { left: 5, top: 5, width: 1, height: 1 })).toEqual({ x: 0, y: 0 })
  })
})

describe('useCardFlight', () => {
  const animate = vi.fn<(keyframes: { transform: string }[], options: KeyframeAnimationOptions) => void>()
  const flown = (): HTMLElement[] => animate.mock.instances as unknown as HTMLElement[]
  let box: ReturnType<typeof vi.spyOn>
  /** What happened, in order: a box read (`measure`) or a flight cut off (`cancel`). */
  let calls: string[]
  /** The column with no box at all (a hidden tab on a phone, a folded away column). */
  let hidden: number | null
  beforeEach(() => {
    animate.mockReset()
    calls = []
    hidden = null
    Element.prototype.animate = animate as unknown as Element['animate']
    document.getAnimations = () => []
    // A card sits 200px per column to the right and 60px per place down.
    box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      calls.push('measure')
      const column = Number(this.parentElement?.dataset.column)
      const size = column === hidden ? { width: 0, height: 0 } : { width: 100, height: 50 }
      return { left: column * 200, top: [...(this.parentElement?.children ?? [])].indexOf(this) * 60, ...size } as DOMRect
    })
  })
  afterEach(() => {
    cleanup()
    box.mockRestore()
    Reflect.deleteProperty(Element.prototype, 'animate')
    Reflect.deleteProperty(document, 'getAnimations')
    vi.unstubAllGlobals()
  })

  it('starts a card that changed column at its old place and glides it to the new one, by transform alone', () => {
    const view = render(<Columns left={['a', 'b']} right={[]} />)
    expect(animate).not.toHaveBeenCalled()
    view.rerender(<Columns left={['b']} right={['a']} />)
    // `a` went right, so it starts 200px to the left; `b` slid up, so it starts 60px lower.
    const flights = new Map(flown().map((card, at) => [card.dataset.flip, animate.mock.calls[at]!] as const))
    expect([...flights.keys()].sort()).toEqual(['a', 'b'])
    const [keyframes, options] = flights.get('a')!
    expect(keyframes.map((frame) => frame.transform)).toEqual(['translate(-200px, 0px)', 'translate(0, 0)'])
    expect(flights.get('b')![0][0]!.transform).toBe('translate(0px, 60px)')
    expect(options.duration).toBeGreaterThanOrEqual(200)
    expect(options.duration).toBeLessThanOrEqual(280)
    expect(options.easing).toContain('cubic-bezier')
  })

  it('flies a copy of a card that leaves a scrolling column, over the page, and keeps the real one hidden meanwhile', () => {
    const finishers: Record<string, () => void> = {}
    animate.mockImplementation(() => ({ addEventListener: (event: string, done: () => void) => void (finishers[event] = done) }) as never)
    const view = render(<Columns left={['a']} right={[]} />)
    for (const list of document.querySelectorAll('ul')) list.setAttribute('data-column-scroll', '')
    view.rerender(<Columns left={[]} right={['a']} />)
    const ghost = document.body.querySelector<HTMLElement>(':scope > [data-flip-ghost="a"]')
    expect(ghost?.style.position).toBe('fixed')
    expect(ghost?.hasAttribute('data-flip')).toBe(false)
    const [copy, real] = flown()
    expect(copy).toBe(ghost)
    expect(real?.dataset.flip).toBe('a')
    expect(animate.mock.calls[1]![0].map((frame) => (frame as unknown as { visibility: string }).visibility)).toEqual(['hidden', 'hidden'])
    // The copy goes when its flight ends or is cut off.
    finishers.finish?.()
    expect(document.body.querySelector('[data-flip-ghost]')).toBeNull()
  })

  it('leaves alone a card that did not move, a card new to the board, and the card being dragged', () => {
    const view = render(<Columns left={['a', 'b']} right={[]} />)
    view.rerender(<Columns left={['a', 'b', 'c']} right={[]} />)
    expect(animate).not.toHaveBeenCalled()
    view.rerender(<Columns left={['a', 'c']} right={['b']} held="b" />)
    const names = flown().map((card) => card.dataset.flip)
    expect(names).not.toContain('b')
    expect(names).toEqual(['c'])
  })

  it('cuts off a flight still in the air, and only ours, before it measures the cards where they rest', () => {
    const cancel = vi.fn(() => calls.push('cancel'))
    const other = vi.fn()
    document.getAnimations = () => [{ id: 'board-flip', cancel } as unknown as Animation, { id: 'other', cancel: other } as unknown as Animation]
    const view = render(<Columns left={['a']} right={[]} />)
    expect(calls).toEqual([])
    view.rerender(<Columns left={[]} right={['a']} />)
    // The old box is read while the old board is on screen; the flight is cut off; only then the new box is read.
    expect(calls).toEqual(['measure', 'cancel', 'measure'])
    expect(other).not.toHaveBeenCalled()
  })

  describe('on a screen 50px wide and 30px high', () => {
    beforeEach(() => {
      vi.stubGlobal('innerWidth', 50)
      vi.stubGlobal('innerHeight', 30)
    })

    it('skips a card that moves between two places, both off the screen', () => {
      const view = render(<Columns left={['a', 'b', 'c']} right={[]} />)
      // `b` and `c` swap the places at 60px and 120px down: neither is on screen.
      view.rerender(<Columns left={['a', 'c', 'b']} right={[]} />)
      expect(animate).not.toHaveBeenCalled()
    })

    it('glides a card that leaves or reaches the screen', () => {
      const view = render(<Columns left={['a', 'b']} right={[]} />)
      view.rerender(<Columns left={['b', 'a']} right={[]} />)
      expect(flown().map((card) => card.dataset.flip).sort()).toEqual(['a', 'b'])
    })
  })

  it('does not glide a card into or out of a column with no box (a hidden tab)', () => {
    hidden = 1
    const view = render(<Columns left={['a']} right={['b']} />)
    view.rerender(<Columns left={['b']} right={['a']} />)
    expect(animate).not.toHaveBeenCalled()
  })

  it('survives the board unmounting mid-flight', () => {
    const oops = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const view = render(<Columns left={['a']} right={[]} />)
    view.rerender(<Columns left={[]} right={['a']} />)
    expect(animate).toHaveBeenCalledTimes(1)
    expect(() => view.unmount()).not.toThrow()
    oops.mockRestore()
  })

  it('glides even when the person asked for less motion', () => {
    const viewport = window.matchMedia
    vi.stubGlobal('matchMedia', (query: string) => ({ ...viewport?.(query), matches: query.includes('prefers-reduced-motion'), media: query }))
    const view = render(<Columns left={['a']} right={[]} />)
    view.rerender(<Columns left={[]} right={['a']} />)
    expect(animate).toHaveBeenCalledTimes(1)
  })
})
