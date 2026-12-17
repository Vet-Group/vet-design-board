import { useEffect, useLayoutEffect, useRef, useState, type RefCallback, type RefObject } from 'react'

/*
 * Motion of the filter bar. The board's motion always plays, whatever the person's `prefers-reduced-motion`: the theme of
 * `@vet/ui` zeroes every CSS animation and transition under it, and only the Web Animations API (and a tween of our own)
 * is left out of that rule. So everything that must move is played here; CSS is kept for colour and border states.
 */

export const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'
const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)'
export const POPOVER_MS = 160
export const CHIP_ENTER_MS = 140
export const CHIP_EXIT_MS = 100
const SHIFT_MS = 140
const COUNT_MS = 240
/** A saved view sets many chips at once: only the first few are staggered, so the last one never waits long. */
const STAGGER_MS = 20
const STAGGER_STEPS = 5

/** Plays a keyframe animation where the browser has the API (jsdom has not), leaving the end state in force. */
function play(element: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): Animation | null {
  return typeof element.animate === 'function' ? element.animate(keyframes, { fill: 'backwards', ...options }) : null
}

/**
 * A callback ref for the content of a popover: it fades and rises in, 160 ms, from the side of its trigger. The exit is
 * instant (Radix cannot wait for this API's end), which is the faster of the two as an exit should be.
 */
export const popoverEnter: RefCallback<HTMLElement> = (element) => {
  if (element) play(element, [{ opacity: 0, transform: 'translateY(-4px) scale(0.98)' }, { opacity: 1, transform: 'none' }], { duration: POPOVER_MS, easing: EASE_OUT })
}
/** The style that makes the enter grow from the trigger, where Radix puts the anchor. */
export const POPOVER_ORIGIN = { transformOrigin: 'var(--radix-popover-content-transform-origin)' } as const

/** A section that opens inside a panel: no height animation, only a short fade and a rise. */
export const revealEnter: RefCallback<HTMLElement> = (element) => {
  if (element) play(element, [{ opacity: 0, transform: 'translateY(-2px)' }, { opacity: 1, transform: 'none' }], { duration: CHIP_ENTER_MS, easing: EASE_OUT })
}

/** A chip arrives: it scales up from just under its size, a step later than the one before it. */
export function chipEnter(element: HTMLElement, step: number): void {
  play(element, [{ opacity: 0, transform: 'translateY(-2px) scale(0.94)' }, { opacity: 1, transform: 'none' }], { duration: CHIP_ENTER_MS, easing: EASE_OUT, delay: Math.min(step, STAGGER_STEPS) * STAGGER_MS })
}

/** A chip leaves in 100 ms, 70 % of its enter, then `done` removes it; at once where there is nothing to play. Returns what stops it: the chip stays as it was and `done` does not run. */
export function chipExit(element: HTMLElement, done: () => void): () => void {
  const animation = play(element, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.96)' }], { duration: CHIP_EXIT_MS, easing: EASE_IN, fill: 'forwards' })
  if (!animation) {
    done()
    return () => undefined
  }
  animation.onfinish = done
  return () => {
    animation.onfinish = null
    animation.cancel()
  }
}

/** The label of the date control slides 8 px the way the period went (back from the left, forward from the right) while it fades in. */
export function slideLabel(element: HTMLElement, direction: -1 | 1): void {
  element.getAnimations?.().forEach((animation) => animation.cancel())
  play(element, [{ opacity: 0, transform: `translateX(${direction * 8}px)` }, { opacity: 1, transform: 'none' }], { duration: SHIFT_MS, easing: EASE_OUT })
}

/**
 * The chips that stayed when another came or went glide to their new place (First, Last, Invert, Play). Needs `data-chip` on each
 * chip, keyed by name; it measures before each render's paint, so it follows any change of the list.
 */
export function useChipFlip(list: RefObject<HTMLElement | null>, keys: readonly string[]): void {
  const boxes = useRef(new Map<string, number>())
  const seen = useRef<ReadonlySet<string> | null>(null)
  const joined = keys.join('\n')
  useLayoutEffect(() => {
    const element = list.current
    if (!element) return
    const now = new Map<string, number>()
    const known = seen.current
    let arrived = 0
    element.querySelectorAll<HTMLElement>('[data-chip]').forEach((chip) => {
      const key = chip.dataset.chip ?? ''
      const left = chip.getBoundingClientRect().left
      now.set(key, left)
      const before = boxes.current.get(key)
      if (before !== undefined && before !== left) play(chip, [{ transform: `translateX(${before - left}px)` }, { transform: 'none' }], { duration: SHIFT_MS, easing: EASE_OUT })
      // The first paint is no arrival: only a chip that came after it moves in.
      else if (known && !known.has(key)) chipEnter(chip, arrived++)
    })
    boxes.current = now
    seen.current = new Set(now.keys())
    // `joined` is the list's identity: a render that changed no chip has nothing to measure.
  }, [list, joined])
}

/**
 * A number that counts to its new value, 240 ms ease-out (cubic), from the value it shows at that moment: a new value mid-way
 * restarts from there. The first value, and one that comes from or goes to nothing, show at once.
 */
export function useCountTo(value: number | null): number | null {
  const [shown, setShown] = useState(value)
  const [asked, setAsked] = useState(value)
  const latest = useRef(shown)
  const tweens = typeof requestAnimationFrame === 'function'
  // Not an effect: the new number is in the render that carries it, so no frame shows it before the count starts.
  if (value !== asked) {
    setAsked(value)
    if (value === null || shown === null || !tweens) setShown(value)
  }
  useEffect(() => {
    latest.current = shown
  })
  useEffect(() => {
    const from = latest.current
    if (value === null || from === null || from === value || !tweens) return undefined
    const start = performance.now()
    let frame = 0
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / COUNT_MS)
      setShown(t === 1 ? value : Math.round(from + (value - from) * (1 - (1 - t) ** 3)))
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
    // Starts when the asked number changes; `shown` is read through `latest`, as it is moving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  return shown
}
