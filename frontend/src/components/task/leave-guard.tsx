import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Dialog, DialogBody, DialogContent, DialogFooter } from '@vet/ui'

/** What the question says: by default, of something written and not sent. */
const UNSENT = { title: 'Rời task này?', body: 'Nội dung bạn đang viết chưa được gửi và sẽ mất.', go: 'Bỏ và rời đi' }

/**
 * Asks before the page is left while something on it would be lost (`unsent`). `leave` runs a way out of the page's own; a
 * link of the Workspace around it is caught too, and the browser asks for a closed tab or a reload. The browser's Back is
 * not caught: the Workspace's router has nothing to hold it with. `stay` takes the question back, once nothing would be lost.
 */
export function useLeaveGuard(unsent: () => boolean, words = UNSENT): { leave: (go: () => void) => void; stay: () => void; question: ReactNode } {
  const [going, setGoing] = useState<(() => void) | null>(null)
  const latest = useRef(unsent)
  const passing = useRef(false)
  useEffect(() => {
    latest.current = unsent
  })
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (passing.current || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download') || link.origin !== location.origin || !latest.current()) return
      event.preventDefault()
      event.stopPropagation()
      setGoing(() => () => {
        passing.current = true
        if (link.isConnected) link.click()
        else location.assign(link.href)
        passing.current = false
      })
    }
    const onUnload = (event: BeforeUnloadEvent) => {
      if (latest.current()) event.preventDefault()
    }
    document.addEventListener('click', onClick, true)
    window.addEventListener('beforeunload', onUnload)
    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('beforeunload', onUnload)
    }
  }, [])
  const leave = useCallback((go: () => void) => (latest.current() ? setGoing(() => go) : go()), [])
  const stay = useCallback(() => setGoing(null), [])
  return {
    leave,
    stay,
    question: (
      <Dialog open={going !== null} onOpenChange={(next) => (next ? undefined : stay())}>
        <DialogContent title={words.title}>
          <DialogBody>{words.body}</DialogBody>
          <DialogFooter>
            <Button onClick={stay}>Ở lại</Button>
            <Button
              variant="danger"
              onClick={() => {
                stay()
                going?.()
              }}
            >
              {words.go}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    ),
  }
}
