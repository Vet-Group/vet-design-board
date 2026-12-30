import { X } from 'lucide-react'
import { useEffect } from 'react'
import { Button } from '@vet/ui'

const TOAST_MS = 6000

export interface BarToast {
  id: number
  text: string
  actions?: { label: string; run: () => void }[]
}

/** The look of `ActionToast` of @vet/ui, which holds one button: this one holds several, and leaves by itself. */
export function ToastBar({ toast, onClose }: { toast: BarToast | null; onClose: (id: number) => void }) {
  const id = toast?.id
  useEffect(() => {
    if (id === undefined) return
    const timer = setTimeout(() => onClose(id), TOAST_MS)
    return () => clearTimeout(timer)
  }, [id, onClose])
  return (
    <div
      role="status"
      aria-label="Kết quả thao tác"
      className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-end px-4 mobile:bottom-[calc(var(--vet-tabbar-h)+env(safe-area-inset-bottom)+12px)] mobile:justify-center"
    >
      {toast ? (
        <div key={toast.id} className="animate-fade-in pointer-events-auto flex min-w-0 max-w-[min(560px,100%)] flex-wrap items-center gap-3 rounded-control bg-ink px-3.5 py-2.5 text-[13px] text-on-ink shadow-pop">
          <p className="m-0 min-w-0 flex-auto break-words">{toast.text}</p>
          <span className="flex shrink-0 items-center gap-2">
            {toast.actions?.map(({ label, run }) => (
              <Button key={label} size="sm" className="mobile:h-11 mobile:px-4" onClick={run}>
                {label}
              </Button>
            ))}
            <button type="button" title="Đóng" aria-label="Đóng thông báo" onClick={() => onClose(toast.id)} className="grid size-8 shrink-0 place-items-center rounded-control opacity-80 hover:opacity-100 mobile:size-11">
              <X className="size-4" aria-hidden />
            </button>
          </span>
        </div>
      ) : null}
    </div>
  )
}
