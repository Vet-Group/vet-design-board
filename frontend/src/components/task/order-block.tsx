import { Link } from 'react-router-dom'
import { FieldRow, formatNumber, Notice, orderPath } from '@vet/ui'
import { skuLabel } from '../../lib/design-board-api'
import type { DesignBriefShape, DesignOrderSheet, DesignPrintSpec, DesignTaskFields } from '../../types/design-board'
import { Block, BriefLine, dash } from './brief'

/** A Print Spec as a line: the size, the density, the background and the formats to draw at. */
export function specText(spec: DesignPrintSpec): string {
  const size = spec.min_width_px && spec.min_height_px ? `tối thiểu ${formatNumber(spec.min_width_px)}×${formatNumber(spec.min_height_px)} px` : null
  const dpi = spec.dpi ? `${formatNumber(spec.dpi)} DPI` : null
  const ratio = spec.aspect_ratio ? `tỷ lệ ${spec.aspect_ratio}` : null
  return [size, dpi, ratio, spec.background, spec.formats].filter(Boolean).join(' · ') || '—'
}

/** The shape of a customer's brief, in counts only: "3 thông tin của khách · 1 ảnh khách". */
export function briefShapeText(shape: DesignBriefShape | null | undefined): string | null {
  if (!shape) return null
  const parts = [
    shape.fields ? `${formatNumber(shape.fields)} thông tin của khách` : null,
    shape.photos ? `${formatNumber(shape.photos)} ảnh khách` : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/** What an order task hands in (`design_order.submit_order`). */
export const ORDER_DELIVERS = '1 file PNG/JPG/PDF ≤ 50 MB đúng Print Spec, hoặc ảnh xem trước + link NAS'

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
