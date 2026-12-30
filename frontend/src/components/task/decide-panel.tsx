import { useEffect, useId, useRef, useState, type FocusEvent, type RefObject } from 'react'
import { Button, cn, Field, Input, Textarea } from '@vet/ui'
import type { DesignPin, DesignTaskRound } from '../../types/design-board'
import { MAX_NOTE, pinItemId, pinPlace, type Pinning } from '../design-round-pins'
import { PIN_NUMBER, pinTone } from './compare-stage'

/** The most the server takes as the reason of a return, as a person types it. */
const MAX_REASON = 500
const NEEDS_REASON = 'Ghi lời dặn hoặc đánh dấu một chỗ trên hình trước khi trả sửa.'

/** The reason sent with pins and no words of its own: the server takes no return without one. */
export const pinnedReason = (count: number): string => `Xem ${count} chỗ đã ghim`

const ROW = 'grid grid-cols-[26px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-control px-2 py-1 text-[14px]'
const WORDS = 'Chỗ này cần sửa gì'
/** A field that takes the focus stops above the foot of the page, with the line of its error; the browser alone leaves it behind the foot. */
const CLEAR = {
  className: 'scroll-mt-20 scroll-mb-32 mobile:scroll-mb-64',
  onFocus: (event: FocusEvent<HTMLElement>) => event.currentTarget.scrollIntoView?.({ block: 'nearest' }),
}

/** How a spot is marked now: on the picture; once the pictures stand side by side again, or the result shows in the place of its mockup; or not at all (a video, a link). */
export type Marks = 'here' | 'side' | 'print' | 'none'

/**
 * What the reader decides with, under the version itself: the spots they marked on it, each a line to write in, and what they
 * say of the whole. A line is saved when it is left or on Enter; the decision waits for them.
 */
