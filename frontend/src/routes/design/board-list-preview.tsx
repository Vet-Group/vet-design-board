import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useMediaQuery } from '@vet/ui'

/** How long a pointer or the focus rests on the cell before the picture shows, so moving over the list shows nothing. */
export const PREVIEW_DELAY_MS = 300
const WIDTH = 288
const HEIGHT = 216 // the 4:3 frame of the cover
const GAP = 8

/** Where the preview sits, in the window: under the cell, or over it when there is no room under, never on it. */
function place(cell: DOMRect): { left: number; top: number } {
  const left = Math.min(Math.max(GAP, cell.left), Math.max(GAP, window.innerWidth - WIDTH - GAP))
  const below = cell.bottom + GAP
  const top = below + HEIGHT + GAP <= window.innerHeight ? below : Math.max(GAP, cell.top - HEIGHT - GAP)
  return { left, top }
}

/**
 * The SKU cell of a row of the list: after a short rest of the pointer or the focus on it, the task's cover large beside
 * the row, so a lead can look at the design without leaving the list. Only a row with a cover, and not where the pointer
 * is a finger (it would only get in the way). The row opens the task itself, so the picture is for the eye alone
 * (`aria-hidden`); it hides on leave, on blur and on Escape, and it fades in only for a person who accepts motion.
 */
export function ListCoverPreview({ cover, children }: { cover: string | null; children: ReactNode }) {
  const touch = useMediaQuery('(pointer: coarse)')
  const cell = useRef<HTMLSpanElement>(null)
  const timer = useRef<number>(0)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const active = Boolean(cover) && !touch && !failed

  const hide = () => {
    window.clearTimeout(timer.current)
    setAt(null)
  }
  const arm = () => {
    if (!active || !cell.current) return
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => cell.current && setAt(place(cell.current.getBoundingClientRect())), PREVIEW_DELAY_MS)
  }
  useEffect(() => hide, [])
  useEffect(() => {
    if (!at) return
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && hide()
    // The picture is fixed in the window: a scroll would leave it behind its row.
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', hide, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', hide, true)
    }
  }, [at])

  return (
    <span
      ref={cell}
      className="flex min-w-0 items-center gap-2"
      onPointerEnter={(event) => event.pointerType === 'mouse' && arm()}
      onPointerLeave={hide}
      // A click focuses too, and the sheet it opens gives the focus back: only a focus the keyboard made shows the picture.
      onFocus={(event) => event.target.matches(':focus-visible') && arm()}
      onClick={hide}
      onBlur={hide}
    >
      {children}
      {at && cover
        ? createPortal(
            <span
              aria-hidden
              style={{ left: at.left, top: at.top, width: WIDTH }}
              className="pointer-events-none fixed z-40 overflow-hidden rounded-card border border-line bg-surface p-1 shadow-pop animate-fade-in"
            >
              <img
                src={cover}
                alt=""
                width={640}
                height={480}
                referrerPolicy="no-referrer"
                // A cover that fails to load leaves nothing, never a broken image.
                onError={() => {
                  setFailed(true)
                  hide()
                }}
                className="block aspect-[4/3] w-full rounded-[6px] bg-app object-contain"
              />
            </span>,
            document.body,
          )
        : null}
    </span>
  )
}
