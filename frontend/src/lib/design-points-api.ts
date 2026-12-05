import { DESIGN_FEATURE } from './design-board-api'
import { useMutation, useQuery, type Mutation, type Query } from './frappe'
import type { DesignCategoryOption } from '@/types/design-board'
import type {
  CustomerConfirmation,
  DesignerMonth,
  DesignPointsMonth,
  DesignTier,
  MonthInputs,
  RequestPoints,
} from '@/types/design-points'

const SCREEN = 'vet_erp.vet_workspace.screens.design_points'
const POINTS = 'vet_erp.vet_design.design_points'
const REQUEST = 'vet_erp.vet_design.request_points'

/** Server methods of the points page and of the points of an order-bound design request. */
export const DESIGN_POINTS_METHOD = {
  month: `${SCREEN}.month`,
  designerMonth: `${SCREEN}.designer_month`,
  setInputs: `${POINTS}.set_inputs`,
  close: `${POINTS}.close_month`,
  reopen: `${POINTS}.reopen_month`,
  requestPoints: `${REQUEST}.extra`,
  setRequestCategory: `${REQUEST}.set_category`,
  setCustomerConfirmation: `${REQUEST}.set_customer_confirmation`,
} as const

export const DESIGN_POINTS_PATH = '/design/points'

/** Scoring an order-bound request with a category (`core/feature_access.py`). */
export const SCORE_FEATURE = 'design.request.score'

/** A designer reads their own points; a person with the points feature reads every designer's. */
export const mayReadPoints = (features: readonly string[]): boolean =>
  features.includes(DESIGN_FEATURE.pointsRead) || features.includes(DESIGN_FEATURE.work)

export const TIER_LABEL: Record<DesignTier, string> = { none: 'Không thưởng', tier1: 'Bậc 1', tier2: 'Bậc 2', tier3: 'Bậc 3' }

export const CONFIRMATION_LABEL: Record<Exclude<CustomerConfirmation, ''>, string> = {
  not_needed: 'Không cần khách xác nhận',
  needed: 'Cần khách xác nhận',
  waiting: 'Đang chờ khách xác nhận',
  confirmed: 'Khách đã chốt',
}

export const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

/** `YYYY-MM` moved by `by` months. */
export function shiftMonth(yearMonth: string, by: number): string {
  const [year = 0, month = 1] = yearMonth.split('-').map(Number)
  const index = year * 12 + month - 1 + by
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** "11/2026" for `2026-11`. */
export const monthLabel = (yearMonth: string): string => `${yearMonth.slice(5, 7)}/${yearMonth.slice(0, 4)}`

/** The month as a CSV file for HR; the server logs each export. */
export const exportMonthUrl = (yearMonth: string): string =>
  `/api/method/${SCREEN}.export_month?year_month=${encodeURIComponent(yearMonth)}`

export const useDesignPointsMonth = (yearMonth: string): Query<DesignPointsMonth> =>
  useQuery(DESIGN_POINTS_METHOD.month, { year_month: yearMonth })

export const useDesignerMonth = (yearMonth: string, designer: string | null): Query<DesignerMonth> =>
  useQuery(DESIGN_POINTS_METHOD.designerMonth, designer ? { year_month: yearMonth, designer } : undefined, designer !== null)

export const useSetMonthInputs = (): Mutation<MonthInputs, null> => useMutation(DESIGN_POINTS_METHOD.setInputs)

export const useCloseMonth = (): Mutation<{ year_month: string }, DesignPointsMonth> => useMutation(DESIGN_POINTS_METHOD.close)

export const useReopenMonth = (): Mutation<{ year_month: string; reason: string }, null> => useMutation(DESIGN_POINTS_METHOD.reopen)

export const useRequestPoints = (request: string): Query<RequestPoints> =>
  useQuery(DESIGN_POINTS_METHOD.requestPoints, { request })

export const useSetRequestCategory = (): Mutation<{ request: string; category: string }, RequestPoints> =>
  useMutation(DESIGN_POINTS_METHOD.setRequestCategory)

export const useSetCustomerConfirmation = (): Mutation<{ request: string; value: CustomerConfirmation }, RequestPoints> =>
  useMutation(DESIGN_POINTS_METHOD.setCustomerConfirmation)

/** The active design categories, read as a list of the DocType: the people who score requests may not read the board. */
export const useDesignCategories = (enabled: boolean): Query<DesignCategoryOption[]> =>
  useQuery(
    'frappe.client.get_list',
    {
      doctype: 'VET Design Category',
      fields: JSON.stringify(['name', 'category_name', 'product', 'points', 'group_name']),
      filters: JSON.stringify({ active: 1 }),
      order_by: 'category_name asc',
      limit_page_length: 0,
    },
    enabled,
  )
