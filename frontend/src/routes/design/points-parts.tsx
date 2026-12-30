import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { formatDate, formatNumber } from '@vet/ui'
import { designTaskPath, skuLabel } from '../../lib/design-board-api'
import type { DesignerMonth } from '../../types/design-points'
import { points2 } from './points-month'

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-2 text-[13px]">
      <dt className="w-40 flex-none text-muted">{label}</dt>
      <dd className="m-0 min-w-0 tabular-nums">{children}</dd>
    </div>
  )
}

/** A part of the page that opens on a press (a native disclosure): its title alone until then. */
export function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details>
      <summary className="cursor-pointer text-[13px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-fg mobile:min-h-11 mobile:content-center">{title}</summary>
      <div className="pt-1.5">{children}</div>
    </details>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-1.5">
      <h3 className="m-0 text-[13px] font-semibold">{title}</h3>
      {children}
    </section>
  )
}

const cellClass = 'border-b border-divider px-2 py-1.5 text-left font-normal'

type WorkRow = { key: string; code: string | null; task: string | null; category: string | null; points: number; day: string; rounds: number | null }

/** The work one list counts, with its own points subtotal. An order-bound request has a design code, no board task and no submissions. */
function WorkTable({ title, rows, linksBoard, bound }: { title: string; rows: WorkRow[]; linksBoard: boolean; bound: boolean }) {
  return (
    <Block title={title}>
      {rows.length === 0 ? (
        <p className="m-0 text-[13px] text-muted">—</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead className="text-muted">
              <tr>
                <th className={cellClass}>{bound ? 'Mã thiết kế' : 'SKU'}</th>
                <th className={cellClass}>Loại thiết kế</th>
                <th className={`${cellClass} text-right`}>Điểm</th>
                <th className={cellClass}>Ngày xong</th>
                {bound ? null : <th className={`${cellClass} text-right`}>Lần gửi</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.key}>
                  <td className="border-b border-divider px-2 py-1.5 font-mono [word-break:break-all]">
                    {!bound && item.task && linksBoard ? (
                      <Link to={designTaskPath(item.task)} className="underline">
                        {skuLabel(item.code)}
                      </Link>
                    ) : (
                      skuLabel(item.code)
                    )}
                  </td>
                  <td className="border-b border-divider px-2 py-1.5 [overflow-wrap:anywhere]">{item.category ?? '—'}</td>
                  <td className="border-b border-divider px-2 py-1.5 text-right tabular-nums">{formatNumber(item.points)}</td>
                  <td className="whitespace-nowrap border-b border-divider px-2 py-1.5 tabular-nums">{formatDate(item.day)}</td>
                  {bound ? null : <td className="border-b border-divider px-2 py-1.5 text-right tabular-nums">{item.rounds ?? '—'}</td>}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <th scope="row" className="px-2 py-1.5 text-left font-semibold" colSpan={2}>
                  Tổng điểm
                </th>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatNumber(points2(rows.reduce((sum, item) => sum + item.points, 0)))}</td>
                <td colSpan={bound ? 1 : 2} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Block>
  )
}

/** The two lists a month is counted from. */
export function WorkTables({ data, linksBoard }: { data: DesignerMonth; linksBoard: boolean }) {
  const tasks = data.tasks.map((task) => ({ key: task.name, code: task.sku, task: task.name, category: task.category_name, points: task.points, day: task.day, rounds: task.rounds || null }))
  const requests = data.requests.map((request) => ({ key: request.name, code: request.design, task: null, category: request.category_name, points: request.points, day: request.day, rounds: null }))
  return (
    <>
      <WorkTable title="Task thiết kế" rows={tasks} linksBoard={linksBoard} bound={false} />
      <WorkTable title="Yêu cầu theo đơn" rows={requests} linksBoard={linksBoard} bound />
    </>
  )
}
