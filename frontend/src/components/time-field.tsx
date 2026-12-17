import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button, cn, controlClass } from '@vet/ui'

/** The times people ask for most: the start of the day, noon and the end of the working day, on one row of the popover. */
const SLOTS = ['09:00', '12:00', '17:00', '18:00']

const pad = (value: number): string => String(value).padStart(2, '0')

/**
 * "HH:MM" from what a person types: "9", "17", "930", "9:30", "9h30" and "17h" all read; null for anything that is not a
 * time of the day (24:00, 12:60, "abc").
 */
export function parseTime(text: string): string | null {
  const found = /^(\d{1,2})(?:[:h.]?(\d{2}))?h?$/i.exec(text.trim())
  if (!found) return null
  const hours = Number(found[1])
  const minutes = Number(found[2] ?? 0)
  return hours <= 23 && minutes <= 59 ? `${pad(hours)}:${pad(minutes)}` : null
}

/** `time` moved by `minutes`, round the clock. */
const shifted = (time: string, minutes: number): string => {
  const total = (Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) + minutes + 1440) % 1440
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`
}

/**
 * The time of day, in Vietnam time: a short box that is typed into ("9h30", "1730" and "17:00" all read; Up and Down move
 * it by 15 minutes) and a few usual times to click. `value` is "HH:MM"; `onChange` is told only a time that reads. A box
 * that does not read is marked, and a blur puts the last good time back when it is empty. `children` stand after the label
 * "giờ VN", in the same row.
 */
export function TimeField({ id, value, onChange, children }: { id: string; value: string; onChange: (value: string) => void; children?: ReactNode }) {
  const [draft, setDraft] = useState(value)
  // A time set from outside (a slot, a quick choice of the deadline) is what the box shows.
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    setDraft(value)
  }
  // The mark waits for the blur: a time half typed is not yet a mistake.
  const [left, setLeft] = useState(false)
  const bad = left && draft.trim() !== '' && parseTime(draft) === null
  const take = (time: string) => {
    setDraft(time)
    if (time !== value) {
      setSeen(time)
      onChange(time)
    }
  }
  const settle = () => {
    setLeft(true)
    const time = parseTime(draft)
    if (time) take(time)
    else if (draft.trim() === '') setDraft(value)
  }
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      take(shifted(parseTime(draft) ?? value, event.key === 'ArrowUp' ? 15 : -15))
    } else if (event.key === 'Enter' && parseTime(draft) !== null && parseTime(draft) !== value) {
      // Enter takes the time typed; a second Enter then goes on to the form around it.
      event.preventDefault()
      settle()
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="font-medium">
          Giờ
        </label>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          maxLength={5}
          placeholder="hh:mm"
          value={draft}
          aria-invalid={bad || undefined}
          aria-describedby={bad ? `${id}-error` : undefined}
          onChange={(event) => {
            setDraft(event.target.value)
            setLeft(false)
            // A time that reads is taken as it is typed ("930", "9h30", "17:45"), so a click that closes the popover or
            // saves never loses it; one or two digits ("8", "17") wait for the blur, as they may be the start of more.
            const typed = event.target.value.trim().length >= 3 ? parseTime(event.target.value) : null
            if (typed !== null && typed !== value) {
              setSeen(typed)
              onChange(typed)
            }
          }}
          onBlur={settle}
          onKeyDown={onKey}
          className={cn(controlClass, 'h-8 w-[84px] text-center tabular-nums mobile:h-11 aria-[invalid=true]:border-danger')}
        />
        <span className="whitespace-nowrap text-[12.5px] text-muted">giờ VN</span>
        {children}
      </div>
      {bad ? (
        <span id={`${id}-error`} role="alert" className="text-[12.5px] text-danger-strong">
          Giờ từ 00:00 đến 23:59
        </span>
      ) : null}
      <div role="group" aria-label="Giờ hay chọn" className="flex flex-wrap gap-1.5">
        {SLOTS.map((slot) => (
          <Button key={slot} size="sm" className="mobile:h-11 tabular-nums" variant={slot === value ? 'ink' : 'secondary'} aria-pressed={slot === value} onClick={() => take(slot)}>
            {slot}
          </Button>
        ))}
      </div>
    </div>
  )
}
