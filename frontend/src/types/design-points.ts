/** What the points screen of the design board reads (`vet_design_board/screens/design_points.py`) and the points of an
 * order-bound design request (`vet_design_board/request_points.py`). Every number arrives as a JSON number. */

export type DesignTier = 'none' | 'tier1' | 'tier2' | 'tier3'

/** One designer's month: the inputs, the formulas' results and the bonus. */
export interface DesignPointsRow {
  designer: string
  workdays: number
  leave_days: number
  required_points: number
  points: number
  excess: number
  /** The excess over the required points, as a fraction (0.15 is 15 %). */
  ratio: number
  tier: DesignTier
  bonus_points: number
  bonus_amount: number
  outsourced: number
  /** 1 while the workdays typed by hand count. */
  override_workdays: number
  /** 1 while the required points typed by hand count. */
  override_required: number
}

export interface DesignPointsLeader {
  leader: string | null
  team_excess: number
  rate: number
  bonus: number
}

/** An accepted order-bound request of the month nobody gave a category yet. */
export interface UnscoredRequest {
  name: string
  order: string
  /** The design code of the request. */
  design: string
  day: string
  designer: string | null
  designer_name: string | null
}

export interface DesignPointsMonth {
  year_month: string
  status: 'open' | 'closed'
  source: 'erp' | 'lark'
  closed_by: string | null
  closed_at: string | null
  rows: DesignPointsRow[]
  can: { set_inputs: boolean; close: boolean; reopen: boolean; export: boolean }
  /** Full names of the month's people (rows, leader, closer) by user id. */
  names: Record<string, string | null>
  /** Only for a person who reads every designer. */
  leader?: DesignPointsLeader
  /** Accepted order-bound requests of the month nobody gave a category yet; only for a person who closes months. */
  unscored_requests?: number
  /** Those requests, never more than `unscored_requests`; the same audience. */
  unscored_rows?: UnscoredRequest[]
}

export interface DesignerMonthTask {
  name: string
  sku: string
  work_type: string
  category: string | null
  category_name: string | null
  points: number
  day: string
  rounds: number
  is_legacy: number
}

export interface DesignerMonthRequest {
  name: string
  design: string
  category: string | null
  category_name: string | null
  points: number
  day: string
}

export interface DesignerMonth {
  days: { day: string; points: number }[]
  tasks: DesignerMonthTask[]
  requests: DesignerMonthRequest[]
  /** Tasks approved at the first submission, after 2-3, after more. */
  quality: { first: number; few: number; many: number }
}

export type CustomerConfirmation = '' | 'not_needed' | 'needed' | 'waiting' | 'confirmed'

export interface RequestPoints {
  category: string | null
  category_name: string | null
  points: number
  customer_confirmation: CustomerConfirmation
  month_closed: boolean
  can_edit: boolean
}

export interface MonthInputs extends Record<string, unknown> {
  year_month: string
  designer: string
  override_workdays: 0 | 1
  workdays: number | null
  leave_days: number
  override_required: 0 | 1
  required_points: number | null
}
