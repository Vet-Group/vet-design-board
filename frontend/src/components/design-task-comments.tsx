import { useRef, useState, type KeyboardEvent } from 'react'
import { Button, ErrorNotice, Textarea, type UiError } from '@vet/ui'
import { useAddDesignComment } from '../lib/design-board-api'

/** The longest comment the server keeps (`design_comment.MAX_BODY`). */
export const MAX_COMMENT = 2000

/**
 * The box to write a comment, sent with the button or Ctrl/Cmd+Enter and kept as typed when the server refuses it. `to`: who
 * it writes to, as the words of the box. The page has a main action of its own, so the button is a plain one.
 */
export function CommentForm({ task, onAdded, to }: { task: string; onAdded: (message: string) => void; to: string }) {
  const [text, setText] = useState('')
  const [failure, setFailure] = useState<UiError | null>(null)
  const sending = useRef(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const add = useAddDesignComment()
  const ready = text.trim() !== ''

  const send = async () => {
    if (!ready || sending.current) return
    sending.current = true
    setFailure(null)
    try {
      await add.run({ name: task, body: text.trim() })
      setText('')
      onAdded('Đã gửi lời nhắn')
      box.current?.focus()
    } catch (error) {
      setFailure(error as UiError)
    } finally {
      sending.current = false
    }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return
    event.preventDefault()
    void send()
  }

  return (
    <form
      className="flex shrink-0 flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
    >
      {failure ? <ErrorNotice error={failure} /> : null}
      <Textarea ref={box} rows={2} aria-label={to} placeholder={to} className="min-h-[60px]" maxLength={MAX_COMMENT} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} />
      <div className="flex justify-end">
        <Button type="submit" size="sm" className="mobile:h-11" title="Ctrl + Enter" disabled={!ready || add.busy}>
          {add.busy ? 'Đang gửi…' : 'Gửi lời nhắn'}
        </Button>
      </div>
    </form>
  )
}
