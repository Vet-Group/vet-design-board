import { useEffect, useState } from 'react'
import { addDays, formatNumber, parseServerDatetime, todayInVietnam } from '@vet/ui'

const MINUTE_MS = 60_000
/** Up to two days a span is said in hours. */
const HOURS_UNTIL = 48
/** How close to its deadline a task stands out, as the server's `flow.URGENT_WITHIN`. */
const SOON_MS = 6 * 60 * MINUTE_MS

/** How far a deadline is: "trễ 34 giờ", "còn 2 ngày", in whole units rounded down. Empty without a deadline. */
export function dueNote(deadline: string | null, now: Date = new Date()): string {
  if (!deadline) return ''
  const left = parseServerDatetime(deadline).getTime() - now.getTime()
  const minutes = Math.floor(Math.abs(left) / MINUTE_MS)
  if (minutes === 0) return 'đến hạn'
  const hours = Math.floor(minutes / 60)
  const span = minutes < 60 ? `${minutes} phút` : hours < HOURS_UNTIL ? `${hours} giờ` : `${formatNumber(Math.floor(hours / 24))} ngày`
  return `${left < 0 ? 'trễ' : 'còn'} ${span}`
}

/** Where a deadline stands on the time axis. A day is a day of Vietnam: the server's datetimes are written in its time. */
export type DueGroup = 'late' | 'today' | 'tomorrow' | 'later' | 'none'

export function dueGroup(deadline: string | null, now: Date): DueGroup {
  if (!deadline) return 'none'
  if (parseServerDatetime(deadline).getTime() < now.getTime()) return 'late'
  const day = deadline.slice(0, 10)
  const today = todayInVietnam(now)
  if (day <= today) return 'today'
  return day === addDays(today, 1) ? 'tomorrow' : 'later'
}

export const isDueSoon = (deadline: string | null, now: Date): boolean => {
  const left = deadline ? parseServerDatetime(deadline).getTime() - now.getTime() : -1
  return left >= 0 && left <= SOON_MS
}

/** "T5 24/12" for a `YYYY-MM-DD` day. */
export function dayLabel(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  return `${weekday === 0 ? 'CN' : `T${weekday + 1}`} ${day.slice(8, 10)}/${day.slice(5, 7)}`
}

/** "24/12 15:00" for a server datetime; with its year when that is not this one. */
export function shortDue(deadline: string, now: Date = new Date()): string {
  const [year, month, day] = deadline.slice(0, 10).split('-')
  return `${day}/${month}${year === todayInVietnam(now).slice(0, 4) ? '' : `/${year}`} ${deadline.slice(11, 16)}`
}

/** "24/12" for a `YYYY-MM-DD` day; with its year when that is not this one. */
export const shortDay = (day: string, now: Date = new Date()): string => shortDue(day.slice(0, 10), now).trim()

/** The time, moved on at each new minute. */
export function useMinute(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), MINUTE_MS - (now.getTime() % MINUTE_MS))
    return () => clearTimeout(timer)
  }, [now])
  return now
}

/** Calls `run` every `ms` while the tab is shown. */
export function useWhileShown(run: () => void, ms: number) {
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') run()
    }, ms)
    return () => clearInterval(timer)
  }, [run, ms])
}
