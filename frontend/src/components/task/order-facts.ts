import { formatNumber } from '@vet/ui'
import type { DesignBriefShape, DesignPrintSpec, DesignTaskSheet } from '../../types/design-board'

/** The backgrounds a Print Spec asks for, in the words the catalogue of the Workspace uses. */
const BACKGROUND_LABEL: Record<string, string> = { transparent: 'nền trong suốt', any: 'nền bất kỳ' }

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

/**
 * Whether an order may be answered with a link on the NAS (`design_order.submit_order`): not for a fix of a task whose
 * file is in the order, where a link would leave the old file.
 */
export const takesNasLink = ({ task, rounds }: Pick<DesignTaskSheet, 'task' | 'rounds'>): boolean => !task.fix_requested || Boolean(rounds.at(-1)?.result_links)
