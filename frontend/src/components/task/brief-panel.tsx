import type { ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import { Link } from 'react-router-dom'
import { formatNumber, orderPath } from '@vet/ui'
import { isOrderTask } from '../../lib/design-board-api'
import { LEAST_SIZE, printSize } from '../../lib/file-facts'
import type { DesignBoardOptions, DesignOrderSheet, DesignPrintSpec, DesignTaskSheet as SheetData } from '../../types/design-board'
import { Pictures } from '../design-round-images'
import { FactList, type Fact } from '../fact-list'
import { BriefLine, larkData, Links } from './brief'
import { briefShapeText, specMore } from './order-block'
import { Panel } from './panel'

const LINK = 'font-medium text-fg underline decoration-line-strong underline-offset-2 hover:decoration-ink'

/** What the customer asked, only as far as the server sent it to this person. */
const customerLines = (order: DesignOrderSheet | null) => (order?.brief ?? []).filter((property) => !property.hidden)

/** "Khách ghi", or "<người> yêu cầu": what to draw and the pictures to draw from; then the facts the work needs. */
export function BriefPanel({ data, options, requester }: { data: SheetData; options: DesignBoardOptions | null; /** Who asked, by name; null when the task does not say. */ requester: string | null }) {
  const { task } = data
  return (
    <>
      <Panel title={isOrderTask(task) ? 'Khách ghi' : requester ? `${requester} yêu cầu` : 'Yêu cầu'}>
        <div className="grid gap-3 text-[14px] leading-[21px]">
          <Request data={data} />
          {task.reference_links ? (
            <Part label="Link tham khảo">
              <Links text={task.reference_links} />
            </Part>
          ) : null}
          {data.reference_files.length ? (
            <Part label="Ảnh tham khảo">
              <Pictures pictures={data.reference_files.map((url, index) => ({ url, label: `Ảnh tham khảo ${index + 1}` }))} />
            </Part>
          ) : null}
          {task.note ? (
            <Part label="Ghi chú">
              <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{task.note}</span>
            </Part>
          ) : null}
        </div>
      </Panel>
      <Panel title="Thông tin để làm">
        <FactList plain rows={facts(data, options)} />
      </Panel>
    </>
  )
}

function Request({ data }: { data: SheetData }) {
  const { task, order } = data
  const lines = customerLines(order)
  const words = task.request_text ? <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{task.request_text}</p> : null
  const quiet = (said: string) => <p className="m-0 text-muted">{said}</p>
  if (!isOrderTask(task)) return words ?? quiet('Chưa có nội dung yêu cầu.')
  if (lines.length)
    return (
      <>
        {words}
        <ul className="m-0 list-none divide-y divide-divider p-0">
          {lines.map((line) => (
            <BriefLine key={line.name} name={line.name} value={line.value} />
          ))}
        </ul>
      </>
    )
  const shape = briefShapeText(task.brief_shape, ' và ')
  return (
    <>
      {words}
      {shape ? quiet(`Có ${shape}.`) : null}
      {task.status === 'todo' ? quiet('Nhận việc để xem yêu cầu của khách.') : shape ? quiet('Bạn không xem được nội dung khách gửi.') : words ? null : quiet('Khách không gửi yêu cầu riêng.')}
    </>
  )
}

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="text-[13.5px]">
      <div className="mb-1 text-[13px] text-muted">{label}</div>
      {children}
    </div>
  )
}

/** The size to draw at, what else the Print Spec asks, and the way to the template. */
function PrintSize({ specs }: { specs: readonly DesignPrintSpec[] }) {
  return (
    <>
      {specs.map((spec) => {
        const [size, more] = [printSize([spec]), specMore(spec)]
        return (
          <span key={spec.offering} className="block tabular-nums">
            {size ?? more ?? 'Không ghi cỡ'}
            {size && more ? <span className="block text-[12.5px] text-muted">{more}</span> : null}
          </span>
        )
      })}
      <Link to="/catalog-lookup" target="_blank" rel="noreferrer" className={`${LINK} mt-0.5 inline-flex items-center gap-1 text-[12.5px] mobile:min-h-11`}>
        Khuôn in
        <ExternalLink className="size-3.5" aria-hidden />
      </Link>
    </>
  )
}

function facts({ task, order }: SheetData, options: DesignBoardOptions | null): (Fact | null)[] {
  const isOrder = isOrderTask(task)
  const category = [...(options?.categories ?? []), ...(options?.order_categories ?? [])].find((entry) => entry.name === task.category)?.category_name ?? task.category
  const store = options?.stores.find((entry) => entry.name === task.design_store)?.label || task.design_store
  const lark = larkData(task.legacy_data)
  const product = [order?.variant, order?.colour, order?.size].filter(Boolean).join(', ') || task.product
  const sku = order?.sku || task.sku
  const mono = (text: string) => <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{text}</span>
  return [
    product ? ['Sản phẩm', product] : null,
    order?.blank_variant ? ['Blank', order.blank_variant] : null,
    task.placement ? ['Placement', task.placement] : null,
    order?.print_specs.length ? ['Cỡ in', <PrintSize specs={order.print_specs} />] : !isOrder && task.work_type !== 'video' && !task.is_legacy ? ['Tối thiểu', <span className="tabular-nums">{LEAST_SIZE}</span>] : null,
    order?.order
      ? [
          'Đơn',
          order.order_open ? (
            <Link to={orderPath(order.order)} className={LINK}>
              {mono(order.order)}
            </Link>
          ) : (
            mono(order.order)
          ),
        ]
      : null,
    sku ? ['SKU', mono(sku)] : null,
    store ? ['Store', store] : null,
    category ? ['Loại', category] : null,
    task.personalized ? ['Cá nhân hoá', 'Có'] : null,
    task.quantity && task.quantity !== 1 ? ['Số lượng', formatNumber(task.quantity)] : null,
    // The foot of the page says what a task earned; one from Lark has no foot.
    task.is_legacy && task.status === 'done' && task.points !== null ? ['Điểm', formatNumber(task.points)] : null,
    ['Mã task', mono(task.name)],
    lark.level ? ['Cấp độ', lark.level] : null,
    lark.result_link ? ['Link kết quả', <Links text={lark.result_link} />] : null,
  ]
}
