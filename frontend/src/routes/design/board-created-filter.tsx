import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Button,
  DateRangePicker,
  Dialog,
  DialogContent,
  DialogTrigger,
  MOBILE_QUERY,
  Popover,
  PopoverContent,
  PopoverTrigger,
  addDays,
  cn,
  todayInVietnam,
  useMediaQuery,
  type DayRange,
  type DayRangePreset,
} from '@vet/ui'
import { POPOVER_ORIGIN, popoverEnter, slideLabel } from './board-motion'
import type { DesignBoardScope } from '../../types/design-board'

/** The day a range counts: the day the task was asked for (`from`, `to`) or the day it was approved (`done_from`, `done_to`). */
export type DateField = 'created' | 'done'

/** An order task is never approved: its done day is the day it was handed in. */
const fieldName = (field: DateField, scope?: DesignBoardScope) => (field === 'created' ? 'Ngày tạo' : scope === 'order' ? 'Ngày xong' : 'Ngày duyệt')
const FIELDS: readonly DateField[] = ['created', 'done']
const NAME = fieldName('created')
const DATE_BUTTON = 'board-date-button'

const dayOf = (day: string) => new Date(`${day}T00:00:00Z`)
const lastOfMonth = (day: string) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10)
const firstOfMonth = (day: string) => `${day.slice(0, 7)}-01`
/** The first day of the month `step` months from the one `day` is in. */
const monthFrom = (day: string, step: number) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + step, 1)).toISOString().slice(0, 10)
const monthsIn = (from: string, to: string) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1

export function createdPresets(today: string): DayRangePreset[] {
  const daysBack = (days: number) => ({ label: `${days} ngày qua`, from: addDays(today, 1 - days), to: today })
  const yesterday = addDays(today, -1)
  const lastMonth = monthFrom(today, -1)
  // The week starts on Monday, as the calendar of the picker does.
  const monday = addDays(today, -((dayOf(today).getUTCDay() + 6) % 7))
  return [
    { label: 'Hôm nay', from: today, to: today },
    { label: 'Hôm qua', from: yesterday, to: yesterday },
    daysBack(7),
    daysBack(30),
    { label: 'Tuần này', from: monday, to: today },
    { label: 'Tháng này', from: firstOfMonth(today), to: today },
    { label: 'Tháng trước', from: lastMonth, to: lastOfMonth(lastMonth) },
    { label: 'Năm nay', from: `${today.slice(0, 4)}-01-01`, to: today },
  ]
}

/** The day as "dd/mm", with the year when it is not this one. */
const shortDay = (day: string, withYear: boolean) => `${day.slice(8, 10)}/${day.slice(5, 7)}${withYear ? `/${day.slice(0, 4)}` : ''}`

/** The words of the button: the preset a range is, else its whole month, else its days (with the year once it is not this one); a range open at one end says which. */
export function createdLabel(from: string, to: string, presets: DayRangePreset[], name = NAME, today = todayInVietnam()): string {
  if (!from && !to) return name
  const preset = presets.find((entry) => entry.from === from && entry.to === to)
  if (preset) return preset.label
  if (from && to && from === firstOfMonth(from) && to === lastOfMonth(from)) return `Tháng ${from.slice(5, 7)}/${from.slice(0, 4)}`
  const year = today.slice(0, 4)
  const withYear = [from, to].some((day) => day && day.slice(0, 4) !== year)
  if (from && to) return from === to ? shortDay(from, withYear) : `${shortDay(from, withYear)} – ${shortDay(to, withYear)}`
  return from ? `Từ ${shortDay(from, withYear)}` : `Đến ${shortDay(to, withYear)}`
}

/** The presets that are a number of days: from the 1st to today they are still that many days (today, the last 7), and step by them. */
const DAY_PRESETS = ['Hôm nay', 'Hôm qua', '7 ngày qua', '30 ngày qua', 'Tuần này']

/** Whether a range is one or more calendar months (the current one counted from its first day to today, unless a preset of days names it), so it steps by months. */
export function wholeMonths(from: string, to: string, today: string): boolean {
  if (!from || !to || from !== firstOfMonth(from)) return false
  if (to === lastOfMonth(to)) return true
  if (to !== today) return false
  const named = createdPresets(today).find((entry) => entry.from === from && entry.to === to)
  return !named || !DAY_PRESETS.includes(named.label)
}

/**
 * The range one period before (`step` -1) or after (+1) this one, never past today, or null where there is none (an open range, or
 * nothing before it / after it). Whole calendar months move by whole months, so November becomes October and the 1st to
 * today of this month becomes last month; any other range moves by its own length in days.
 */
