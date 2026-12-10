import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { addDays, Button, cn, controlClass, isFutureLocal, Popover, PopoverContent, PopoverTrigger, todayInVietnam } from '@vet/ui'
import { PickerField } from './combobox'

/** Monday first, as the calendar of the date range filter. */
const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
/** The time of a due date when none is chosen, and of "Hôm nay". */
const END_OF_DAY = '17:00'

const dayParts = (day: string) => day.split('-').map(Number) as [number, number, number]
const monthOf = (day: string) => day.slice(0, 7)
function shiftMonth(month: string, step: number): string {
  const [year, number] = dayParts(`${month}-01`)
  return new Date(Date.UTC(year, number - 1 + step, 1)).toISOString().slice(0, 7)
}
/** 0 for Monday to 6 for Sunday. */
const weekdayOf = (day: string): number => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7
/** The days of `month`, `null` before the first one so that the weeks start on Monday. */
function monthGrid(month: string): (string | null)[] {
  const [year, number] = dayParts(`${month}-01`)
  const length = new Date(Date.UTC(year, number, 0)).getUTCDate()
  return [...Array<null>(weekdayOf(`${month}-01`)).fill(null), ...Array.from({ length }, (_, index) => addDays(`${month}-01`, index))]
}
const spoken = (day: string): string => {
  const [year, month, date] = dayParts(day)
  return `Ngày ${date} tháng ${month} năm ${year}`
}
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
}

/**
 * The deadline of a task: a button that opens a popover with quick choices, a month calendar (Monday first; days before
 * today cannot be picked) and the time. The value is the one of a `datetime-local` input, in Vietnam time, so a caller
 * judges it as before (`isPast`). It can be cleared.
 */
