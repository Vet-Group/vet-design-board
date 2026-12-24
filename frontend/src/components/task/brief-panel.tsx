import type { ReactNode } from 'react'
import { Copy, ExternalLink } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button, formatNumber, formatServerDatetime, formatServerDayTime, orderPath } from '@vet/ui'
import { DESIGN_PRIORITY_LABEL, isOrderTask } from '../../lib/design-board-api'
import { workStatusOf } from '../../lib/task-look'
import type { DesignBoardOptions, DesignOrderSheet, DesignPriority, DesignTaskSheet as SheetData } from '../../types/design-board'
import { Pictures } from '../design-round-images'
import type { NameOf } from '../design-task-decide-dialogs'
import { FactList, type Fact } from '../fact-list'
import { BriefLine, larkData, Links, PriorityControl } from './brief'
import { briefShapeText, orderDelivers, specText } from './order-block'
import { Panel } from './panel'

const LINK = 'font-medium text-fg underline decoration-line-strong underline-offset-2 hover:decoration-ink'

/** What the customer asked, only as far as the server sent it to this person. */
const customerLines = (order: DesignOrderSheet | null) => (order?.brief ?? []).filter((property) => !property.hidden)

/** The request as plain text, to paste into a drawing program. */
function requestText({ task, order }: SheetData): string {
  return [task.request_text, ...customerLines(order).map((line) => `${line.name}: ${line.value}`)].filter(Boolean).join('\n')
}

/** "Khách yêu cầu" or "Yêu cầu": what to draw, the pictures to draw from, then the facts of the task. */
export function BriefPanel({
  data,
  options,
  nameOf,
  onPriority,
  onSay,
}: {
  data: SheetData
  options: DesignBoardOptions | null
  nameOf: NameOf
  onPriority: (priority: DesignPriority) => Promise<boolean>
  onSay: (message: string) => void
}) {
  const { task } = data
  const isOrder = isOrderTask(task)
  const text = requestText(data)
  const copy = () =>
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => onSay('Đã chép yêu cầu.'),
        () => onSay('Không chép được. Hãy bôi đen chữ để chép tay.'),
      )
  return (
    <Panel
      title={isOrder ? 'Khách yêu cầu' : 'Yêu cầu'}
      aside={
        text ? (
          <Button variant="ghost" size="icon" className="-mr-2 size-8 mobile:size-11" aria-label="Chép yêu cầu" title="Chép yêu cầu" onClick={copy}>
            <Copy className="size-4" aria-hidden />
          </Button>
        ) : null
      }
    >
      <div className="px-4 pb-2 pt-3">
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
        <FactList rows={facts(data, options, nameOf, onPriority)} />
      </div>
    </Panel>
  )
}

function Request({ data }: { data: SheetData }) {
  const { task, order } = data
  const lines = customerLines(order)
  const words = task.request_text ? <p className="m-0 mb-3 whitespace-pre-wrap text-[15px] leading-6 [overflow-wrap:anywhere]">{task.request_text}</p> : null
  const quiet = (said: string) => <p className="m-0 mb-2 text-[13.5px] text-muted">{said}</p>
  if (!isOrderTask(task)) return words ?? quiet('Chưa có nội dung yêu cầu.')
  if (lines.length)
    return (
      <>
        {words}
        <ul className="m-0 mb-3 flex list-none flex-col gap-1.5 p-0 text-[15px] leading-6">
          {lines.map((line) => (
            <BriefLine key={line.name} name={line.name} value={line.value} />
          ))}
        </ul>
      </>
    )
  const shape = briefShapeText(task.brief_shape)
  return (
    <>
      {words}
      {shape ? quiet(`Có ${shape.replace(' · ', ' và ')}.`) : null}
      {task.status === 'todo' ? quiet('Nhận việc để xem yêu cầu và ảnh của khách.') : shape ? quiet('Bạn không xem được nội dung khách gửi.') : words ? null : quiet('Khách không gửi yêu cầu riêng.')}
    </>
  )
}

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mb-3 text-[13.5px]">
      <div className="mb-1.5 text-[12.5px] text-muted">{label}</div>
      {children}
    </div>
  )
}

function facts({ task, order, rounds, actions }: SheetData, options: DesignBoardOptions | null, nameOf: NameOf, onPriority: (priority: DesignPriority) => Promise<boolean>): (Fact | null)[] {
  const isOrder = isOrderTask(task)
  const category = [...(options?.categories ?? []), ...(options?.order_categories ?? [])].find((entry) => entry.name === task.category)?.category_name ?? task.category
  const store = options?.stores.find((entry) => entry.name === task.design_store)?.label || task.design_store
  const lastDesigner = rounds.at(-1)?.designer
  const lark = larkData(task.legacy_data)
  const item = [order?.variant, order?.colour, order?.size].filter(Boolean).join(', ')
  return [
    order?.print_specs.length
      ? [
          'Print Spec',
          <>
            {order.print_specs.map((spec) => (
              <span key={spec.offering} className="block">
                {specText(spec)}
              </span>
            ))}
            <Link to="/catalog-lookup" target="_blank" rel="noreferrer" className={`${LINK} mt-0.5 inline-flex items-center gap-1 text-[12.5px] mobile:min-h-11`}>
              Khuôn in
              <ExternalLink className="size-3.5" aria-hidden />
            </Link>
          </>,
        ]
      : null,
    isOrder ? ['Placement', task.placement || '—'] : null,
    order?.blank_variant ? ['Blank', order.blank_variant] : null,
    item ? ['Sản phẩm', item] : task.product ? ['Sản phẩm', task.product] : null,
    ['SKU', <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{order?.sku || task.sku || '—'}</span>],
    order?.order
      ? [
          'Số đơn',
          order.order_open ? (
            <Link to={orderPath(order.order)} className={LINK}>
              {order.order}
            </Link>
          ) : (
            order.order
          ),
        ]
      : null,
    isOrder && actions.submit.allowed ? ['Cần giao', orderDelivers({ task, rounds })] : null,
    category ? ['Loại thiết kế', category] : null,
    task.personalized ? ['Cá nhân hoá', 'Có'] : null,
    task.quantity && task.quantity !== 1 ? ['Số lượng', formatNumber(task.quantity)] : null,
    ['Mức ưu tiên', actions.priority.allowed ? <PriorityControl value={task.priority} onSave={onPriority} /> : DESIGN_PRIORITY_LABEL[task.priority]],
    ['Store', store],
    ['Người yêu cầu', task.requested_by ? <span title={task.requested_at ? formatServerDatetime(task.requested_at) : undefined}>{[nameOf(task.requested_by), task.requested_at ? formatServerDayTime(task.requested_at) : null].filter(Boolean).join(', ')}</span> : '—'],
    ['Designer', task.designer ? nameOf(task.designer) : 'Chưa ai nhận'],
    task.first_designer && task.first_designer !== task.designer ? ['Designer đầu tiên', nameOf(task.first_designer)] : null,
    lastDesigner && lastDesigner !== task.designer ? ['Designer gần nhất', nameOf(lastDesigner)] : null,
    // Points are pay: only once the task is done, with no fix asked of it, are they what it earns.
    workStatusOf(task) === 'done' && task.points !== null ? ['Điểm', formatNumber(task.points)] : null,
    ['Mã task', <span className="font-mono text-[12.5px]">{task.name}</span>],
    lark.level ? ['Cấp độ', lark.level] : null,
    lark.result_link ? ['Link kết quả', <Links text={lark.result_link} />] : null,
  ]
}
