import type { ReactNode } from 'react'

/**
 * What the page is for, always in reach: a sentence on what comes next and the moves, stuck to the foot of the window
 * and above the tab bar on a phone. `over` floats on its top edge (the message of what was done), so it never covers a
 * button however tall the bar is. Without a `note` only `over` is there. The frame of the page has room under its
 * content on a phone only: a bar pulled down where there is none makes the document taller than the frame, and the menu
 * scrolls away by as much.
 */
export function SubmitBar({ note, over, children }: { note: string | null; over?: ReactNode; children?: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-(--vet-main-pad-x) mt-auto mobile:bottom-(--vet-tabbar-h) mobile:-mb-(--vet-main-pad-y)">
      <div className="pointer-events-none absolute inset-x-0 bottom-full flex justify-end px-(--vet-main-pad-x) pb-3">{over}</div>
      {note === null ? null : (
        <div role="region" aria-label="Thao tác với task" className="border-t border-line bg-surface">
          <div className="flex min-h-[60px] items-center justify-between gap-4 px-(--vet-main-pad-x) py-2 mobile:grid mobile:grid-cols-1 mobile:gap-2">
            <p className="m-0 text-[13.5px] text-fg-2">{note}</p>
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 empty:hidden">{children}</div>
          </div>
        </div>
      )}
    </div>
  )
}
