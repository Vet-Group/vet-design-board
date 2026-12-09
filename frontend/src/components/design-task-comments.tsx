import { useRef, useState, type KeyboardEvent } from 'react'
import { ErrorNotice } from '@/components/error-notice'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/field'
import { useAddDesignComment } from '@/lib/design-board-api'
import type { UiError } from '@/lib/errors'
import { formatAge, formatServerDatetime } from '@/lib/format'
import type { DesignTaskComment } from '@/types/design-board'

/** The longest comment the server keeps (`design_comment.MAX_BODY`). */
export const MAX_COMMENT = 2000

/** "5 phút trước", and "Vừa xong" under a minute. */
const ago = (since: string): string => {
  const age = formatAge(since)
  return age === '0 phút' ? 'Vừa xong' : `${age} trước`
}

const roundText = (round: number): string => (round > 0 ? `Lần ${round}` : 'Chưa nộp bài')

/**
 * The comments of a task, oldest first, as text only, and the box to write one: sent with the button or Ctrl/Cmd+Enter,
 * and kept as typed when the server refuses it. A task taken over from Lark (`closed`) only shows what is there.
 */
export function TaskComments({ task, comments, closed, onAdded }: { task: string; comments: DesignTaskComment[]; closed: boolean; onAdded: (message: string) => void }) {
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
      onAdded('Đã thêm bình luận')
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
    <div className="flex flex-col gap-2">
      {comments.length ? (
        <ol aria-label="Các bình luận" className="m-0 flex list-none flex-col gap-2 p-0">
          {comments.map((comment) => (
            <li key={comment.name} className="flex flex-col gap-0.5 rounded-card border border-line p-2.5">
              <p className="m-0 text-[12.5px] text-muted">
                <span className="font-medium text-fg">{comment.author_name}</span> · <time title={formatServerDatetime(comment.creation)}>{ago(comment.creation)}</time> · {roundText(comment.round_no)}
              </p>
              <p className="m-0 whitespace-pre-wrap text-[13px] [overflow-wrap:anywhere]">{comment.body}</p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="m-0 text-[13px] text-muted">Chưa có bình luận nào.</p>
      )}
      {closed ? (
        <p className="m-0 text-[12.5px] text-muted">Task nhập từ Lark chỉ để xem, không thêm bình luận được.</p>
      ) : (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void send()
          }}
        >
          {failure ? <ErrorNotice error={failure} /> : null}
          <label className="flex flex-col gap-1 text-[13px] font-medium">
            Viết bình luận
            <Textarea ref={box} rows={3} maxLength={MAX_COMMENT} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12.5px] text-muted">Ctrl + Enter để gửi</span>
            <Button type="submit" size="sm" className="mobile:h-11" variant="primary" disabled={!ready || add.busy}>
              {add.busy ? 'Đang gửi…' : 'Gửi'}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
