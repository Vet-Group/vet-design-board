import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { cn, ErrorNotice, Button, Textarea, type UiError, formatAge, formatServerDatetime } from '@vet/ui'
import { useAddDesignComment } from '../lib/design-board-api'
import type { DesignTaskComment } from '../types/design-board'

/** The longest comment the server keeps (`design_comment.MAX_BODY`). */
export const MAX_COMMENT = 2000

/** "5 phút trước", and "Vừa xong" under a minute. */
const ago = (since: string): string => {
  const age = formatAge(since)
  return age === '0 phút' ? 'Vừa xong' : `${age} trước`
}

// The round a comment was written in; none before the first hand-in, where "not handed in" read as a reminder to hand in.
const roundText = (round: number): string => (round > 0 ? ` · Lần ${round}` : '')

/**
 * The comments of a task, oldest first, as text only, and the box to write one: sent with the button or Ctrl/Cmd+Enter,
 * and kept as typed when the server refuses it. A task taken over from Lark (`closed`) only shows what is there.
 */
export function TaskComments({ task, comments, closed, onAdded }: { task: string; comments: DesignTaskComment[]; closed: boolean; onAdded: (message: string) => void }) {
  const list = useRef<HTMLDivElement>(null)
  // The newest comment is the last: a long list opens at it, and a new one scrolls into view.
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [comments.length])
  return (
    <>
      {/* The list scrolls inside its panel, so the box under it stays in sight however many comments there are. */}
      <div ref={list} className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
        {comments.length ? (
          <ol aria-label="Các bình luận" className="m-0 flex list-none flex-col divide-y divide-divider p-0">
            {comments.map((comment) => (
              <li key={comment.name} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0">
                <p className="m-0 text-[12.5px] text-muted">
                  <span className="font-medium text-fg">{comment.author_name}</span> · <time title={formatServerDatetime(comment.creation)}>{ago(comment.creation)}</time>{roundText(comment.round_no)}
                </p>
                <p className="m-0 whitespace-pre-wrap text-[13px] [overflow-wrap:anywhere]">{comment.body}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="m-0 text-[13px] text-muted">Chưa có bình luận nào.</p>
        )}
      </div>
      {closed ? (
        <p className="m-0 text-[12.5px] text-muted">Task nhập từ Lark chỉ để xem, không thêm bình luận được.</p>
      ) : (
        <CommentForm task={task} onAdded={onAdded} />
      )}
    </>
  )
}

/** The box to write a comment. `to`: the box under a heading of its own, on a screen with a main action of its own; it says who it writes to. */
export function CommentForm({ task, onAdded, to }: { task: string; onAdded: (message: string) => void; to?: string }) {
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
      onAdded(to ? 'Đã gửi lời nhắn' : 'Đã thêm bình luận')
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
      {to ? (
        <Textarea ref={box} rows={2} aria-label={to} placeholder={to} className="min-h-[60px]" maxLength={MAX_COMMENT} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} />
      ) : (
        <label className="flex flex-col gap-1 text-[13px] font-medium">
          Viết bình luận
          <Textarea ref={box} rows={2} maxLength={MAX_COMMENT} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} />
        </label>
      )}
      <div className={cn('flex flex-wrap items-center gap-2', to ? 'justify-end' : 'justify-between')}>
        {to ? null : <span className="text-[12.5px] text-muted">Ctrl + Enter để gửi</span>}
        {/* Half-opacity red still reads as active on the dark theme: the button stays neutral until it can send. */}
        <Button type="submit" size="sm" className="mobile:h-11" title={to ? 'Ctrl + Enter' : undefined} variant={ready && !to ? 'primary' : 'secondary'} disabled={!ready || add.busy}>
          {add.busy ? 'Đang gửi…' : to ? 'Gửi lời nhắn' : 'Gửi'}
        </Button>
      </div>
    </form>
  )
}
