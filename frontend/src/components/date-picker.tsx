import { useState } from 'react'
import { Button, Popover, PopoverContent, todayInVietnam } from '@vet/ui'
import { calendarContent, DayCalendar, dayText, isDay, isMonth, MonthGrid, monthOf, monthText, PickerButton, shiftMonth } from './calendar'

interface PickerAria {
  id?: string
  'aria-label'?: string
  'aria-labelledby'?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}

/**
 * A day, for a filter or a field that takes a date and no time: a button that opens the month calendar of the deadline
 * (Monday first, today underlined). `value` is `YYYY-MM-DD` ("" for none); a day is picked in one click and the calendar
 * closes. `min` is the first day that can be picked (any day when not given). `clearable` adds the button that drops it.
 */
export function DatePicker({
  value,
  onChange,
  min,
  clearable = false,
  placeholder = 'Chọn ngày',
  disabled = false,
  className,
  ...aria
}: {
  value: string
  onChange: (value: string) => void
  min?: string
  clearable?: boolean
  placeholder?: string
  disabled?: boolean
  /** The classes of the box round the button, for its width. */
  className?: string
} & PickerAria) {
  const [open, setOpen] = useState(false)
  const today = todayInVietnam()
  const day = isDay(value) ? value : ''
  const pick = (next: string) => {
    onChange(next)
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PickerButton text={day ? dayText(day) : ''} placeholder={placeholder} disabled={disabled} className={className} onClear={clearable ? () => onChange('') : undefined} clearLabel="Bỏ ngày" {...aria} />
      <PopoverContent aria-label="Chọn ngày" {...calendarContent}>
        <div className="p-3">
          <DayCalendar value={day} min={min} today={today} onPick={pick} />
        </div>
        <div className="border-t border-divider px-3 py-2">
          <Button size="sm" variant="ghost" className="mobile:h-11" disabled={Boolean(min) && today < (min ?? '')} onClick={() => pick(today)}>
            Hôm nay
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * A month for a page that reads a month at a time (overview, points): a button that opens twelve months under a stepper of
 * the year, with "Tháng này" and "Tháng trước" over them. `value` is `YYYY-MM`; a month is picked in one click and the
 * list closes.
 */
export function MonthPicker({ value, onChange, className, ...aria }: { value: string; onChange: (value: string) => void; className?: string } & PickerAria) {
  const [open, setOpen] = useState(false)
  const current = monthOf(todayInVietnam())
  const month = isMonth(value) ? value : ''
  const pick = (next: string) => {
    onChange(next)
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PickerButton text={month ? monthText(month) : ''} placeholder="Chọn tháng" className={className} {...aria} />
      <PopoverContent aria-label="Chọn tháng" {...calendarContent}>
        <div role="group" aria-label="Chọn nhanh" className="flex flex-wrap gap-1.5 border-b border-divider p-2.5">
          {[
            { label: 'Tháng này', month: current },
            { label: 'Tháng trước', month: shiftMonth(current, -1) },
          ].map((choice) => (
            <Button key={choice.label} size="sm" className="mobile:h-11" variant={choice.month === month ? 'ink' : 'secondary'} aria-pressed={choice.month === month} onClick={() => pick(choice.month)}>
              {choice.label}
            </Button>
          ))}
        </div>
        <div className="p-3">
          <MonthGrid value={month} today={todayInVietnam()} onPick={pick} />
        </div>
      </PopoverContent>
    </Popover>
  )
}
