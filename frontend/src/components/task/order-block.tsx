import { Link } from 'react-router-dom'
import { FieldRow, formatNumber, Notice, orderPath } from '@vet/ui'
import { skuLabel } from '../../lib/design-board-api'
import type { DesignBriefShape, DesignOrderSheet, DesignPrintSpec, DesignTaskFields, DesignTaskSheet } from '../../types/design-board'
import { Block, BriefLine, dash } from './brief'

/** The backgrounds a Print Spec asks for, in the words the catalogue of the Workspace uses. */
const BACKGROUND_LABEL: Record<string, string> = { transparent: 'nền trong suốt', any: 'nền bất kỳ' }

/** A Print Spec as a line: the size, the density, the background and the formats to draw at. */
export function specText(spec: DesignPrintSpec): string {
  const size = spec.min_width_px && spec.min_height_px ? `tối thiểu ${formatNumber(spec.min_width_px)}×${formatNumber(spec.min_height_px)} px` : null
  const dpi = spec.dpi ? `${formatNumber(spec.dpi)} DPI` : null
  const ratio = spec.aspect_ratio ? `tỷ lệ ${spec.aspect_ratio}` : null
  const background = spec.background ? (BACKGROUND_LABEL[spec.background] ?? spec.background) : null
  const formats = spec.formats?.split(',').map((format) => format.trim().toUpperCase()).filter(Boolean).join(', ')
  return [size, dpi, ratio, background, formats].filter(Boolean).join(' · ') || '—'
}

/** What a Print Spec asks besides its size and density, or null. */
export function specMore(spec: DesignPrintSpec): string | null {
  const background = spec.background ? (BACKGROUND_LABEL[spec.background] ?? spec.background) : null
  const formats = spec.formats?.split(',').map((format) => format.trim().toUpperCase()).filter(Boolean).join(', ')
  return [spec.aspect_ratio ? `tỷ lệ ${spec.aspect_ratio}` : null, background, formats].filter(Boolean).join(', ') || null
}

/** The shape of a customer's brief, in counts only: "3 thông tin của khách · 1 ảnh khách". */
export function briefShapeText(shape: DesignBriefShape | null | undefined, between = ' · '): string | null {
  if (!shape) return null
  const parts = [
    shape.fields ? `${formatNumber(shape.fields)} thông tin của khách` : null,
    shape.photos ? `${formatNumber(shape.photos)} ảnh khách` : null,
  ].filter(Boolean)
  return parts.length ? parts.join(between) : null
}

/** What an order task hands in (`design_order.submit_order`). */
const PRINT_FILE = '1 file PNG/JPG/PDF ≤ 50 MB đúng Print Spec'
export const ORDER_DELIVERS = `${PRINT_FILE}, hoặc ảnh xem trước + link NAS`

/**
 * Whether an order may be answered with a link on the NAS (`design_order.submit_order`): not for a fix of a task whose
 * file is in the order, where a link would leave the old file.
 */
export const takesNasLink = ({ task, rounds }: Pick<DesignTaskSheet, 'task' | 'rounds'>): boolean => !task.fix_requested || Boolean(rounds.at(-1)?.result_links)

export const orderDelivers = (data: Pick<DesignTaskSheet, 'task' | 'rounds'>): string => (takesNasLink(data) ? ORDER_DELIVERS : PRINT_FILE)

/**
 * "Mặt hàng": the item an order task draws the print file of, as the order shows it (read live, never copied onto the
 * task): the picture, what it is, the placement and the Print Specs. The customer's brief shows only to the person the
 * server gives it to (the designer who claimed the task, or whoever reads the customer's words on the line).
 */
export function OrderBlock({ task, order }: { task: DesignTaskFields; order: DesignOrderSheet | null }) {
  if (!order) {
    const shape = briefShapeText(task.brief_shape)
    return (
      <Block title="Mặt hàng">
        <FieldRow label="Vị trí in">{dash(task.placement)}</FieldRow>
        {shape ? <FieldRow label="Yêu cầu của khách">{shape}</FieldRow> : null}
        <FieldRow label="Cần giao">{ORDER_DELIVERS}</FieldRow>
        <Notice tone="info" title="Bạn không xem được mặt hàng của task này." />
      </Block>
    )
  }
  const brief = order.brief.filter((property) => !property.hidden)
  return (
    <Block title="Mặt hàng">
      {order.picture ? <img src={order.picture} alt={`Ảnh sản phẩm ${skuLabel(order.sku)}`} loading="lazy" referrerPolicy="no-referrer" className="max-h-48 w-fit max-w-full rounded-control border border-line object-contain" /> : null}
      {order.order ? (
        <FieldRow label="Số đơn">
          {order.order_open ? (
            <Link to={orderPath(order.order)} className="underline">
              {order.order}
            </Link>
          ) : (
            order.order
          )}
        </FieldRow>
      ) : null}
      <FieldRow label="SKU">{dash(order.sku)}</FieldRow>
      <FieldRow label="Sản phẩm">{dash([order.variant, order.colour, order.size].filter(Boolean).join(' · '))}</FieldRow>
      <FieldRow label="Vị trí in">{dash(task.placement)}</FieldRow>
      {order.print_specs.map((spec) => (
        <FieldRow key={spec.offering} label="Kích thước in">
          {specText(spec)}
        </FieldRow>
      ))}
      {brief.length ? (
        <FieldRow label="Yêu cầu của khách">
          <ul className="flex flex-col gap-1">
            {brief.map((property) => (
              <BriefLine key={property.name} name={property.name} value={property.value} />
            ))}
          </ul>
        </FieldRow>
      ) : null}
      <FieldRow label="Cần giao">{ORDER_DELIVERS}</FieldRow>
    </Block>
  )
}