export function DeadlinePicker({ value, onChange, disabled = false, ...aria }: DeadlinePickerProps) {
  const [open, setOpen] = useState(false)
  const [day = '', stamp = ''] = value.split('T')
  // What the time field holds, which is empty while the person retypes it; `at` is what the quick choices and the days use then.
  const [time, setTime] = useState(stamp || END_OF_DAY)
  const at = time || END_OF_DAY
  const now = new Date()
  const today = todayInVietnam(now)
  // A deadline already past would open the calendar on days that cannot be picked.
  const firstMonth = () => monthOf(day > today ? day : today)
  const [month, setMonth] = useState(firstMonth)
  const grid = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const valueId = useId()
  const focusDay = useRef('')

  useEffect(() => {
    if (!focusDay.current) return
    grid.current?.querySelector<HTMLElement>(`[data-day="${focusDay.current}"]`)?.focus()
    focusDay.current = ''
  })

  const apply = (next: string, clock: string) => {
    setTime(clock)
    setMonth(monthOf(next))
    onChange(`${next}T${clock}`)
  }
  const onDayKey = (event: KeyboardEvent<HTMLElement>, from: string) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
    if (!step) return
    event.preventDefault()
    const target = addDays(from, step)
    if (target < today) return
    const there = grid.current?.querySelector<HTMLElement>(`[data-day="${target}"]`)
    if (there) there.focus()
    else {
      // Another month: it is drawn first, and the effect above moves the focus to the day.
      focusDay.current = target
      setMonth(monthOf(target))
    }
  }
  // The one day the Tab key stops on: the chosen one, else today, else the first of the month.
  const days = monthGrid(month).filter((entry): entry is string => entry !== null)
  const stop = days.includes(day) && day >= today ? day : days.includes(today) ? today : (days.find((entry) => entry >= today) ?? '')

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setMonth(firstMonth())
        setOpen(next)
      }}
    >
      <div className="relative min-w-0">
        <PopoverTrigger asChild>
          <button
            type="button"
            ref={trigger}
            disabled={disabled}
            className={cn(controlClass, 'flex h-9 cursor-pointer items-center gap-2 text-left mobile:h-11', value ? 'pr-14' : 'pr-9')}
            {...aria}
            // Named by the label and by what it says, so a screen reader hears the deadline, not only the field.
            aria-labelledby={[aria['aria-labelledby'], valueId].filter(Boolean).join(' ')}
          >
            <span id={valueId} className={cn('min-w-0 truncate tabular-nums', !value && 'text-muted')}>{value ? deadlineText(value) : 'Chọn hạn'}</span>
            {value ? null : <CalendarDays aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />}
          </button>
        </PopoverTrigger>
        {value && !disabled ? (
          <button
            type="button"
            aria-label="Bỏ hạn"
            title="Bỏ hạn"
            onClick={() => {
              onChange('')
              // The button goes with the value: the focus must not fall to the page.
              trigger.current?.focus()
            }}
            className="absolute right-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-control text-muted hover:bg-selected hover:text-fg mobile:right-0 mobile:size-11"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        ) : null}
      </div>
      <PopoverContent
        aria-label="Chọn hạn"
        className="max-h-[var(--radix-popover-content-available-height)] w-[304px] overflow-y-auto overscroll-contain text-[13px]"
        // On a short screen the popover scrolls; a dialog behind it must not take the wheel and the touch.
        onWheel={(event) => event.stopPropagation()}
        onTouchMove={(event) => event.stopPropagation()}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          grid.current?.querySelector<HTMLElement>('button[tabindex="0"]:not(:disabled)')?.focus()
        }}
      >
        <div role="group" aria-label="Chọn nhanh" className="flex flex-wrap gap-1.5 border-b border-divider p-2.5">
          {deadlineChips(now, at).map((chip) => (
            <button
              key={chip.label}
              type="button"
              aria-pressed={chip.value === value}
              onClick={() => apply(chip.value.slice(0, 10), chip.value.slice(11))}
              className={cn(
                'min-h-8 rounded-pill border px-2.5 mobile:min-h-10',
                chip.value === value ? 'border-fg bg-selected font-semibold text-fg' : 'border-line text-fg-2 hover:bg-selected hover:text-fg',
              )}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2 p-3">
          <div className="flex items-center justify-between gap-2">
            <Button size="icon" variant="ghost" aria-label="Xem tháng trước" disabled={month <= monthOf(today)} onClick={() => setMonth(shiftMonth(month, -1))}>
              <ChevronLeft className="size-4" aria-hidden />
            </Button>
            <span aria-live="polite" className="font-semibold">
              Tháng {Number(month.slice(5, 7))}/{month.slice(0, 4)}
            </span>
            <Button size="icon" variant="ghost" aria-label="Xem tháng sau" onClick={() => setMonth(shiftMonth(month, 1))}>
              <ChevronRight className="size-4" aria-hidden />
            </Button>
          </div>
          <div ref={grid} className="grid grid-cols-7 gap-y-0.5 text-center">
            {WEEKDAYS.map((weekday) => (
              <span key={weekday} aria-hidden className="py-1 text-[11.5px] font-medium text-muted">
                {weekday}
              </span>
            ))}
            {monthGrid(month).map((entry, index) =>
              entry === null ? (
                <span key={`lead-${index}`} aria-hidden />
              ) : (
                <button
                  key={entry}
                  type="button"
                  data-day={entry}
                  aria-label={spoken(entry)}
                  aria-pressed={entry === day}
                  aria-current={entry === today ? 'date' : undefined}
                  disabled={entry < today}
                  tabIndex={entry === stop ? 0 : -1}
                  onClick={() => apply(entry, at)}
                  onKeyDown={(event) => onDayKey(event, entry)}
                  className={cn(
                    'h-9 min-w-9 rounded-control tabular-nums mobile:h-10',
                    'disabled:cursor-not-allowed disabled:text-muted disabled:opacity-40',
                    entry === day ? 'bg-accent font-semibold text-on-accent' : 'hover:bg-selected',
                    entry === today && entry !== day && 'font-semibold text-accent-text underline underline-offset-4',
                  )}
                >
                  {Number(entry.slice(8, 10))}
                </button>
              ),
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 border-t border-divider px-3 py-2.5">
          <label htmlFor={`${aria.id ?? 'deadline'}-time`} className="font-medium">
            Giờ
          </label>
          <input
            id={`${aria.id ?? 'deadline'}-time`}
            type="time"
            value={time}
            onChange={(event) => {
              setTime(event.target.value)
              if (day && event.target.value) onChange(`${day}T${event.target.value}`)
            }}
            className={cn(controlClass, 'h-8 w-[104px] tabular-nums mobile:h-11')}
          />
          <span className="text-[12.5px] text-muted">giờ Việt Nam</span>
          <Button size="sm" variant="primary" className="ml-auto mobile:h-11" onClick={() => setOpen(false)}>
            Xong
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** "Hạn": its label, the picker and the line of error under it. */
export function DeadlineField({ value, onChange, error }: { value: string; onChange: (value: string) => void; error?: string }) {
  return (
    <PickerField label="Hạn" error={error}>
      {(aria) => <DeadlinePicker value={value} onChange={onChange} {...aria} />}
    </PickerField>
  )
}
