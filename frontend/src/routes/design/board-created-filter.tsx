import { CalendarDays, X } from 'lucide-react'
import { useState } from 'react'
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
import type { DesignBoardScope } from '../../types/design-board'

/** The day a range counts: the day the task was asked for (`from`, `to`) or the day it was approved (`done_from`, `done_to`). */
export type DateField = 'created' | 'done'

/** An order task is never approved: its done day is the day it was handed in. */
const fieldName = (field: DateField, scope?: DesignBoardScope) => (field === 'created' ? 'Ngày tạo' : scope === 'order' ? 'Ngày xong' : 'Ngày duyệt')
const FIELDS: readonly DateField[] = ['created', 'done']
const NAME = fieldName('created')
/** Months before the last one that have a preset of their own. */
const EARLIER_MONTHS = 2

export function createdPresets(today: string): DayRangePreset[] {
  const firstOfMonth = `${today.slice(0, 7)}-01`
  const daysBack = (days: number) => ({ label: `${days} ngày qua`, from: addDays(today, 1 - days), to: today })
  const months: DayRangePreset[] = []
  let end = addDays(firstOfMonth, -1)
  for (let back = 0; back <= EARLIER_MONTHS; back++) {
    const from = `${end.slice(0, 7)}-01`
    months.push({ label: back === 0 ? 'Tháng trước' : `Tháng ${end.slice(5, 7)}/${end.slice(0, 4)}`, from, to: end })
    end = addDays(from, -1)
  }
  return [{ label: 'Hôm nay', from: today, to: today }, daysBack(7), daysBack(30), { label: 'Tháng này', from: firstOfMonth, to: today }, ...months]
}

const shortDay = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`

/** The words of the button: the preset a range is, else its days; a range open at one end says which. */
export function createdLabel(from: string, to: string, presets: DayRangePreset[], name = NAME): string {
  if (!from && !to) return name
  const preset = presets.find((entry) => entry.from === from && entry.to === to)
  if (preset) return preset.label
  if (from && to) return from === to ? shortDay(from) : `${shortDay(from)} – ${shortDay(to)}`
  return from ? `Từ ${shortDay(from)}` : `Đến ${shortDay(to)}`
}

/** The range in words, as its chip says it: "Ngày tạo: 7 ngày qua". */
export const createdText = (from: string, to: string, field: DateField = 'created', scope?: DesignBoardScope): string =>
  `${fieldName(field, scope)}: ${createdLabel(from, to, createdPresets(todayInVietnam()), fieldName(field, scope))}`

/**
 * The date filter of the board: the days a task was asked for ("Ngày tạo") or approved ("Ngày duyệt", Vietnam time), both
 * ends included, one range at a time. The switch at the top of the picker says which; with a range set, it moves the
 * range to the other day. A popover on a computer and a sheet on a phone, with a button that drops the range.
 */
export function CreatedDaysFilter({ field, from, to, scope, onChange }: { field: DateField; from: string; to: string; scope?: DesignBoardScope; onChange: (field: DateField, range: DayRange) => void }) {
  const phone = useMediaQuery(MOBILE_QUERY)
  const [open, setOpen] = useState(false)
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
  const label = createdLabel(from, to, presets, name)
  const apply = (range: DayRange) => {
    onChange(chosen, range)
    setOpen(false)
  }
  const switchTo = (next: DateField) => {
    setPick(next)
    if (set && next !== field) onChange(next, { from, to })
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
      <DateRangePicker from={from} to={to} today={today} presets={presets} onChange={apply} />
    </>
  )
  const trigger = (
    <Button size="sm" aria-label={set ? `${name}: ${label}` : name} title={name} className={cn('mobile:h-11 min-w-0 mobile:flex-1 mobile:justify-start', set && 'border-fg')}>
      <CalendarDays className="size-4" aria-hidden />
      <span className="truncate">{label}</span>
    </Button>
  )
  return (
    <div className="flex min-w-0 items-center gap-1 mobile:w-full">
      {phone ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>{trigger}</DialogTrigger>
          <DialogContent title={name} placement="bottom" className="px-0">
            {picker}
          </DialogContent>
        </Dialog>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent aria-label={name} className="w-[440px]">
            {picker}
          </PopoverContent>
        </Popover>
      )}
      {set ? (
        <Button size="icon" variant="ghost" aria-label={`Bỏ lọc ${name.toLowerCase()}`} title={`Bỏ lọc ${name.toLowerCase()}`} onClick={() => onChange(field, { from: '', to: '' })}>
          <X className="size-4" aria-hidden />
        </Button>
      ) : null}
    </div>
  )
}
