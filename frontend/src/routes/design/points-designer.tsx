import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Button, ErrorNotice, formatNumber, LoadingRows, OfflineNotice, type Query } from '@vet/ui'
import { TaskTile } from '../../components/task-tile'
import { designTaskPath, useDesignRows } from '../../lib/design-board-api'
import { TIER_LABEL, useDesignerMonth } from '../../lib/design-points-api'
import { shortDay } from '../../lib/due'
import { taskTitle } from '../../lib/task-look'
import type { DesignerMonth, DesignPointsRow } from '../../types/design-points'
import { DayChart } from './day-chart'
import { PaceBar } from './pace-bar'
import { Fold, WorkTables } from './points-parts'
import { categorySums, countedOf, daysOf, paceOf, points2, type Counted, type Pace } from './points-month'

/** How many of the last ones show before a day is picked. */
const RECENT = 8
const CARD = 'rounded-card border border-line bg-surface p-4'

/** How the month goes, in words. */
export function paceWords(row: DesignPointsRow, { due, daysLeft }: Pace): string {
  const { points, required_points: need } = row
  if (!(need > 0)) return 'Tháng này không có mức điểm phải đạt.'
  if (points >= need) return points > need ? `Đã đủ điểm tháng, dư ${formatNumber(points2(points - need))} điểm.` : 'Đã đủ điểm tháng.'
  const left = points2(need - points)
  if (due === null) return `Thiếu ${formatNumber(left)} điểm so với điểm cần.`
  if (!daysLeft) return `Còn thiếu ${formatNumber(left)} điểm, tháng đã hết ngày công.`
  const ahead = points2(points - due)
  const pace = ahead > 0 ? `Đang nhanh hơn nhịp cần ${formatNumber(ahead)} điểm.` : ahead === 0 ? 'Đang đúng nhịp cần.' : `Cần thêm ${formatNumber(points2(left / daysLeft))} điểm mỗi ngày công còn lại.`
  return `${pace} Còn ${formatNumber(left)} điểm cho ${formatNumber(daysLeft)} ngày công, tính cả hôm nay.`
}

const bonusWords = (row: DesignPointsRow): string => (row.tier === 'none' ? 'Chưa tới bậc thưởng.' : `${TIER_LABEL[row.tier]}, thưởng ${formatNumber(row.bonus_amount)} đ.`)

/** Their own month, for a person who reads nobody else's: how far it is, day by day, and where the points come from. */
export function DesignerPage({ month, row, linksBoard }: { month: string; row: DesignPointsRow; linksBoard: boolean }) {
  const detail = useDesignerMonth(month, row.designer)
  const pace = paceOf(month, row)
  const need = row.required_points
  const name = `tháng ${Number(month.slice(5))}`
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <section aria-label="Điểm của tháng" className={CARD}>
        <p className="m-0 text-[40px] font-semibold leading-none tracking-tight tabular-nums mobile:text-[34px]">
          {formatNumber(row.points)}
          <span className="text-[20px] font-normal tracking-normal text-muted mobile:text-[17px]">{need > 0 ? ` / ${formatNumber(need)} điểm ${name}` : ` điểm ${name}`}</span>
        </p>
        <p className="m-0 mt-2 text-[16px] text-pretty">{paceWords(row, pace)}</p>
        <p className="m-0 text-[14px] text-muted">{bonusWords(row)}</p>
        {need > 0 ? <PaceBar label={`Điểm ${name}`} points={row.points} need={need} due={pace.due} most={Math.max(need * 1.08, row.points)} /> : null}
      </section>
      <Detail key={month} month={month} row={row} pace={pace} detail={detail} linksBoard={linksBoard} />
    </div>
  )
}

