import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { Button, cn } from '@vet/ui'

/** How long a message stays when it has no button. */
const TOAST_MS = 6000

export interface TaskMessage {
  id: number
  text: string
  buttons: { label: string; onClick: () => void }[]
}

/** What was just done, with what may follow it. One with a button stays until it is used or closed; the pointer or the focus holds any. */
export function TaskToast({ message, onClose }: { message: TaskMessage | null; onClose: () => void }) {
  const [held, setHeld] = useState(false)
  const id = message?.id
  const stays = held || Boolean(message?.buttons.length)
  useEffect(() => {
    if (id === undefined || stays) return
    const timer = setTimeout(onClose, TOAST_MS)
    return () => clearTimeout(timer)
  }, [id, stays, onClose])
  return (
    <div role="status" aria-label="Kết quả thao tác" className="flex min-w-0 max-w-full justify-end">
      {message ? (
        <div
          key={message.id}
          onMouseEnter={() => setHeld(true)}
          onMouseLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
          className={cn('animate-fade-in pointer-events-auto flex min-w-0 max-w-[min(520px,100%)] items-center gap-3 rounded-control bg-ink px-3.5 py-2.5 text-[13px] text-on-ink shadow-pop', message.buttons.length > 0 && 'flex-wrap')}
        >
          <p className="m-0 min-w-0 flex-auto break-words">{message.text}</p>
          <span className="flex shrink-0 items-center gap-2">
            {message.buttons.map((button) => (
              <Button key={button.label} size="sm" className="mobile:h-11 mobile:px-4" onClick={button.onClick}>
                {button.label}
              </Button>
            ))}
            <button
              type="button"
              title="Đóng"
              aria-label="Đóng thông báo"
              onClick={() => {
                setHeld(false)
                onClose()
              }}
              className="grid size-8 shrink-0 place-items-center rounded-control opacity-80 hover:opacity-100 mobile:size-11"
            >
              <X className="size-4" aria-hidden />
            </button>
          </span>
        </div>
      ) : null}
    </div>
  )
}
