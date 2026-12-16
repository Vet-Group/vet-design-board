import { useEffect, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { ImageUp } from 'lucide-react'

const withFiles = (transfer: DataTransfer | null): boolean => Boolean(transfer?.types.includes('Files'))

/**
 * Files dragged from the computer over the open sheet. With `drop`, a layer over the whole screen says what a drop does
 * and hands the dropped files to it; a drag that starts in the page (an image of the sheet) is not one. The layer is
 * outside the dialog so that it covers what is scrolled too; the dialog's own buttons stay the way for the keyboard.
 * Without it, or where no drop zone takes the files (the lightbox), a drop does nothing rather than leave the page for
 * the file and lose what was typed.
 */
export function SheetDrop({ drop }: { drop: { label: string; onDrop: (files: File[]) => void } | null }) {
  const [over, setOver] = useState(false)
  const offered = drop !== null
  useEffect(() => {
    let inPage = false
    const start = () => (inPage = true)
    const end = () => (inPage = false)
    // A drag whose source left the page ends without a `dragend` here: it is over once it leaves the window, or at the
    // next press of the pointer, which every drag from the page starts with.
    const leave = (event: globalThis.DragEvent) => {
      if (!event.relatedTarget && (event.clientX <= 0 || event.clientY <= 0 || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight)) inPage = false
    }
    const enter = (event: globalThis.DragEvent) => {
      // Over the lightbox of a picture, a drop would open a step hidden behind it.
      if (offered && !inPage && withFiles(event.dataTransfer) && !document.querySelector('.yarl__portal')) setOver(true)
    }
    const refuse = (event: globalThis.DragEvent) => {
      if (event.defaultPrevented || !withFiles(event.dataTransfer)) return
      event.preventDefault()
      if (event.dataTransfer && event.type === 'dragover') event.dataTransfer.dropEffect = 'none'
    }
    const listeners: [string, (event: globalThis.DragEvent) => void][] = [
      ['dragstart', start],
      ['dragend', end],
      ['drop', end],
      ['dragleave', leave],
      ['dragenter', enter],
      ['dragover', refuse],
      ['drop', refuse],
    ]
    for (const [type, listener] of listeners) document.addEventListener(type, listener as EventListener)
    document.addEventListener('pointerdown', end, true)
    return () => {
      for (const [type, listener] of listeners) document.removeEventListener(type, listener as EventListener)
      document.removeEventListener('pointerdown', end, true)
    }
  }, [offered])
  if (!over || !drop) return null
  const take = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setOver(false)
    const files = Array.from(event.dataTransfer.files)
    if (files.length) drop.onDrop(files)
  }
  return createPortal(
    // The modal dialog turns pointer events off outside itself; this layer turns them back on for the drop.
    <div
      data-sheet-drop
      onDragOver={(event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={() => setOver(false)}
      onDrop={take}
      className="pointer-events-auto fixed inset-0 z-[60] grid place-items-center bg-surface/85 p-6 motion-safe:animate-fade-in"
    >
      <p className="pointer-events-none m-0 flex max-w-[min(420px,100%)] flex-col items-center gap-2 rounded-card border-2 border-dashed border-accent bg-surface px-8 py-10 text-center text-[15px] font-semibold shadow-pop">
        <ImageUp className="size-8 text-accent" aria-hidden />
        {drop.label}
      </p>
    </div>,
    document.body,
  )
}
