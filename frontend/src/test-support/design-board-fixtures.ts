import { DESIGN_COLUMNS } from '../lib/design-board-api'
import type {
  DesignActionState,
  DesignBoardColumns,
  DesignBoardOptions,
  DesignColumnStatus,
  DesignTaskAction,
  DesignTaskCard,
  DesignTaskFields,
  DesignTaskRound,
  DesignTaskRow,
  DesignTaskSheet,
  LeadStats,
} from '../types/design-board'

/** Made-up stores, SKUs and people of the design board tests; nothing here is real data. */
export const SELLER = 'seller@example.test'
export const DESIGNER = 'designer@example.test'
export const OTHER_DESIGNER = 'drawer@example.test'

export const NO_RIGHT = 'Bạn không có quyền này.'
export const NOT_NOW = 'Không làm được ở trạng thái này.'
export const READ_ONLY = 'Task nhập từ Lark chỉ để xem.'

export const card = (extra: Partial<DesignTaskCard> = {}): DesignTaskCard => ({
  name: 'DT-0001',
  sku: 'MUG-ABC61',
  design_store: 'E2EDS',
  work_type: 'design',
  category: 'CAT-WRAP',
  designer: null,
  deadline: null,
  priority: 0,
  status: 'todo',
  rounds_count: 0,
  has_sales: 0,
  is_legacy: 0,
  category_name: 'Mug wrap',
  designer_name: null,
  overdue: false,
  cover: null,
  cover_full: null,
  ...extra,
})

export const row = (extra: Partial<DesignTaskRow> = {}): DesignTaskRow => ({
  ...card(),
  product: 'MUG',
  quantity: 1,
  requested_by: SELLER,
  requested_by_name: null,
  requested_at: '2026-12-01 09:00:00',
  done_day: null,
  points: null,
  ...extra,
})

/** A board holding `cards` in the columns of their status; `counts` says a column holds more than it shows. */
export function board(cards: DesignTaskCard[] = [], counts: Partial<Record<DesignColumnStatus, number>> = {}, late: Partial<Record<DesignColumnStatus, number>> = {}): DesignBoardColumns {
  const columns = Object.fromEntries(
    DESIGN_COLUMNS.map((status) => {
      const here = cards.filter((entry) => entry.status === status)
      return [status, { count: counts[status] ?? here.length, late: late[status] ?? here.filter((entry) => entry.overdue && !entry.is_legacy).length, late_lark: here.filter((entry) => entry.overdue && entry.is_legacy).length, cards: here }]
    }),
  ) as DesignBoardColumns['columns']
  return { columns }
}

export const options = (extra: Partial<DesignBoardOptions> = {}): DesignBoardOptions => ({
  stores: [
    { name: 'E2EDS', label: 'Demo design store', status: 'live', default_designer: null, may_ask: true },
    { name: 'E2EOLD', label: 'Old Lark store', status: 'legacy', default_designer: null, may_ask: true },
  ],
  categories: [
    { name: 'CAT-WRAP', category_name: 'Mug wrap', product: 'MUG', points: 2, group_name: null },
    { name: 'CAT-FULL', category_name: 'Mug full print', product: 'MUG', points: 3.5, group_name: null },
    { name: 'CAT-TEE', category_name: 'Tee front', product: 'TEE', points: 1, group_name: null },
    { name: 'CAT-REEL', category_name: 'Short reel', product: null, points: 4, group_name: null },
  ],
  video_products: [{ name: 'REEL-15', label: 'Reel 15s' }],
  designers: [
    { name: DESIGNER, full_name: 'Designer One' },
    { name: OTHER_DESIGNER, full_name: 'Designer Two' },
  ],
  features: [],
  ...extra,
})

