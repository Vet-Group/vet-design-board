import type { Tone } from '@vet/ui'
import type { DesignStoreOption, DesignTaskCard, DesignTaskStatus } from '../types/design-board'
import { columnOf, skuLabel } from './design-board-api'

/** What each status of a task reads as on the new screens, and the tone of its badge: every status its own colour. */
export const WORK_STATUS: Record<DesignTaskStatus, { label: string; tone: Tone }> = {
  todo: { label: 'Mới, chờ nhận', tone: 'info' },
  returned: { label: 'Cần sửa', tone: 'critical' },
  in_progress: { label: 'Đang làm', tone: 'warn' },
  submitted: { label: 'Chờ duyệt', tone: 'review' },
  done: { label: 'Xong', tone: 'success' },
  paused: { label: 'Tạm ngưng', tone: 'neutral' },
  void: { label: 'Đã huỷ', tone: 'line' },
}

/** The tone of a column of the board (its heading and its count); the badge of one task is `StatusTag`. */
export const STATUS_TONE = Object.fromEntries(Object.entries(WORK_STATUS).map(([status, { tone }]) => [status, tone])) as Record<DesignTaskStatus, Tone>

export const WORK_STATUS_LABEL = Object.fromEntries(Object.entries(WORK_STATUS).map(([status, { label }]) => [status, label])) as Record<DesignTaskStatus, string>

/** The same on a person's own tasks, which wait for nobody to take them. */
export const OWN_STATUS_LABEL: Record<DesignTaskStatus, string> = { ...WORK_STATUS_LABEL, todo: 'Mới' }

/** The reference picture the card of a task with no design yet shows, small; null when it shows its design or nothing. Only a design has a full picture on its card. */
export const briefPicture = (card: Pick<DesignTaskCard, 'cover' | 'cover_full'>): string | null => (card.cover_full ? null : card.cover)

export const BRIEF_PICTURE_LABEL = 'Ảnh tham khảo'

/** The status a person reads: an order task done with a fix asked of it is "Cần sửa", as its column is. */
export const workStatusOf = columnOf

export type WorkKind = 'order' | 'templates' | 'video' | 'internal'

export const WORK_KIND_LABEL: Record<WorkKind, string> = {
  order: 'Trả đơn',
  templates: 'Mẫu store',
  video: 'Video',
  internal: 'Công ty',
}

/** The kind of work of a task: a design for a store of the company's own work (`internal`) is told from one for a selling store. */
export function kindOf(task: Pick<DesignTaskCard, 'work_type' | 'design_store'>, stores: readonly Pick<DesignStoreOption, 'name' | 'internal'>[]): WorkKind {
  if (task.work_type !== 'design') return task.work_type
  return stores.find((store) => store.name === task.design_store)?.internal ? 'internal' : 'templates'
}

/** What a task is called: its theme, else its category, else its SKU. */
export const taskTitle = (task: Pick<DesignTaskCard, 'theme' | 'category_name' | 'sku'>): string => task.theme?.trim() || task.category_name || skuLabel(task.sku)

export const storeLabel = (task: Pick<DesignTaskCard, 'design_store'>, stores: readonly Pick<DesignStoreOption, 'name' | 'label'>[]): string => stores.find((store) => store.name === task.design_store)?.label || task.design_store || ''

/** Letters without their marks, so "vong hoa" finds "Vòng hoa". */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase()

/** What a person typed to find a task, as `matches` compares it; empty for no search. */
export const searchWords = (typed: string): string => plain(typed.trim().replace(/\s+/g, ' '))

/** Whether the number of its order, its SKU, its title or its own name holds the words. */
export const matches = (task: DesignTaskCard, words: string): boolean => plain([task.sku, task.order, task.theme, taskTitle(task), task.name].filter(Boolean).join(' ')).includes(words)
