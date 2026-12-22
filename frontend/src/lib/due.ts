import { formatNumber, formatServerDayTime, parseServerDatetime } from '@vet/ui'

const MINUTE_MS = 60_000
/** Up to two days a span is said in hours. */
const HOURS_UNTIL = 48

/** "21/12 17:00", in Vietnam time. */
export const dueText = (deadline: string): string => formatServerDayTime(deadline).replace(/\/\d{4} /, ' ')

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
