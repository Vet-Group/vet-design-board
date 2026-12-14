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
  beforeEach(() => {
    animate.mockReset()
    Element.prototype.animate = animate as unknown as Element['animate']
    Element.prototype.getAnimations = () => []
    // A card sits 200px per column to the right and 60px per place down.
    box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const column = Number(this.parentElement?.dataset.column)
      return { left: column * 200, top: [...(this.parentElement?.children ?? [])].indexOf(this) * 60, width: 100, height: 50 } as DOMRect
    })
  })
  afterEach(() => {
    cleanup()
    box.mockRestore()
    Reflect.deleteProperty(Element.prototype, 'animate')
    Reflect.deleteProperty(Element.prototype, 'getAnimations')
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

  it('leaves alone a card that did not move, a card new to the board, and the card being dragged', () => {
    const view = render(<Columns left={['a', 'b']} right={[]} />)
    view.rerender(<Columns left={['a', 'b', 'c']} right={[]} />)
    expect(animate).not.toHaveBeenCalled()
    view.rerender(<Columns left={['a', 'c']} right={['b']} held="b" />)
    const names = flown().map((card) => card.dataset.flip)
    expect(names).not.toContain('b')
    expect(names).toEqual(['c'])
  })

  it('cuts off a flight still in the air before it measures the cards', () => {
    const cancel = vi.fn()
    Element.prototype.getAnimations = () => [{ id: 'board-flip', cancel } as unknown as Animation, { id: 'other', cancel: vi.fn() } as unknown as Animation]
    const view = render(<Columns left={['a']} right={[]} />)
    view.rerender(<Columns left={[]} right={['a']} />)
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('glides even when the person asked for less motion', () => {
    const viewport = window.matchMedia
    vi.stubGlobal('matchMedia', (query: string) => ({ ...viewport?.(query), matches: query.includes('prefers-reduced-motion'), media: query }))
    const view = render(<Columns left={['a']} right={[]} />)
    view.rerender(<Columns left={[]} right={['a']} />)
    expect(animate).toHaveBeenCalledTimes(1)
  })
})
