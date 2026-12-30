import { useCallback, useId, useState, type ReactNode } from 'react'
import { addDays, Button, cn, isFutureLocal, Popover, PopoverContent, todayInVietnam } from '@vet/ui'
import { calendarContent, DayCalendar, PickerButton, weekdayOf, WEEKDAYS } from './calendar'
import { PickerField } from './combobox'
import { TimeField } from './time-field'

/** The time of a due date when none is chosen, and of "Hôm nay". */
const END_OF_DAY = '17:00'

/** "T6 11/12/2026 · 17:00" from a `datetime-local` value. */
export function deadlineText(value: string): string {
  const [day = '', time = ''] = value.split('T')
  const [year, month, date] = day.split('-')
  return `${WEEKDAYS[weekdayOf(day)]} ${date}/${month}/${year} · ${time}`
}

export interface DeadlineChip {
  label: string
  value: string
}

/**
 * The quick choices: today at 17:00, tomorrow, in three days and this week's Friday, the last three at `time`. One that
 * is already past is left out first; then one that falls on a day an earlier one took.
 */
export function deadlineChips(now: Date, time: string): DeadlineChip[] {
  const today = todayInVietnam(now)
  const all = [
    { label: `Hôm nay ${END_OF_DAY}`, day: today, at: END_OF_DAY },
    { label: 'Ngày mai', day: addDays(today, 1), at: time },
    { label: '+3 ngày', day: addDays(today, 3), at: time },
    { label: 'Thứ Sáu tuần này', day: addDays(today, 4 - weekdayOf(today)), at: time },
  ]
  return all
    .filter((chip) => isFutureLocal(`${chip.day}T${chip.at}`, now))
    .filter((chip, index, ahead) => !ahead.slice(0, index).some((before) => before.day === chip.day))
    .map((chip) => ({ label: chip.label, value: `${chip.day}T${chip.at}` }))
}

export interface DeadlinePickerProps {
  /** A `datetime-local` value ("2026-12-11T17:00") read as Vietnam time, "" for none. */
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  id?: string
  'aria-labelledby'?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
  onTimeValidityChange?: (valid: boolean) => void
}

export interface DeadlinePanelProps {
  /** A `datetime-local` value ("2026-12-11T17:00") read as Vietnam time, "" for none. */
  value: string
  onChange: (value: string) => void
  /** Stands in the row of the time, after "giờ VN" (the popover's "Xong"). */
  footer?: ReactNode
  initialTime?: string
  onTimeValidityChange?: (valid: boolean) => void
}

/**
 * The pop-up of a deadline: only the quick choices and the calendar scroll, so the time and the button that closes it stay
 * at its foot on a low screen.
 */
export const deadlineContent = { ...calendarContent, className: cn(calendarContent.className, 'flex flex-col overflow-hidden') }

/**
 * What a deadline is chosen with, drawn without its popover so that the grid's editor can hold it too: the quick choices,
 * the month calendar (days before today cannot be picked) and the time. A time chosen before a day waits for the day.
 */
export function DeadlinePanel({ value, onChange, footer, onTimeValidityChange, initialTime = END_OF_DAY }: DeadlinePanelProps) {
  const [day = '', stamp = ''] = value.split('T')
  const [waiting, setWaiting] = useState(() => stamp || initialTime)
  const [seenStamp, setSeenStamp] = useState(stamp)
  if (seenStamp !== stamp) {
    setSeenStamp(stamp)
    if (stamp) setWaiting(stamp)
  }
  const time = stamp || waiting
  const now = new Date()
  const id = useId()
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div role="group" aria-label="Chọn nhanh" className="flex flex-wrap gap-1.5 border-b border-divider p-2.5">
          {deadlineChips(now, time).map((chip) => (
            <Button
              key={chip.label}
              size="sm"
              className="mobile:h-11"
              variant={chip.value === value ? 'ink' : 'secondary'}
              aria-pressed={chip.value === value}
              onClick={() => onChange(chip.value)}
            >
              {chip.label}
            </Button>
          ))}
        </div>
        <div className="p-3">
          <DayCalendar value={day} min={todayInVietnam(now)} today={todayInVietnam(now)} onPick={(next) => onChange(`${next}T${time}`)} />
        </div>
      </div>
      <div className="border-t border-divider px-3 py-2.5">
        <TimeField
          id={`${id}-time`}
          value={time}
          onValidityChange={onTimeValidityChange}
          onChange={(next) => {
            setWaiting(next)
            if (day) onChange(`${day}T${next}`)
          }}
        >
          {footer}
        </TimeField>
      </div>
    </>
  )
}

/**
 * The deadline of a task: a button that opens a popover with the quick choices, a month calendar and the time (`DeadlinePanel`).
 * The value is the one of a `datetime-local` input, in Vietnam time, so a caller judges it as before (`isPast`). It can be
 * cleared.
 */
export function DeadlinePicker({ value, onChange, disabled = false, onTimeValidityChange, ...aria }: DeadlinePickerProps) {
  const [open, setOpen] = useState(false)
  const [lastTime, setLastTime] = useState(value.split('T')[1] || END_OF_DAY)
  const change = (next: string) => {
    if (next) setLastTime(next.split('T')[1] || END_OF_DAY)
    onChange(next)
  }
  const [timeValid, setTimeValid] = useState(true)
  const validity = useCallback((valid: boolean) => { setTimeValid(valid); onTimeValidityChange?.(valid) }, [onTimeValidityChange])
  return (
    <Popover open={open} onOpenChange={(next) => { if (next || timeValid) setOpen(next) }}>
      <PickerButton text={value ? deadlineText(value) : ''} placeholder="Chọn hạn" disabled={disabled} onClear={() => change('')} clearLabel="Bỏ hạn" {...aria} />
      <PopoverContent aria-label="Chọn hạn" {...deadlineContent} onEscapeKeyDown={() => { validity(true); setOpen(false) }}>
        <DeadlinePanel
          value={value}
          onChange={change}
          initialTime={lastTime}
          onTimeValidityChange={validity}
          footer={
            <Button size="sm" variant="primary" className="ml-auto mobile:h-11" disabled={!timeValid} onClick={() => setOpen(false)}>
              Xong
            </Button>
          }
        />
      </PopoverContent>
    </Popover>
  )
}

/** "Hạn": its label, the picker and the line of error under it. */
export function DeadlineField({ value, onChange, error, onTimeValidityChange }: { value: string; onChange: (value: string) => void; error?: string; onTimeValidityChange?: (valid: boolean) => void }) {
  return (
    <PickerField label="Hạn" error={error}>
      {(aria) => <DeadlinePicker value={value} onChange={onChange} onTimeValidityChange={onTimeValidityChange} {...aria} />}
    </PickerField>
  )
}
