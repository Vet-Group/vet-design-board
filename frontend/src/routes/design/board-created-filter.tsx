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

const NAME = 'Ngày tạo'

export function createdPresets(today: string): DayRangePreset[] {
  const firstOfMonth = `${today.slice(0, 7)}-01`
  const lastMonthEnd = addDays(firstOfMonth, -1)
  const daysBack = (days: number) => ({ label: `${days} ngày qua`, from: addDays(today, 1 - days), to: today })
  return [
    { label: 'Hôm nay', from: today, to: today },
    daysBack(7),
    daysBack(30),
    { label: 'Tháng này', from: firstOfMonth, to: today },
    { label: 'Tháng trước', from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd },
  ]
}

const shortDay = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`

/** The words of the button: the preset a range is, else its days; a range open at one end says which. */
export function createdLabel(from: string, to: string, presets: DayRangePreset[]): string {
  if (!from && !to) return NAME
  const preset = presets.find((entry) => entry.from === from && entry.to === to)
  if (preset) return preset.label
  if (from && to) return from === to ? shortDay(from) : `${shortDay(from)} – ${shortDay(to)}`
  return from ? `Từ ${shortDay(from)}` : `Đến ${shortDay(to)}`
}

/** The range in words, as its chip says it: "Ngày tạo: 7 ngày qua". */
export const createdText = (from: string, to: string): string => `${NAME}: ${createdLabel(from, to, createdPresets(todayInVietnam()))}`

/**
 * "Ngày tạo" of the board: the days a task was asked for (Vietnam time), both ends included, in a popover on a computer
 * and a sheet on a phone, with a button that drops the range.
 */
export function CreatedDaysFilter({ from, to, onChange }: { from: string; to: string; onChange: (range: DayRange) => void }) {
  const phone = useMediaQuery(MOBILE_QUERY)
  const [open, setOpen] = useState(false)
  const today = todayInVietnam()
  const presets = createdPresets(today)
  const set = from !== '' || to !== ''
  const label = createdLabel(from, to, presets)
  const apply = (range: DayRange) => {
    onChange(range)
    setOpen(false)
  }
  const picker = <DateRangePicker from={from} to={to} today={today} presets={presets} onChange={apply} />
  const trigger = (
    <Button size="sm" aria-label={set ? `${NAME}: ${label}` : NAME} title={NAME} className={cn('mobile:h-11 min-w-0 mobile:flex-1 mobile:justify-start', set && 'border-fg')}>
      <CalendarDays className="size-4" aria-hidden />
      <span className="truncate">{label}</span>
    </Button>
  )
  return (
    <div className="flex min-w-0 items-center gap-1 mobile:w-full">
      {phone ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>{trigger}</DialogTrigger>
          <DialogContent title={NAME} placement="bottom" className="px-0">
            {picker}
          </DialogContent>
        </Dialog>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent aria-label={NAME} className="w-[440px]">
            {picker}
          </PopoverContent>
        </Popover>
      )}
      {set ? (
        <Button size="icon" variant="ghost" aria-label="Bỏ lọc ngày tạo" title="Bỏ lọc ngày tạo" onClick={() => onChange({ from: '', to: '' })}>
          <X className="size-4" aria-hidden />
        </Button>
      ) : null}
    </div>
  )
}