export function shiftRange(from: string, to: string, step: -1 | 1, today: string): DayRange | null {
  if (!from || !to) return null
  let next: DayRange
  if (wholeMonths(from, to, today)) {
    const months = monthsIn(from, to)
    const start = monthFrom(from, step * months)
    next = { from: start, to: lastOfMonth(monthFrom(start, months - 1)) }
  } else {
    const length = Math.round((dayOf(to).getTime() - dayOf(from).getTime()) / 86_400_000) + 1
    next = { from: addDays(from, step * length), to: addDays(to, step * length) }
  }
  if (next.from > today) return null
  return { from: next.from, to: next.to > today ? today : next.to }
}

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1)

/** The months of a year in one row: a click takes the whole month (the current one up to today). Arrow keys move over it, one tab stop. */
function MonthStrip({ from, to, today, onPick }: { from: string; to: string; today: string; onPick: (range: DayRange) => void }) {
  const thisYear = Number(today.slice(0, 4))
  const [year, setYear] = useState(() => Number((from || today).slice(0, 4)))
  const [stop, setStop] = useState(() => (from && Number(from.slice(0, 4)) === year ? Number(from.slice(5, 7)) : year === thisYear ? Number(today.slice(5, 7)) : 1))
  const row = useRef<HTMLDivElement>(null)
  const first = (month: number) => `${year}-${String(month).padStart(2, '0')}-01`
  const enabled = (month: number) => first(month) <= today
  // The tab stop stays on a month that can be picked when the year changes to one with fewer of them.
  const tab = Math.max(1, Math.min(stop, MONTHS.filter(enabled).length))
  const move = (to: number) => {
    const target = Math.max(1, Math.min(12, to))
    if (!enabled(target)) return
    setStop(target)
    row.current?.querySelectorAll<HTMLElement>('button')[target - 1]?.focus()
  }
  return (
    <div className="flex min-w-0 items-center gap-1 pb-2 mobile:px-4">
      <Button size="icon" variant="ghost" className="mobile:size-11" aria-label="Năm trước" onClick={() => setYear(year - 1)}>
        <ChevronLeft className="size-4" aria-hidden />
      </Button>
      <span className="w-10 text-center text-sm font-semibold tabular-nums">{year}</span>
      <Button size="icon" variant="ghost" className="mobile:size-11" aria-label="Năm sau" disabled={year >= thisYear} onClick={() => setYear(year + 1)}>
        <ChevronRight className="size-4" aria-hidden />
      </Button>
      <div
        ref={row}
        role="group"
        aria-label="Chọn tháng"
        className="grid min-w-0 flex-1 grid-cols-12 gap-0.5 mobile:grid-cols-6"
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          move(tab + (event.key === 'ArrowRight' ? 1 : -1))
        }}
      >
        {MONTHS.map((month) => {
          const start = first(month)
          const range = { from: start, to: start.slice(0, 7) === today.slice(0, 7) ? today : lastOfMonth(start) }
          const on = from === range.from && to === range.to
          return (
            <button
              key={month}
              type="button"
              aria-label={`Tháng ${month} năm ${year}`}
              aria-pressed={on}
              disabled={!enabled(month)}
              tabIndex={month === tab ? 0 : -1}
              onFocus={() => setStop(month)}
              onClick={() => onPick(range)}
              className={cn(
                'h-8 rounded-control text-sm transition-colors mobile:h-11',
                on ? 'bg-selected font-semibold text-heading' : 'text-secondary hover:bg-selected hover:text-heading',
                'disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent',
              )}
            >
              T{month}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * The date filter of the board: the days a task was asked for ("Ngày tạo") or approved ("Ngày duyệt", Vietnam time), both
 * ends included, one range at a time. The switch at the top of the picker says which; with a range set, it moves the
 * range to the other day. A popover on a computer and a sheet on a phone. With a range set, the button names it, one X
 * drops it and two arrows step it a period back or forward. `open` is the board's, so the D key opens it.
 */
export function CreatedDaysFilter({
  field,
  from,
  to,
  scope,
  open,
  onOpenChange,
  onChange,
}: {
  field: DateField
  from: string
  to: string
  scope?: DesignBoardScope
  open: boolean
  onOpenChange: (open: boolean) => void
  onChange: (field: DateField, range: DayRange) => void
}) {
  const phone = useMediaQuery(MOBILE_QUERY)
  const set = from !== '' || to !== ''
  // With no range there is nothing to move: the switch only remembers the person's choice for the next one.
  const [pick, setPick] = useState<DateField>(field)
  // The range set from outside (a link, a saved view, Back) says which day it counts: the switch follows it.
  const [seen, setSeen] = useState<DateField>(field)
  if (seen !== field) {
    setSeen(field)
    setPick(field)
  }
  const chosen = set ? field : pick
  const name = fieldName(chosen, scope)
  const today = todayInVietnam()
  const presets = createdPresets(today)
  const label = createdLabel(from, to, presets, name, today)
  const apply = (range: DayRange) => {
    onChange(chosen, range)
    onOpenChange(false)
  }
  const switchTo = (next: DateField) => {
    setPick(next)
    if (set && next !== field) onChange(next, { from, to })
  }
  // The label slides the way the period went; a change from anywhere else (a preset, a saved view) only shows.
  const sliding = useRef<-1 | 0 | 1>(0)
  const text = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (sliding.current && text.current) slideLabel(text.current, sliding.current)
    sliding.current = 0
  }, [label])
  const content = useRef<HTMLDivElement | null>(null)
  const contentRef = useCallback((element: HTMLDivElement | null) => {
    content.current = element
    popoverEnter(element)
  }, [])
  const previous = shiftRange(from, to, -1, today)
  const following = to < today ? shiftRange(from, to, 1, today) : null
  const months = wholeMonths(from, to, today)
  const step = (direction: -1 | 1) => {
    const range = direction < 0 ? previous : following
    if (!range) return
    sliding.current = direction
    onChange(field, range)
  }
  const picker = (
    <>
      <div role="group" aria-label="Lọc theo ngày" className="flex gap-1 pb-2 mobile:px-4">
        {FIELDS.map((entry) => (
          <Button key={entry} size="sm" className="mobile:h-11" variant={entry === chosen ? 'ink' : 'secondary'} aria-pressed={entry === chosen} onClick={() => switchTo(entry)}>
            {fieldName(entry, scope)}
          </Button>
        ))}
      </div>
      <MonthStrip from={from} to={to} today={today} onPick={apply} />
      <DateRangePicker from={from} to={to} today={today} presets={presets} onChange={apply} />
    </>
  )
  const trigger = (
    <Button id={DATE_BUTTON} size="sm" aria-keyshortcuts="D" aria-label={set ? `${name}: ${label}` : name} title={name} className={cn('mobile:h-11 min-w-0 mobile:flex-1 mobile:justify-start', set && 'border-heading')}>
      <CalendarDays className="size-4" aria-hidden />
      {set ? (
        <span className="flex min-w-0 items-baseline gap-1">
          <span className="text-secondary">{name}:</span>
          <span ref={text} className="truncate font-medium">
            {label}
          </span>
        </span>
      ) : (
        <span className="truncate">{label}</span>
      )}
      <ChevronDown className="size-4 text-secondary" aria-hidden />
    </Button>
  )
  return (
    <div role="group" aria-label="Ngày" className="flex min-w-0 items-center gap-0.5 mobile:w-full">
      {phone ? (
        <Dialog open={open} onOpenChange={onOpenChange}>
          <DialogTrigger asChild>{trigger}</DialogTrigger>
          <DialogContent title={name} placement="bottom" className="px-0">
            {picker}
          </DialogContent>
        </Dialog>
      ) : (
        <Popover open={open} onOpenChange={onOpenChange}>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent
            ref={contentRef}
            style={POPOVER_ORIGIN}
            aria-label={name}
            className="w-[560px] animate-none p-3"
            onOpenAutoFocus={(event) => {
              // The way in with the D key lands on the preset the range is, else on the switch Radix would pick.
              const preset = content.current?.querySelector<HTMLElement>('[aria-label="Chọn nhanh"] [aria-pressed="true"]')
              if (preset) {
                event.preventDefault()
                preset.focus()
              }
            }}
          >
            {picker}
          </PopoverContent>
        </Popover>
      )}
      {set ? (
        <>
          <Button
            size="icon"
            variant="ghost"
            className="mobile:size-11"
            aria-label={`Bỏ lọc ${name.toLowerCase()}`}
            title={`Bỏ lọc ${name.toLowerCase()}`}
            onClick={() => {
              onChange(field, { from: '', to: '' })
              // The X leaves with the range: the focus goes back to the button that opens the picker.
              requestAnimationFrame(() => document.getElementById(DATE_BUTTON)?.focus())
            }}
          >
            <X className="size-4" aria-hidden />
          </Button>
          <Button size="icon" variant="ghost" className="mobile:size-11" aria-label={months ? 'Tháng trước' : 'Kỳ trước'} title={months ? 'Tháng trước' : 'Kỳ trước'} disabled={!previous} onClick={() => step(-1)}>
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <Button size="icon" variant="ghost" className="mobile:size-11" aria-label={months ? 'Tháng sau' : 'Kỳ sau'} title={months ? 'Tháng sau' : 'Kỳ sau'} disabled={!following} onClick={() => step(1)}>
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </>
      ) : null}
    </div>
  )
}
