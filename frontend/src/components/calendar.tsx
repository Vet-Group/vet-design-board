import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefCallback } from 'react'
import { addDays, Button, cn, controlClass, PopoverTrigger } from '@vet/ui'
import { POPOVER_ORIGIN, popoverEnter } from '../routes/design/board-motion'

/*
 * The parts of the board's date pickers: a month of days, a year of months, the button that opens them and the popover
 * they sit in. `DatePicker`, `MonthPicker` and `DeadlinePicker` are made of them, so every date of the board looks and
 * works the same: Monday first, days as dd/mm/yyyy, all read as Vietnam time (the callers pass `today`).
 */

/** Monday first, as the calendar of the date range filter. */
export const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']

const pad = (value: number): string => String(value).padStart(2, '0')
const dayParts = (day: string) => day.split('-').map(Number) as [number, number, number]
export const monthOf = (day: string): string => day.slice(0, 7)
export function shiftMonth(month: string, step: number): string {
  const [year, number] = dayParts(`${month}-01`)
  return new Date(Date.UTC(year, number - 1 + step, 1)).toISOString().slice(0, 7)
}
const lengthOf = (month: string): number => {
  const [year, number] = dayParts(`${month}-01`)
  return new Date(Date.UTC(year, number, 0)).getUTCDate()
}
/** 0 for Monday to 6 for Sunday. */
export const weekdayOf = (day: string): number => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7
/** The days of `month`, `null` before the first one so that the weeks start on Monday. */
function monthGrid(month: string): (string | null)[] {
  return [...Array<null>(weekdayOf(`${month}-01`)).fill(null), ...Array.from({ length: lengthOf(month) }, (_, index) => addDays(`${month}-01`, index))]
}
/** Whether `value` is a real day, `YYYY-MM-DD`. */
export const isDay = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)
/** Whether `value` is a month, `YYYY-MM`. */
export const isMonth = (value: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(value)

const spoken = (day: string): string => {
  const [year, month, date] = dayParts(day)
  return `Ngày ${date} tháng ${month} năm ${year}`
}
/** "T6 11/12/2026". */
export function dayText(day: string): string {
  const [year, month, date] = day.split('-')
  return `${WEEKDAYS[weekdayOf(day)]} ${date}/${month}/${year}`
}
/** "Tháng 12/2026". */
export const monthText = (month: string): string => `Tháng ${Number(month.slice(5, 7))}/${month.slice(0, 4)}`

const reduced = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const enter: RefCallback<HTMLElement> = (element) => {
  if (element && !reduced()) popoverEnter(element)
}

/** Takes the focus to the day or the month the Tab key stops on, as a calendar popover opens. */
const focusStop = (event: Event) => {
  event.preventDefault()
  ;(event.target as HTMLElement).querySelector<HTMLElement>('[data-stop]:not(:disabled)')?.focus()
}

/**
 * What every calendar popover of the board shares: it fades and grows from its button (160 ms, not under reduced motion),
 * scrolls on a short screen, and keeps the wheel and the touch from a dialog behind it. Spread it on `PopoverContent`.
 */
export const calendarContent = {
  ref: enter,
  style: POPOVER_ORIGIN,
  className: 'max-h-[var(--radix-popover-content-available-height)] w-[304px] mobile:w-[334px] overflow-y-auto overscroll-contain text-sm',
  onOpenAutoFocus: focusStop,
  onWheel: (event: { stopPropagation: () => void }) => event.stopPropagation(),
  onTouchMove: (event: { stopPropagation: () => void }) => event.stopPropagation(),
}

export interface PickerButtonProps {
  /** What the button says; empty shows `placeholder`. */
  text: string
  placeholder: string
  /** The button that drops the value, shown beside it while there is one. */
  onClear?: () => void
  clearLabel?: string
  disabled?: boolean
  /** The classes of the box that holds the button, for its width. */
  className?: string
  id?: string
  'aria-label'?: string
  'aria-labelledby'?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}

/**
 * The button that opens a picker, drawn as the other fields of the board: the value (or the placeholder) and a calendar
 * that gives way to a button that drops the value. Named by its label and by what it says, so a screen reader hears the
 * date, not only the field. It must sit inside a `Popover`.
 */
export function PickerButton({ text, placeholder, onClear, clearLabel = 'Bỏ', disabled = false, className, 'aria-label': label, 'aria-labelledby': labelledby, ...aria }: PickerButtonProps) {
  const trigger = useRef<HTMLButtonElement>(null)
  const valueId = useId()
  const labelId = useId()
  const clearable = Boolean(text) && Boolean(onClear) && !disabled
  return (
    <div className={cn('relative min-w-0', className)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          ref={trigger}
          disabled={disabled}
          className={cn(controlClass, 'flex h-9 cursor-pointer items-center gap-2 text-left mobile:h-11', clearable ? 'pr-14 mobile:pr-16' : 'pr-9')}
          {...aria}
          aria-labelledby={[labelledby, label ? labelId : '', valueId].filter(Boolean).join(' ')}
        >
          <span id={valueId} className={cn('min-w-0 truncate tabular-nums', !text && 'text-secondary')}>
            {text || placeholder}
          </span>
          {text ? null : <CalendarDays aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />}
        </button>
      </PopoverTrigger>
      {label ? (
        <span id={labelId} aria-hidden className="sr-only">
          {label}
        </span>
      ) : null}
      {clearable ? (
        <button
          type="button"
          aria-label={clearLabel}
          title={clearLabel}
          onClick={() => {
            onClear?.()
            // The button goes with the value: the focus must not fall to the page.
            trigger.current?.focus()
          }}
          className="absolute right-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-control text-secondary transition-colors hover:bg-selected hover:text-heading mobile:right-0 mobile:size-11"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      ) : null}
    </div>
  )
}

const cell = 'rounded-control tabular-nums transition-colors active:bg-accent-soft disabled:cursor-not-allowed disabled:text-secondary disabled:opacity-40 disabled:hover:bg-transparent'

/**
 * One month of days, weeks from Monday. `value` is the chosen day (or ""), `min` the first day that can be picked (any
 * when not given). Arrow keys move over the days, Home and End to the ends of the week, PageUp and PageDown a month
 * (with Shift a year); Enter or Space picks. Today is underlined; one day is the tab stop: the chosen one, else today.
 */
export function DayCalendar({ value, onPick, min, today }: { value: string; onPick: (day: string) => void; min?: string; today: string }) {
  const enabled = (day: string) => !min || day >= min
  const [month, setMonth] = useState(() => monthOf(isDay(value) && enabled(value) ? value : min && min > today ? min : today))
  // A value set from outside (a quick choice) brings its month into view.
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    if (isDay(value)) setMonth(monthOf(value))
  }
  const grid = useRef<HTMLDivElement>(null)
  const focusDay = useRef('')
  useEffect(() => {
    if (!focusDay.current) return
    grid.current?.querySelector<HTMLElement>(`[data-day="${focusDay.current}"]`)?.focus()
    focusDay.current = ''
  })
  const go = (target: string) => {
    const there = grid.current?.querySelector<HTMLElement>(`[data-day="${target}"]`)
    if (there) there.focus()
    else {
      // Another month: it is drawn first, and the effect above moves the focus to the day.
      focusDay.current = target
      setMonth(monthOf(target))
    }
  }
  const onKey = (event: KeyboardEvent<HTMLElement>, from: string) => {
    const week = weekdayOf(from)
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -week, End: 6 - week }[event.key]
    if (step !== undefined) {
      event.preventDefault()
      const target = addDays(from, step)
      if (enabled(target)) go(target)
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault()
      const aim = shiftMonth(monthOf(from), (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1))
      const target = `${aim}-${pad(Math.min(Number(from.slice(8, 10)), lengthOf(aim)))}`
      if (enabled(target)) go(target)
      else if (min && monthOf(min) >= aim) go(min)
    }
  }
  const days = monthGrid(month).filter((entry): entry is string => entry !== null)
  // The one day the Tab key stops on: the chosen one, else today, else the first day that can be picked.
  const stop = days.includes(value) && enabled(value) ? value : days.includes(today) && enabled(today) ? today : (days.find(enabled) ?? '')
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <Button size="icon" variant="ghost" aria-label="Xem tháng trước" disabled={Boolean(min) && month <= monthOf(min ?? '')} onClick={() => setMonth(shiftMonth(month, -1))}>
          <ChevronLeft className="size-4" aria-hidden />
        </Button>
        <span aria-live="polite" className="font-semibold">
          {monthText(month)}
        </span>
        <Button size="icon" variant="ghost" aria-label="Xem tháng sau" onClick={() => setMonth(shiftMonth(month, 1))}>
          <ChevronRight className="size-4" aria-hidden />
        </Button>
      </div>
      <div ref={grid} role="group" aria-label={monthText(month)} className="grid grid-cols-7 gap-y-0.5 text-center">
        {WEEKDAYS.map((weekday) => (
          <span key={weekday} aria-hidden className="py-1 text-xs font-medium text-secondary">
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
              data-stop={entry === stop ? '' : undefined}
              aria-label={spoken(entry)}
              aria-pressed={entry === value}
              aria-current={entry === today ? 'date' : undefined}
              disabled={!enabled(entry)}
              tabIndex={entry === stop ? 0 : -1}
              onClick={() => onPick(entry)}
              onKeyDown={(event) => onKey(event, entry)}
              className={cn(
                cell,
                'h-9 min-w-9 mobile:h-11',
                entry === value ? 'bg-accent font-semibold text-on-accent hover:bg-accent-hover active:bg-accent-hover' : 'hover:bg-selected',
                entry === today && entry !== value && 'font-semibold text-accent-text underline underline-offset-4',
              )}
            >
              {Number(entry.slice(8, 10))}
            </button>
          ),
        )}
      </div>
    </div>
  )
}

