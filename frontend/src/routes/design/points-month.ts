import { todayInVietnam } from '@vet/ui'
import type { DesignerMonth, DesignPointsRow } from '../../types/design-points'

/** Points are kept to the hundredth; a sum of them in the browser may drift past that. */
export const points2 = (value: number): number => Math.round(value * 100) / 100

/** From this month on a Saturday is half a workday (`core.design_points.HALF_SATURDAYS_FROM`). */
const HALF_SATURDAYS_FROM = '2026-11'
/** From this month on a Saturday asks for 4 points where a weekday asks for 7.5.
 * shortcut: the default numbers of the board's settings; send them with the month if the settings ever change. */
const SATURDAY_POINTS_FROM = '2026-12'
const SATURDAY_SHARE = 4 / 7.5

/** Each day of a month (`YYYY-MM`), with the part of a workday it is (1, 0.5 or 0) and the part of a weekday's points
 * it asks for. */
export function daysOf(month: string): { day: string; work: number; share: number }[] {
  const [year = 0, number = 1] = month.split('-').map(Number)
  const count = new Date(Date.UTC(year, number, 0)).getUTCDate()
  return Array.from({ length: count }, (_, index) => {
    const weekday = new Date(Date.UTC(year, number - 1, index + 1)).getUTCDay()
    const work = weekday === 0 ? 0 : weekday === 6 && month >= HALF_SATURDAYS_FROM ? 0.5 : 1
    const share = weekday === 6 && month >= SATURDAY_POINTS_FROM ? SATURDAY_SHARE : work
    return { day: `${month}-${String(index + 1).padStart(2, '0')}`, work, share }
  })
}

const workOf = (days: readonly { work: number }[]) => days.reduce((sum, { work }) => sum + work, 0)
const shareOf = (days: readonly { share: number }[]) => days.reduce((sum, { share }) => sum + share, 0)

export interface Pace {
  /** What a weekday asks for; 0 when the month asks for nothing. */
  perDay: number
  /** What the workdays before today ask for; null when the month is not this one, so there is no pace to keep. */
  due: number | null
  /** Workdays left, today with them. */
  daysLeft: number
}

/** The pace a designer's month asks for: the required points spread over the workdays of their row. */
export function paceOf(month: string, row: Pick<DesignPointsRow, 'required_points' | 'workdays' | 'override_workdays'>, now: Date = new Date()): Pace {
  const today = todayInVietnam(now)
  const days = daysOf(month)
  // Workdays set by hand all ask for a weekday's points (`core.design_points.required`).
  const shares = row.workdays + (row.override_workdays ? 0 : shareOf(days) - workOf(days))
  const perDay = row.required_points > 0 && row.workdays > 0 ? row.required_points / shares : 0
  if (month !== today.slice(0, 7) || !perDay) return { perDay, due: null, daysLeft: 0 }
  const before = days.filter(({ day }) => day < today)
  return { perDay, due: points2(Math.min(row.required_points, perDay * shareOf(before))), daysLeft: workOf(days) - workOf(before) }
}

/** The parts a day is stacked from, bottom to top. A request bound to an order is not a task of the board. */
export const PARTS = ['order', 'design', 'video', 'request'] as const
export type Part = (typeof PARTS)[number]
export const PART_LABEL: Record<Part, string> = { order: 'Trả đơn', design: 'Mẫu store, công ty', video: 'Video', request: 'Yêu cầu theo đơn' }

/** One thing the month counts, a task or a request. */
export interface Counted {
  key: string
  part: Part
  /** The task to open; null for a request. */
  task: string | null
  code: string
  category: string | null
  points: number
  day: string
}

const partOf = (type: string): Part => (type === 'order' || type === 'video' ? type : 'design')

/** All a month counts, by day, and in a day by part. */
export function countedOf({ tasks, requests }: Pick<DesignerMonth, 'tasks' | 'requests'>): Counted[] {
  const all: Counted[] = [
    ...tasks.map((task) => ({ key: task.name, part: partOf(task.work_type), task: task.name, code: task.sku || task.name, category: task.category_name, points: task.points, day: task.day })),
    ...requests.map((request) => ({ key: request.name, part: 'request' as const, task: null, code: request.design, category: request.category_name, points: request.points, day: request.day })),
  ]
  return all.sort((a, b) => a.day.localeCompare(b.day) || PARTS.indexOf(a.part) - PARTS.indexOf(b.part))
}

export interface CategorySum {
  name: string
  count: number
  points: number
  /** What each is worth, when all are worth the same. */
  each: number | null
}

/** Where the points come from, the design type that gave the most first. */
export function categorySums(counted: readonly Counted[]): CategorySum[] {
  const sums = new Map<string, CategorySum>()
  for (const { category, points } of counted) {
    const name = category || 'Chưa có loại thiết kế'
    const sum = sums.get(name)
    sums.set(name, sum ? { ...sum, count: sum.count + 1, points: points2(sum.points + points), each: sum.each === points ? points : null } : { name, count: 1, points, each: points })
  }
  return [...sums.values()].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'vi'))
}
