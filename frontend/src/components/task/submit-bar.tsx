import { type ReactNode, useLayoutEffect, useRef } from 'react'

/**
 * What the page is for, always in reach: a sentence on what comes next and the moves, stuck to the foot of the window
 * and above the tab bar on a phone. `over` floats on its top edge (the message of what was done), so it never covers a
 * button however tall the bar is. Without a `note` only `over` is there. The frame of the page has room under its
 * content on a phone only: a bar pulled down where there is none makes the document taller than the frame, and the menu
 * scrolls away by as much. It is as wide as the frame, and what is in it stands on the edges of the content.
 */
export function SubmitBar({ note, over, children }: { note: ReactNode; over?: ReactNode; children?: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null)
  // The room beside the content: the padding of the frame, and past the widest page what is left over, which no CSS here can tell.
  useLayoutEffect(() => {
    const element = bar.current
    const content = element?.parentElement
    const frame = element?.closest('main')
    if (!element || !content || !frame || typeof ResizeObserver === 'undefined') return
    const measure = () => element.style.setProperty('--task-bar-side', `${(frame.clientWidth - content.clientWidth) / 2}px`)
    measure()
    const watcher = new ResizeObserver(measure)
    watcher.observe(frame)
    watcher.observe(content)
    return () => watcher.disconnect()
  }, [])
  return (
    <div ref={bar} className="sticky bottom-0 z-10 [--task-bar-side:var(--vet-main-pad-x)] -mx-(--task-bar-side) mt-auto mobile:bottom-(--vet-tabbar-h) mobile:-mb-(--vet-main-pad-y)">
      <div className="pointer-events-none absolute inset-x-0 bottom-full flex flex-col items-end gap-2 px-(--task-bar-side) pb-3">{over}</div>
      {note === null ? null : (
        <div role="region" aria-label="Thao tác với task" className="border-t border-line bg-surface">
          <div className="flex min-h-16 items-center justify-between gap-4 px-(--task-bar-side) py-2.5 mobile:grid mobile:grid-cols-1 mobile:gap-2">
            <p className="m-0 text-[13.5px] text-fg-2">{note}</p>
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 empty:hidden">{children}</div>
          </div>
        </div>
      )}
    </div>
  )
}