export function DecidePanel({
  round,
  pinning,
  marks,
  note,
  onNote,
  noteRef,
  missing,
  held,
}: {
  round: DesignTaskRound
  pinning: Pinning
  marks: Marks
  note: string
  onNote: (note: string) => void
  noteRef: RefObject<HTMLTextAreaElement | null>
  /** A return was asked for with neither a spot nor a word. */
  missing: boolean
  /** The decision is made and waits for its answer: nothing here changes any more. */
  held: boolean
}) {
  const { pins, draft } = pinning
  const count = pins.length + (draft ? 1 : 0)
  const placeOf = pinPlace(round)
  const mine = pins.every((pin) => pin.mine)
  const title = count ? `${mine ? 'Bạn đánh dấu' : 'Đã đánh dấu'} ${count} chỗ` : marks === 'none' ? null : marks === 'here' ? 'Cần sửa chỗ nào thì bấm vào đúng chỗ đó trên hình “Sau”' : marks === 'print' ? 'Muốn đánh dấu chỗ cần sửa thì chuyển về Hình in' : 'Muốn đánh dấu chỗ cần sửa thì chuyển về Cạnh nhau'
  const errorId = useId()
  const draftField = useRef<HTMLInputElement>(null)
  // Each click on the picture comes here, to say what is wrong at that spot.
  const written = draft?.writing ? draft : null
  useEffect(() => {
    if (written) draftField.current?.focus()
  }, [written])
  return (
    <section aria-label="Quyết định của bạn" className="grid gap-3">
      {title ? (
        <div>
          <h3 className="m-0 text-[14px] font-semibold">{title}</h3>
          {count ? (
            <ol aria-label="Chỗ cần sửa" className="m-0 mt-1.5 grid list-none gap-1 p-0">
              {pins.map((pin, index) => (
                <li key={pin.name} id={pinItemId(round, pin)} tabIndex={-1} className={ROW}>
                  <Number n={index + 1} />
                  {pin.mine ? (
                    <PinLine n={index + 1} pin={pin} place={placeOf(pin)} off={held} onSave={(words) => pinning.reword(pin, words)} />
                  ) : (
                    <span className="min-w-0 whitespace-pre-wrap leading-5 [overflow-wrap:anywhere]">
                      <span className="sr-only">Chỗ {index + 1}: </span>
                      {placeOf(pin) ? <span className="text-muted">{`${placeOf(pin)}: `}</span> : null}
                      {pin.note}
                    </span>
                  )}
                  {pin.mine ? <Remove n={index + 1} off={held || pinning.busy} onPress={() => pinning.remove(pin)} /> : null}
                </li>
              ))}
              {draft ? (
                <li className={ROW}>
                  <Number n={count} />
                  <Input
                    ref={draftField}
                    {...CLEAR}
                    aria-label={`Chỗ ${count}: cần sửa gì`}
                    aria-invalid={pinning.refused ? true : undefined}
                    aria-describedby={pinning.refused ? errorId : undefined}
                    placeholder={WORDS}
                    maxLength={MAX_NOTE}
                    value={pinning.words}
                    onChange={(event) => pinning.write(event.target.value)}
                    onBlur={() => (pinning.words.trim() ? void pinning.finish() : undefined)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void pinning.finish()
                      else if (event.key === 'Escape') pinning.drop()
                      else return
                      event.preventDefault()
                    }}
                  />
                  <Remove n={count} off={false} onPress={pinning.drop} />
                  {pinning.refused ? (
                    <p id={errorId} role="alert" className="col-start-2 col-end-4 m-0 text-[13px] text-danger-strong">
                      {pinning.refused}
                    </p>
                  ) : null}
                </li>
              ) : null}
            </ol>
          ) : null}
        </div>
      ) : null}
      <Field label="Lời dặn chung" error={missing ? NEEDS_REASON : undefined}>
        <Textarea
          ref={noteRef}
          rows={2}
          {...CLEAR}
          maxLength={MAX_REASON}
          readOnly={held}
          data-held={held || undefined}
          placeholder={marks === 'none' ? 'Bắt buộc khi trả sửa' : 'Bắt buộc khi trả sửa mà chưa đánh dấu chỗ nào'}
          value={note}
          onChange={(event) => onNote(event.target.value)}
        />
      </Field>
    </section>
  )
}

const Number = ({ n }: { n: number }) => (
  <span aria-hidden className={cn(PIN_NUMBER, pinTone(false))}>
    {n}
  </span>
)

/** The press keeps the focus in the line until it is over: leaving the line would save what is about to go. */
const Remove = ({ n, off, onPress }: { n: number; off: boolean; onPress: () => void }) => (
  <Button size="sm" className="mobile:h-11" disabled={off} onMouseDown={(event) => event.preventDefault()} onClick={onPress}>
    Xoá{' '}
    <span className="sr-only">chỗ {n}</span>
  </Button>
)

/** The words of a saved pin of the reader's own, to change in place; emptied, it goes back to what it said. */
function PinLine({ n, pin, place, off, onSave }: { n: number; pin: DesignPin; place: string | null; off: boolean; onSave: (words: string) => Promise<boolean> }) {
  const [words, setWords] = useState(pin.note)
  const [sent, setSent] = useState(pin.note)
  const save = () => {
    const next = words.trim()
    if (!next) return setWords(sent)
    if (next === sent) return
    setSent(next)
    // What was refused stays in the line, to be sent again.
    void onSave(next).then((saved) => (saved ? undefined : setSent(pin.note)))
  }
  return (
    <Input
      {...CLEAR}
      aria-label={`Chỗ ${n}${place ? `, ${place}` : ''}: cần sửa gì`}
      placeholder={WORDS}
      maxLength={MAX_NOTE}
      readOnly={off}
      value={words}
      onChange={(event) => setWords(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === 'Enter') save()
        else if (event.key === 'Escape') setWords(sent)
        else return
        event.preventDefault()
      }}
    />
  )
}