export const fields = (extra: Partial<DesignTaskFields> = {}): DesignTaskFields => ({
  name: 'DT-0001',
  sku: 'MUG-ABC61',
  sku_ref: 'SKU-0001',
  design_store: 'E2EDS',
  work_type: 'design',
  category: 'CAT-WRAP',
  product: 'MUG',
  personalized: 0,
  quantity: 1,
  theme: 'Cats',
  deadline: null,
  priority: 0,
  request_text: 'Cat on a mug',
  reference_links: 'https://example.test/ref-1',
  note: null,
  status: 'todo',
  paused_from: null,
  designer: null,
  first_designer: null,
  requested_by: SELLER,
  requested_at: '2026-12-01 09:00:00',
  done_day: null,
  points: 2,
  points_status: 'open',
  rounds_count: 0,
  events_count: 1,
  has_sales: 0,
  amazon_listing: null,
  creative_ratio: null,
  video_review: null,
  revision_of: null,
  replaces: null,
  void_reason: null,
  is_legacy: 0,
  legacy_url: null,
  ...extra,
})

export const round = (extra: Partial<DesignTaskRound> = {}): DesignTaskRound => ({
  round_no: 1,
  designer: DESIGNER,
  submitted_at: '2026-12-02 10:00:00',
  result_links: 'https://example.test/result-1',
  result_files: null,
  edits: 0,
  edited_at: null,
  decision: null,
  decided_by: null,
  decided_at: null,
  return_reason: null,
  ...extra,
})

const ACTIONS: DesignTaskAction[] = ['claim', 'unclaim', 'submit', 'edit_submission', 'recall_submission', 'approve', 'return', 'assign', 'update', 'pause', 'resume', 'void', 'annotate', 'void_sku', 'withdraw_approval', 'revise', 'change_category', 'lock_points', 'sibling', 'priority', 'cancel_fix']

/** Every move refused with `reason`, except those `allowed` lists or `given` states. */
export function actions(
  allowed: DesignTaskAction[] = [],
  given: Partial<Record<DesignTaskAction, DesignActionState>> = {},
  reason = NO_RIGHT,
): DesignTaskSheet['actions'] {
  return Object.fromEntries(
    ACTIONS.map((action) => [action, given[action] ?? (allowed.includes(action) ? { allowed: true, reason: null } : { allowed: false, reason })]),
  ) as DesignTaskSheet['actions']
}

export const sheet = (extra: Partial<DesignTaskSheet> = {}): DesignTaskSheet => ({
  task: fields(),
  rounds: [],
  comments: [],
  events: [{ idx: 1, event: 'created', by_user: SELLER, at: '2026-12-01 09:00:00', note: null }],
  reference_files: [],
  lark_files: [],
  related: { parent: [], revisions: [], siblings: [], replaces: [], replaced_by: [] },
  actions: actions(),
  order: null,
  ...extra,
})

/**
 * The Creative Lead's figures of December 2026 (`lead_stats`): 12 decided rounds (5 of them returned), two kinds of design
 * (one without a kind), two designers (one with few rounds), 4 tasks waiting now and 6 done on two days.
 */
export const leadStats = (extra: Partial<LeadStats> = {}): LeadStats => ({
  month: '2026-12',
  review: { decided: 12, avg_hours: 14.5, buckets: { le4h: 3, h4_24: 6, over24h: 3 } },
  pending: { count: 4, oldest_at: '2026-12-13 08:00:00', oldest_hours: 26.5 },
  returns: {
    total: { decided: 12, returned: 5, rate: 0.4167 },
    by_kind: [
      { kind: null, decided: 2, returned: 2, rate: 1 },
      { kind: 'Mug', decided: 10, returned: 3, rate: 0.3 },
    ],
    by_designer: [
      { designer: OTHER_DESIGNER, designer_name: 'Designer Two', decided: 3, returned: 2, rate: 0.6667 },
      { designer: DESIGNER, designer_name: 'Designer One', decided: 9, returned: 3, rate: 0.3333 },
    ],
  },
  throughput: {
    days: [
      { day: '2026-12-01', n: 2 },
      { day: '2026-12-02', n: 0 },
      { day: '2026-12-03', n: 4 },
    ],
    weeks: [
      { week_start: '2026-11-30', n: 6, partial: true },
    ],
    per_day: 2,
    total: 6,
  },
  ...extra,
})