function Detail({ month, row, pace, detail, linksBoard }: { month: string; row: DesignPointsRow; pace: Pace; detail: Query<DesignerMonth>; linksBoard: boolean }) {
  const [picked, setPicked] = useState<string | null>(null)
  const days = daysOf(month)
  // The pictures and names of the tasks: what a month counts comes with their SKU alone.
  const from = picked ?? days[0]!.day
  const to = picked ?? days.at(-1)!.day
  const rows = useDesignRows({ designer: row.designer, status: 'done', done_from: from, done_to: to }, 1, 'done_day desc', linksBoard)
  if (!detail.data) {
    if (detail.error)
      return (
        <div className="flex flex-col items-start gap-2">
          <ErrorNotice error={detail.error} />
          <Button onClick={detail.reload}>Thử lại</Button>
        </div>
      )
    return detail.offline ? <OfflineNotice onRetry={detail.reload} /> : <LoadingRows rows={6} />
  }
  const counted = countedOf(detail.data)
  if (!counted.length)
    return (
      <section className={`${CARD} px-6 py-12 text-center`}>
        <p className="m-0 text-[15px] font-semibold">Chưa có điểm nào trong tháng này</p>
        <p className="m-0 mt-1 text-[14px] text-muted">
          Điểm vào ngày thiết kế xong.
          {row.required_points > 0 ? ` Tháng ${Number(month.slice(5))} cần ${formatNumber(row.required_points)} điểm cho ${formatNumber(row.workdays)} ngày công.` : null}
        </p>
      </section>
    )
  const shown = picked ? counted.filter((one) => one.day === picked) : [...counted].reverse().slice(0, RECENT)
  const total = picked ? (detail.data.days.find((day) => day.day === picked)?.points ?? 0) : 0
  const byName = new Map(rows.data?.rows.map((task) => [task.name, task]))
  const sums = categorySums(counted)
  const { first, few, many } = detail.data.quality
  const all = first + few + many

  return (
    <>
      <section aria-labelledby="points-days" className={CARD}>
        <Head id="points-days" title="Từng ngày trong tháng">
          Mỗi khối là một thiết kế, cao theo điểm. Bấm một ngày để xem.
        </Head>
        <DayChart month={month} counted={counted} totals={detail.data.days} perDay={pace.perDay} picked={picked} onPick={setPicked} />
      </section>
      <div className="grid grid-cols-[minmax(0,1fr)_336px] items-start gap-4 mid:grid-cols-1">
        <section aria-labelledby="points-work" className={CARD}>
          <div className="flex items-start justify-between gap-3">
            <Head id="points-work" title={picked ? `Ngày ${picked.slice(8, 10)}/${picked.slice(5, 7)}` : 'Mới xong gần đây'}>
              {picked ? `${formatNumber(shown.length)} thiết kế, ${formatNumber(total)} điểm` : null}
            </Head>
            {picked ? (
              <Button size="sm" className="shrink-0 mobile:h-11" onClick={() => setPicked(null)}>
                Xem cả tháng
              </Button>
            ) : null}
          </div>
          <ul role="list" className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-3.5 gap-y-4 p-0 mobile:grid-cols-2">
            {shown.map((one) => (
              <CountedTile key={one.key} one={one} task={byName.get(one.key)} link={linksBoard} />
            ))}
          </ul>
        </section>
        <section aria-labelledby="points-from" className={CARD}>
          <Head id="points-from" title="Điểm đến từ đâu" />
          <ul className="m-0 grid list-none gap-3 p-0 text-[14px]">
            {sums.map((sum) => (
              <li key={sum.name}>
                <span className="flex justify-between gap-2">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{sum.name}</span>
                  <span className="font-semibold tabular-nums">{formatNumber(sum.points)}</span>
                </span>
                <span aria-hidden className="my-1 block h-1.5 rounded-[3px] bg-ink" style={{ width: `${sums[0]!.points > 0 ? (sum.points / sums[0]!.points) * 100 : 0}%` }} />
                <span className="text-[13px] text-muted">
                  {formatNumber(sum.count)} thiết kế{sum.each === null ? '' : `, mỗi cái ${formatNumber(sum.each)} điểm`}
                </span>
              </li>
            ))}
          </ul>
          {all ? (
            <div className="mt-3.5 border-t border-divider pt-3 text-[14px]">
              <p className="m-0 font-semibold">
                {formatNumber(first)} trong {formatNumber(all)} task xong ngay lần gửi đầu
              </p>
              <p className="m-0 text-[13px] text-muted">
                {formatNumber(few)} task gửi 2-3 lần, {formatNumber(many)} task trên 3 lần.
              </p>
            </div>
          ) : null}
        </section>
      </div>
      <section className={CARD}>
        <Fold title="Từng việc được tính điểm">
          <div className="grid grid-cols-1 gap-4">
            <WorkTables data={detail.data} linksBoard={linksBoard} />
          </div>
        </Fold>
      </section>
    </>
  )
}

function Head({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline gap-x-2.5">
      <h2 id={id} className="m-0 text-[16px] font-semibold">
        {title}
      </h2>
      {children ? <span className="text-[13px] text-muted">{children}</span> : null}
    </div>
  )
}

function CountedTile({ one, task, link }: { one: Counted; task: Parameters<typeof TaskTile>[0]['task'] | undefined; link: boolean }) {
  const title = task ? taskTitle(task) : one.code
  return (
    <TaskTile
      task={task ?? { name: one.key, cover: null, theme: one.code, category_name: one.category, sku: one.code }}
      title={
        one.task && link ? (
          <Link to={designTaskPath(one.task)} className="text-fg after:absolute after:inset-0 hover:text-fg">
            {title}
          </Link>
        ) : (
          title
        )
      }
      sub={one.category || 'Chưa có loại thiết kế'}
      foot={
        <>
          <span className="font-semibold tabular-nums">{formatNumber(one.points)} điểm</span>
          <span className="tabular-nums text-muted">{shortDay(one.day)}</span>
        </>
      }
    />
  )
}
