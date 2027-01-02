import { useEffect } from 'react'
import { ActionToast, type Toast } from '@vet/ui'

const TOAST_MS = 6000

export type BarToast = Omit<Toast, 'next'>

const nothing = () => undefined

/** The message of the set at the foot of the screen; this one leaves by itself. */
export function ToastBar({ toast, onClose }: { toast: BarToast | null; onClose: (id: number) => void }) {
  const id = toast?.id
  useEffect(() => {
    if (id === undefined) return
    const timer = setTimeout(() => onClose(id), TOAST_MS)
    return () => clearTimeout(timer)
  }, [id, onClose])
  return <ActionToast toast={toast} onNext={nothing} onClose={() => (id === undefined ? undefined : onClose(id))} />
}
