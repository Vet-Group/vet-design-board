import { useLayoutEffect, useState } from 'react'

/** A card's box on the screen, in pixels. */
export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** Short enough that a click never waits on it, long enough to follow with the eye. */
const FLIGHT_MS = 240
/** The strong ease-out curve for things entering or settling. */
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'
const FLIGHT = 'board-flip'

/** The translation that puts a card, now at `to`, back where it was at `from`. */
export const invert = (from: Box, to: Box): { x: number; y: number } => ({ x: from.left - to.left, y: from.top - to.top })

const onScreen = (box: Box): boolean => box.top < window.innerHeight && box.top + box.height > 0 && box.left < window.innerWidth && box.left + box.width > 0

/** Where each card of the board is now, by task; a card with no box (a hidden column) and the one being dragged are left out. */
export function measureCards(held: string | null): Map<string, Box> {
  const boxes = new Map<string, Box>()
  for (const card of document.querySelectorAll<HTMLElement>('[data-flip]')) {
    const { left, top, width, height } = card.getBoundingClientRect()
    if (width > 0 && height > 0 && card.dataset.flip !== held) boxes.set(card.dataset.flip!, { left, top, width, height })
  }
  return boxes
}

/**
 * FLIP: every card that was in `from` and now sits elsewhere starts at its old place and glides to the new one, by
 * `transform` alone. All boxes are read first and only then written, so the board lays out once. A flight still in the air
 * is cut off first, so a card measured mid-flight is measured where the board put it.
 */
export function playFlight(from: ReadonlyMap<string, Box>): void {
  if (!from.size) return
  const cards = [...document.querySelectorAll<HTMLElement>('[data-flip]')]
  if (typeof cards[0]?.animate !== 'function') return
  document.getAnimations().forEach((flight) => {
    if (flight.id === FLIGHT) flight.cancel()
  })
  const moves = cards.flatMap((card) => {
    const before = from.get(card.dataset.flip!)
    const { left, top, width, height } = card.getBoundingClientRect()
    if (!before || !width || !height) return []
    const after = { left, top, width, height }
    const { x, y } = invert(before, after)
    return (x || y) && (onScreen(before) || onScreen(after)) ? [{ card, x, y }] : []
  })
  for (const { card, x, y } of moves) {
    // Over the columns it crosses (their backgrounds are positioned), and under the sticky heads.
    card.animate([{ transform: `translate(${x}px, ${y}px)`, zIndex: 1 }, { transform: 'translate(0, 0)', zIndex: 1 }], { id: FLIGHT, duration: FLIGHT_MS, easing: EASE_OUT })
  }
}

/**
 * Makes the cards of the board glide to their new places whenever `key` (what card is in which column, in order) changes.
 * The old boxes are read while the screen still shows the old board, in the render that sees the new key; the flight
 * plays as the new board is laid out, before it is painted. `held` is the task being dragged: it does not fly.
 */
export function useCardFlight(key: string, held: string | null): void {
  // shortcut: the boxes are read during render, which is pure only while a render is not thrown away and redone after the DOM changed;
  // a concurrent render that is restarted after a commit would read boxes already moved. Fine for this board's synchronous updates;
  // move the read into a ref refreshed in a layout effect if the board's updates ever run in a transition or behind Suspense.
  const [placed, setPlaced] = useState(() => ({ key, from: new Map<string, Box>() as ReadonlyMap<string, Box> }))
  if (placed.key !== key) setPlaced({ key, from: measureCards(held) })
  useLayoutEffect(() => playFlight(placed.from), [placed])
}