/**
 * The twelve months of a year, three to a row, under a stepper of the year. `value` is the chosen month (`YYYY-MM`, or
 * ""). Arrow keys move over the months (up and down by a row, past the ends into the next year), PageUp and PageDown a
 * year; Enter or Space picks.
 */
export function MonthGrid({ value, onPick, today }: { value: string; onPick: (month: string) => void; today: string }) {
  const [year, setYear] = useState(() => Number((isMonth(value) ? value : today).slice(0, 4)))
  const grid = useRef<HTMLDivElement>(null)
  const focusMonth = useRef('')
  useEffect(() => {
    if (!focusMonth.current) return
    grid.current?.querySelector<HTMLElement>(`[data-month="${focusMonth.current}"]`)?.focus()
    focusMonth.current = ''
  })
  const key = (number: number) => `${year}-${pad(number)}`
  const stop = isMonth(value) && value.startsWith(String(year)) ? value : monthOf(today).startsWith(String(year)) ? monthOf(today) : key(1)
  const onKey = (event: KeyboardEvent<HTMLElement>, from: number) => {
    // Months counted from year 0, so that a step past December is a step into the next year.
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3, Home: -((from - 1) % 3), End: 2 - ((from - 1) % 3), PageUp: -12, PageDown: 12 }[event.key]
    if (step === undefined) return
    event.preventDefault()
    const target = year * 12 + (from - 1) + step
    if (target < 1000 * 12 || target >= 10000 * 12) return
    const aim = `${Math.floor(target / 12)}-${pad((target % 12) + 1)}`
    const there = grid.current?.querySelector<HTMLElement>(`[data-month="${aim}"]`)
    if (there) there.focus()
    else {
      // Another year: it is drawn first, and the effect above moves the focus to the month.
      focusMonth.current = aim
      setYear(Math.floor(target / 12))
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <Button size="icon" variant="ghost" aria-label="Xem năm trước" disabled={year <= 1000} onClick={() => setYear(year - 1)}>
          <ChevronLeft className="size-4" aria-hidden />
        </Button>
        <span aria-live="polite" className="font-semibold tabular-nums">
          {year}
        </span>
        <Button size="icon" variant="ghost" aria-label="Xem năm sau" disabled={year >= 9999} onClick={() => setYear(year + 1)}>
          <ChevronRight className="size-4" aria-hidden />
        </Button>
      </div>
      <div ref={grid} role="group" aria-label={`Các tháng của năm ${year}`} className="grid grid-cols-3 gap-1">
        {Array.from({ length: 12 }, (_, index) => {
          const month = key(index + 1)
          return (
            <button
              key={month}
              type="button"
              data-month={month}
              data-stop={month === stop ? '' : undefined}
              aria-label={`Tháng ${index + 1} năm ${year}`}
              aria-pressed={month === value}
              aria-current={month === monthOf(today) ? 'date' : undefined}
              tabIndex={month === stop ? 0 : -1}
              onClick={() => onPick(month)}
              onKeyDown={(event) => onKey(event, index + 1)}
              className={cn(
                cell,
                'h-10 mobile:h-11',
                month === value ? 'bg-accent font-semibold text-on-accent hover:bg-accent-hover active:bg-accent-hover' : 'hover:bg-selected',
                month === monthOf(today) && month !== value && 'font-semibold text-accent-text underline underline-offset-4',
              )}
            >
              Tháng {index + 1}
            </button>
          )
        })}
      </div>
    </div>
  )
}
