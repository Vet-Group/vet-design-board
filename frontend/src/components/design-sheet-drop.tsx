import { useEffect, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { ImageUp } from 'lucide-react'

const withFiles = (transfer: DataTransfer | null): boolean => Boolean(transfer?.types.includes('Files'))

/**
 * Files dragged from the computer over the open sheet: a layer over the whole screen says what a drop does (`label`) and
 * hands the dropped files to `onDrop`. A drag that starts in the page (an image of the sheet) is not one. The layer is
 * outside the dialog so that it covers what is scrolled too; the dialog's own buttons stay the way for the keyboard.
 */
export function SheetDrop({ label, onDrop }: { label: string; onDrop: (files: File[]) => void }) {
  const [over, setOver] = useState(false)
  useEffect(() => {
    let inPage = false
    const start = () => (inPage = true)
    const end = () => (inPage = false)
    const enter = (event: globalThis.DragEvent) => {
      // Over the lightbox of a picture, a drop would open a step hidden behind it.
      if (!inPage && withFiles(event.dataTransfer) && !document.querySelector('.yarl__portal')) setOver(true)
    }
    document.addEventListener('dragstart', start)
    document.addEventListener('dragend', end)
    document.addEventListener('drop', end)
    document.addEventListener('dragenter', enter)
    return () => {
      document.removeEventListener('dragstart', start)
      document.removeEventListener('dragend', end)
      document.removeEventListener('drop', end)
      document.removeEventListener('dragenter', enter)
    }
  }, [])
  if (!over) return null
  const take = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setOver(false)
    const files = Array.from(event.dataTransfer.files)
    if (files.length) onDrop(files)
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
        {label}
      </p>
    </div>,
    document.body,
  )
}
