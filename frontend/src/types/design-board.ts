/** What the design board reads and sends (`vet_design_board/screens/design_board.py`, `vet_design_board/design_task.py`). */

/** The states of `vet_design_board/core/design_task_flow.py`; a void task is in no column of the board. */
export type DesignTaskStatus = 'todo' | 'in_progress' | 'submitted' | 'returned' | 'done' | 'paused' | 'void'

/** The columns of the board, in the server's order (`design_board.COLUMNS`). */
export type DesignColumnStatus = Exclude<DesignTaskStatus, 'void'>

/** `order` is a task Fulfillment gave from an order item ("Trả đơn"), and the rows taken over from Lark's order-return table. */
export type DesignWorkType = 'design' | 'video' | 'order'

/** How soon a task is wanted, as `vet_design_board/core/design_task_flow.py` numbers it: 0 normal, 1 high, 2 urgent. */
export type DesignPriority = 0 | 1 | 2

/** The moves `design_board.task` says the person may take now, each with the reason when not. */
export type DesignTaskAction =
  | 'claim'
  | 'unclaim'
  | 'submit'
  | 'edit_submission'
  | 'recall_submission'
  | 'approve'
  | 'return'
  | 'assign'
  | 'update'
  | 'pause'
  | 'resume'
  | 'void'
  | 'annotate'
  | 'void_sku'
  | 'withdraw_approval'
  | 'revise'
  | 'change_category'
  | 'lock_points'
  | 'sibling'
  | 'priority'
  | 'cancel_fix'

export interface DesignActionState {
  allowed: boolean
  reason: string | null
}

/** One card of the board (`CARD_FIELDS` with the category's and designer's names and whether it is late). */
export interface DesignTaskCard {
  name: string
  sku: string | null
  /** Null for a row taken over from Lark that names no store. */
  design_store: string | null
  work_type: DesignWorkType
  category: string | null
  /** An unclaimed order task whose category the Creative Lead chose: the claim keeps it, so the card offers no list. */
  category_locked?: boolean
  /** What the task is about, as the requester typed it (Lark rows: their short theme); null without one. */
  theme?: string | null
  designer: string | null
  /** Server datetime. */
  deadline: string | null
  priority: DesignPriority
  status: DesignTaskStatus
  /** Server datetime of the latest hand-in: how long a task in review has waited. Null before the first one (and for Lark rows). */
  last_submitted_at?: string | null
  /** Server datetime the task was asked for: since when a task waits to be taken. */
  requested_at?: string | null
  /** Server datetime the designer took the task; null before. */
  started_at?: string | null
  /** Server datetime the task entered its status (its newest status event: a resume or a return counts); null for Lark rows. */
  status_since?: string | null
  rounds_count: number
  /** How many times the designer changed the round a task waiting for a decision shows (0 otherwise): key A approves only that edit. */
  last_edits?: number
  /** How many times the task was sent back for changes: rounds returned, or approved and then withdrawn ("Lần sửa N"). */
  returns?: number
  has_sales: 0 | 1
  /** Orders with an item of this SKU, cancelled items not counted; the server leaves it out for a design partner. */
  sales?: number
  is_legacy: 0 | 1
  /** An order task whose file Fulfillment asked to fix: the designer submits again. */
  fix_requested?: 0 | 1
  /** The number of the order of an order task, for who may know it (`design_order.order_facts`); null for the others and for any other task. */
  order?: string | null
  category_name: string | null
  designer_name: string | null
  overdue: boolean
  /** Whether the reader may claim the card now (`flow.claim_problem`): the designer it was given to, or anyone who takes work on an order or video task nobody holds. */
  claimable?: boolean
  /** An order task due within hours and still open (`flow.is_due_soon`): the card shows "Gấp". */
  due_soon?: boolean
  /** The shape of an order task's customer brief, without its values; null for any other task or an older one. */
  brief_shape?: DesignBriefShape | null
  /** The card's small picture: the public preview of the design (`task_cover`), or, while there is none, the address of this site that shows a reference picture of the brief to who may read the task (`brief_image`), or for an order task the public address of the store's picture of the listing; null: the card shows its placeholder. */
  cover: string | null
  /** Private URL of the image the preview was made from, for the quick look; null when the card has no cover, or shows a reference picture: of the brief, or of the listing (`briefPicture`). */
  cover_full: string | null
}

/** One row of the list view: a card and what the list adds (`ROW_FIELDS`). */
export interface DesignTaskRow extends DesignTaskCard {
  product: string | null
  quantity: number | null
  requested_by: string | null
  requested_by_name: string | null
  done_day: string | null
  points: number | null
  /** Which edits in place the person may make on this row, as the server's moves would take them (`grid` only); absent: none. */
  editable?: Record<DesignGridEditKey, boolean> & {
    /** The Creative Lead's change of the category (`change_category`), in every status the grid takes it without a reason: a task not done. */
    rescore?: boolean
  }
  /** Why each edit the row does not take is refused (`design_board._lock`); `grid` only. */
  locked?: Partial<Record<DesignGridEditKey | 'rescore', DesignGridLock>>
}

/** The edits of a grid row: the moves, and the fields of the brief (`update`) that are columns of the grid. */
export type DesignGridEditKey = 'priority' | 'assign' | 'update' | 'category' | 'theme' | 'quantity' | 'deadline'
/** A Lark row, a task done or voided, a status the move does not start from, a person the move is not for. */
export type DesignGridLock = 'legacy' | 'closed' | 'status' | 'store' | 'role' | 'sheet'

export interface DesignBoardColumn {
  count: number
  /** Of `count`, the board's own tasks past their deadline and still open (`flow.is_overdue`); 0 in "Xong" and "Tạm ngưng". */
  late: number
  /** The same of the Lark rows, which finish on Lark: counted apart so the board's own late tasks stand out. */
  late_lark: number
  cards: DesignTaskCard[]
}

/** What `design_board.suggest` offers under the theme search box: a theme and how many tasks carry it. */
export interface DesignThemeSuggestion {
  theme: string
  count: number
}

/** What it offers under the SKU search box: a task whose SKU starts with the text, newest first. */
export interface DesignSkuSuggestion {
  name: string
  sku: string
  theme: string | null
  status: DesignTaskStatus
  is_legacy: 0 | 1
  /** As on a card: an order task done with a fix asked of it reads "Cần sửa". */
  fix_requested?: 0 | 1
}

/** What `column` answers for the next cards of one column: its count, without those that are late. */
export type DesignColumnPage = Pick<DesignBoardColumn, 'count' | 'cards'>

export interface DesignBoardColumns {
  columns: Record<DesignColumnStatus, DesignBoardColumn>
}

/**
 * What `changed` answers after tasks moved: each column's counts and the names of its shown cards in order, and the cards
 * the board may not hold (the moved tasks, the last of each column) by name.
 */
export interface DesignBoardChanges {
  columns: Record<DesignColumnStatus, Omit<DesignBoardColumn, 'cards'> & { names: string[] }>
  cards: Record<string, DesignTaskCard>
}

/** What stands around a designer's queue (`design_queue.summary`): each tab's count under the search, the rest of the whole queue. */
export interface DesignQueueSummary {
  counts: Record<'all' | 'active' | 'todo' | 'returned' | 'in_progress' | 'submitted' | 'paused', number>
  overdue: number
  due_today: number
  /** The task to do next: the reader's own work under way, else one waiting to be claimed; null when there is neither. */
  next: DesignTaskCard | null
}

export interface DesignTaskRows {
  rows: DesignTaskRow[]
  total: number
  /** The queue's order was worked out over the first rows only (`design_board.GRID_LEAN_MAX`); `total` stays true. */
  truncated?: boolean
}

/** One group of the grid: its key (`""` for the tasks with none of the field), the name the server has for it (a designer, a category), its tasks and the points of its done ones. */
export interface DesignGridGroup {
  key: string
  label: string | null
  count: number
  points: number
}

/** What the grid's bar and group headers add up over every row the filters match. `sales` is left out for a person who may not read orders. */
export interface DesignGridTotals {
  total: number
  sums: { rounds_count: number; points: number; sales?: number }
  /** Null when the grid groups by nothing. */
  groups: DesignGridGroup[] | null
  /** The sums and groups are of the first rows only: the filters match more than the server reads at once (`GRID_LEAN_MAX`). `total` stays true. */
  truncated?: boolean
}

/** The screens of the board, each the same board locked to a part of the tasks (`design_board.SCOPES`); none is the board of every task. */
export type DesignBoardScope = 'templates' | 'internal' | 'video' | 'order'

/** What the toolbar says of the filters in force (`design_board.filter_totals`): per source, never added; null for a source the filters leave out. */
export interface DesignFilterTotals {
  erp: DesignSourceTotal | null
  lark: DesignSourceTotal | null
  /** The part of `lark` whose task has no ERP designer; absent when there is none. */
  lark_unmapped?: DesignSourceTotal
}

export interface DesignSourceTotal {
  tasks: number
  /** The points of the done tasks. */
  points: number
}

/** The filters the screen sends; a key left out is no filter (`design_board.FILTERS`). */
export interface DesignBoardFilters {
  /** The screen the board is locked to. */
  scope?: DesignBoardScope
  design_store?: string
  designer?: string
  work_type?: DesignWorkType
  /** `active`: what a designer works on now, sent back or in progress (`design_board.ACTIVE`). */
  status?: DesignTaskStatus | 'active'
  due?: 'overdue' | 'today' | 'week'
  mine?: 1
  /** Tasks with no designer yet. */
  unassigned?: 1
  /** The tasks given to the person who reads (the server knows who); `me_or_none`: those and the tasks nobody holds yet; `me_or_claimable`: those and the ones they may claim; `claimable`: only the latter. */
  assigned?: 'me' | 'me_or_none' | 'me_or_claimable' | 'claimable'
  /** The tasks asked for by the person who reads. */
  asked?: 'me'
  /** Tasks that are not done or void. */
  open?: 1
  /** Absent: every task, the board's own first; 0: the board's own tasks only; 1: only the rows taken over from Lark. */
  legacy?: 0 | 1
  q?: string
  /** The start of a SKU, a whole task id or the whole number of an order: the search box of the lists. */
  find?: string
  all_done?: 1
  /** Only the tasks with a picture on their card. */
  /** 1: tasks whose card has a picture; 2: only those with one of the design. */
  cover?: 1 | 2
  /** Only the done tasks whose newest round has a mockup, which is then the picture of their card. */
  mockup?: 1
  /** 1: high and urgent, 2: urgent only. */
  priority?: 1 | 2
  /** The urgent ones first in each column of the board. */
  sort?: 'priority'
  /** The first and last day (`YYYY-MM-DD`) the task was asked for, both included. */
  from?: string
  to?: string
  /** The first and last day (`YYYY-MM-DD`) the task was approved, both included; the done column is then not cut to 30 days. */
  done_from?: string
  done_to?: string
  category?: string
  /** A product code of the SKU. */
  product?: string
  requested_by?: string
  /** A part of the theme. */
  theme?: string
  /** The free filter: conditions joined by all or any of them (`board_free_filter`). */
  cond?: DesignFreeFilter
}

/** One condition of the free filter; a `value` the operator takes none of is left out. Dates are `YYYY-MM-DD`, numbers and priorities text. */
export interface DesignFreeRow {
  field: string
  op: string
  value?: string
}

export interface DesignFreeFilter {
  match: 'all' | 'any'
  rows: DesignFreeRow[]
}

export interface DesignStoreOption {
  name: string
  label: string | null
  /** A legacy store only shows its Lark history; tasks are made in live stores. */
  status: 'live' | 'legacy'
  /** The designer a new task of the store starts with: a user id, or for a design partner the key `designers` lists. */
  default_designer: string | null
  /** Whether the person may ask for a design in the store: the create picker offers these alone. */
  may_ask: boolean
  /** A store of the company's own work (`VET Design Store.internal`). */
  internal?: 0 | 1
}

export interface DesignCategoryOption {
  name: string
  category_name: string
  product: string | null
  points: number
  group_name: string | null
}

/** How many fields a customer's brief shows and how many are pictures (`core.design_order.brief_shape`): counts only. */
export interface DesignBriefShape {
  fields: number
  photos: number
  personalized: boolean
}

/** A category a designer picks as they claim an order task (`design_order.categories`). */
export interface DesignOrderCategory {
  name: string
  category_name: string
  points: number
  difficulty: string | null
}

export interface DesignBoardOptions {
  stores: DesignStoreOption[]
  categories: DesignCategoryOption[]
  /** Absent from an older server. */
  order_categories?: DesignOrderCategory[]
  video_products: { name: string; label: string | null }[]
  designers: { name: string; full_name: string | null }[]
  /** Every product code, for the filter "Sản phẩm" (absent from an older server). */
  products?: { name: string; label: string | null }[]
  /** The people who asked for a task the person sees; none for a design partner (absent from an older server). */
  requesters?: { name: string; full_name: string | null }[]
  /** Whether the person sees any task at all (absent from an older server). */
  has_tasks?: boolean
  /** The person's design feature keys. */
  features: string[]
}

export interface DesignTaskRound {
  round_no: number
  designer: string
  submitted_at: string
  result_links: string | null
  /** Private file URLs, one a line. */
  result_files: string | null
  /** How many times the designer changed the round while it waited for a decision, and when last. */
  edits: number
  edited_at: string | null
  /** The round's links and images (one URL a line) just before its latest edit; null before any edit. */
  previous_links?: string | null
  previous_files?: string | null
  /** `recalled`: its designer took it back to keep working (`design_task.recall_submission`), nobody decided it. */
  decision: 'approved' | 'returned' | 'withdrawn' | 'recalled' | null
  decided_by: string | null
  decided_at: string | null
  return_reason: string | null
  /** What the server read from each result image; null until its job ran (and on a round handed in before it). */
  file_check?: DesignFileCheck[] | null
  designer_name?: string | null
  decided_by_name?: string | null
  /** The notes reviewers pinned on its images, in the order they were added (`design_pins`). */
  pins?: DesignPin[]
  /** Result image URL -> its small WebP preview; one not made yet fails to load and the original shows instead. */
  thumbs?: Record<string, string>
  /** Private URLs of the pictures of the work on the product that came with the round; they are no result. */
  mockups?: string[]
}

/** A note pinned on a point of one result image; `x` and `y` are fractions of its width and height. */
export interface DesignPin {
  name: string
  file_url: string
  x: number
  y: number
  note: string
  /** The person's user id, or for a partner a key that names nobody. */
  author: string
  author_name?: string | null
  creation: string
  /** 1 when the person reading added it. */
  mine: 0 | 1
  /** Server datetime the designer marked it fixed, handing in the next round; null while not fixed. */
  resolved_at?: string | null
}

/** A comment on a task: plain text, with the round the task was in when it was written. */
export interface DesignTaskComment {
  name: string
  /** 0 before the first round was handed in. */
  round_no: number
  /** Always a name, never an e-mail address. */
  author_name: string
  body: string
  creation: string
}

export type DesignFileWarning = 'low_dpi' | 'small' | 'unreadable'

/** One result image as `file_check` read it; only `file` and `warnings` when it could not be opened. */
export interface DesignFileCheck {
  file: string
  width?: number
  height?: number
  dpi?: number | null
  mode?: string
  format?: string
  /** Null for an image too large to decode for the check. */
  transparent?: boolean | null
  warnings: DesignFileWarning[]
}

export type DesignTaskEventKind =
  | 'created'
  | 'updated'
  | 'assigned'
  | 'claimed'
  | 'unclaimed'
  | 'submitted'
  | 'approved'
  | 'approval_withdrawn'
  | 'submission_edited'
  | 'submission_recalled'
  | 'returned'
  | 'paused'
  | 'resumed'
  | 'voided'
  | 'sku_voided'
  | 'revised'
  | 'category_changed'
  | 'points_locked'
  | 'annotated'
  | 'prioritized'
  | 'withdrawn'
  | 'imported'
  | 'file_taken_in'
  | 'file_waits'
  | 'file_kept'
  | 'file_linked'
  | 'fix_requested'
  | 'fix_cancelled'

export interface DesignTaskEvent {
  idx: number
  event: DesignTaskEventKind
  by_user: string | null
  at: string | null
  note: string | null
  by_user_name?: string | null
}

export interface DesignTaskLink {
  name: string
  sku: string | null
  status: DesignTaskStatus
}

export type AmazonListing = 'allowed' | 'not_allowed'
export type CreativeRatio = 'original' | 'redesign_70' | 'redesign_50' | 'redesign_under_50' | 'not_listed'
export type VideoReview = 'analyzed' | 'awaiting_analysis' | 'tracking' | 'not_run'

/** The fields of the task the sheet reads (`design_board.task`, the record without its child tables). */
export interface DesignTaskFields {
  name: string
  brief_shape?: DesignBriefShape | null
  /** "Gấp" (`flow.is_due_soon`), as on the card. */
  due_soon?: boolean
  sku: string | null
  sku_ref: string | null
  design_store: string | null
  work_type: DesignWorkType
  category: string | null
  /** An order task's category the Creative Lead chose, which the claim and the submit keep (`design_order.category_locked`). */
  category_locked?: boolean
  product: string | null
  personalized: 0 | 1
  quantity: number | null
  theme: string | null
  deadline: string | null
  priority: DesignPriority
  request_text: string | null
  reference_links: string | null
  note: string | null
  /** The other Lark columns of a legacy task, as JSON by key (`level`, `result_link`…); only for the roles that read them. */
  legacy_data?: string | null
  status: DesignTaskStatus
  /** Where `resume` takes a paused task back to. */
  paused_from: DesignTaskStatus | null
  designer: string | null
  first_designer: string | null
  requested_by: string | null
  requested_at: string | null
  /** Server datetime of the approval, or of the hand-in that ended an order task. */
  done_at?: string | null
  done_day: string | null
  points: number | null
  points_status: 'open' | 'locked' | null
  rounds_count: number
  events_count: number
  has_sales: 0 | 1
  /** As on a card. */
  sales?: number
  /** The server's empty choice of these three is an empty text. */
  amazon_listing: AmazonListing | '' | null
  creative_ratio: CreativeRatio | '' | null
  video_review: VideoReview | '' | null
  revision_of: string | null
  replaces: string | null
  void_reason: string | null
  is_legacy: 0 | 1
  /** Work type `order`: the item, design and placement the task draws the print file of (`order_line` is the item it was made from). */
  order_line?: string | null
  order_design?: string | null
  placement?: string | null
  /** Work type `order`: Fulfillment asked to fix the file taken in, with this note; the designer submits again. */
  fix_requested?: 0 | 1
  fix_note?: string | null
  legacy_url: string | null
  designer_name?: string | null
  first_designer_name?: string | null
  requested_by_name?: string | null
}

/** One Lark column of a legacy task: its label as Lark shows it and its files (private File URLs). */
export interface DesignTaskLarkFiles {
  field: string
  label: string
  files: { url: string; name: string }[]
}

/** The Print Spec of the placement of an order item: the size and format to draw at. */
export interface DesignPrintSpec {
  offering: string
  placement: string
  min_width_px: number | null
  min_height_px: number | null
  dpi: number | null
  aspect_ratio: string | null
  background: string | null
  formats: string | null
}

/**
 * The order item of an order task as vet_erp shows it to this person (`design_order.line_facts`), read live and never
 * stored: what it is, its picture and the Print Specs. `brief` is the customer's words of a Customize item, only for the
 * designer who claimed the task and for people who read them on the line; empty for anyone else.
 */
/** What vet_erp did with the print file an order task's designer submitted: put it in use, keeps it until Fulfillment approves it, found it in use already, or left the file in use there. */
export type DesignOrderTakeIn = 'taken_in' | 'waits' | 'duplicate' | 'kept_existing' | 'link'

export interface DesignOrderSheet {
  sku: string | null
  variant: string | null
  blank_variant: string | null
  colour: string | null
  size: string | null
  store: string | null
  /** The listing's picture on the sales channel: public, `scope` says whether it is of the variant or of the whole product. */
  picture: { url: string; scope: string | null } | null
  /** The name of the order the item belongs to, and whether the person may open its page. */
  order?: string | null
  order_open?: boolean
  print_specs: DesignPrintSpec[]
  /** vet_erp keeps the file of a Customize item until Fulfillment approves it; absent on a vet_erp that puts it in use. */
  waits_for_approval?: boolean
  brief: { name: string; value: string; hidden?: boolean }[]
}

/**
 * The person fields come with `<field>_name`. To a design partner each person field is a key (`p-…`) that the server
 * takes back, never a user id (an e-mail).
 */
export interface DesignTaskSheet {
  task: DesignTaskFields
  /** File URLs of the brief's images. */
  reference_files: string[]
  /** The files copied from Lark onto a legacy task, by Lark column; only the columns that have files. */
  lark_files: DesignTaskLarkFiles[]
  rounds: DesignTaskRound[]
  /** Oldest first, so the newest is last. */
  comments: DesignTaskComment[]
  events: DesignTaskEvent[]
  related: {
    parent: DesignTaskLink[]
    revisions: DesignTaskLink[]
    siblings: DesignTaskLink[]
    replaces: DesignTaskLink[]
    replaced_by: DesignTaskLink[]
  }
  actions: Record<DesignTaskAction, DesignActionState>
  /** The order item of an order task, for a person who may read its line; null for any other task. */
  order: DesignOrderSheet | null
}

/** A recent task that may be the same work as a brief being filled in (`design_board.duplicates`). */
export interface DesignDuplicate {
  name: string
  sku: string
  theme: string | null
  status: DesignTaskStatus
  designer_name: string | null
  creation: string
}

/** An active SKU `design_sku.lookup` finds. */
export interface DesignSkuMatch {
  name: string
  sku: string
  origin: 'minted' | 'sibling' | 'legacy'
  design_store: string
  seq: number | null
  design_code: string | null
  product: string | null
  personalized: 0 | 1
  work_type: 'design' | 'video'
}

/** What `create` and `revise` answer. */
export interface DesignTaskCreated {
  task: string
  sku: string
}

/** What `design_overview.overview` counts per designer and store: each open column now, done in the month, overdue. */
export type DesignOverviewCount = DesignColumnStatus | 'overdue'

export type DesignOverviewCell = Record<DesignOverviewCount, number> & {
  /** A user id, or for a design partner the key `designers` lists; none for tasks nobody holds. */
  designer: string | null
  designer_name: string | null
  design_store: string | null
  /** The done tasks with a fix asked of who holds them now; with `returned` they are "Cần sửa". Absent from an older server. */
  fixing?: number
}

export interface DesignOverview {
  month: string
  cells: DesignOverviewCell[]
}

/** The filters of the overview; `legacy` has the board's meaning (only the rows taken over from Lark). */
export type DesignOverviewQuery = {
  month: string
  work_type?: 'design' | 'video'
  design_store?: string
  /** The source counted: absent the board's own tasks, 1 the Lark rows, `all` both. */
  legacy?: 1 | 'all'
  /** The screen of the board whose tasks are counted (`design_board.SCOPES`); absent: every task. */
  scope?: DesignBoardScope
}

/** One designer's month in `design_overview.designer_stats`; a metric the tasks cannot give is null, never a wrong number. */
export interface DesignerStatsRow {
  /** A user id, or for a design partner the key `designers` lists. */
  designer: string
  designer_name: string | null
  /** Tasks approved in the month. */
  done: number
  /** Done tasks that had a deadline and an approval moment, and how many of them were at or before the deadline. */
  with_deadline: number
  on_time: number
  /** `on_time / with_deadline`, 0 to 1; null when no done task had a deadline. */
  on_time_rate: number | null
  /** Returns before the approval, on average per done task. */
  avg_revisions: number | null
  /** Days from the claim to the approval, on average, to one decimal. */
  avg_lead_days: number | null
}

export interface DesignerStats {
  month: string
  rows: DesignerStatsRow[]
}

/** The filters of `design_overview.lead_stats`: the overview's, without a source (it reads the board's own tasks). */
export type LeadStatsQuery = Omit<DesignOverviewQuery, 'legacy'>

/** Returned rounds of a group: `rate` is `returned / decided`, 0 to 1. */
export interface LeadReturnGroup {
  decided: number
  returned: number
  rate: number | null
}

/** What `design_overview.lead_stats` answers for a month: the board's own tasks under the person's store scope. */
export interface LeadStats {
  month: string
  /** The rounds decided in the month: how many, the mean wait from submission to decision in clock hours, and in three groups. */
  review: { decided: number; avg_hours: number | null; buckets: { le4h: number; h4_24: number; over24h: number } }
  /** The tasks waiting for approval now, whatever the month, and how long the oldest has waited (hours, server clock). */
  pending: { count: number; oldest_at: string | null; oldest_hours: number | null }
  returns: {
    total: LeadReturnGroup
    /** `kind` is the design kind of the category, null when it has none. */
    by_kind: (LeadReturnGroup & { kind: string | null })[]
    /** By the designer who handed the round in; a user id, or for a design partner the key `designers` lists. */
    by_designer: (LeadReturnGroup & { designer: string; designer_name: string | null })[]
  }
  throughput: {
    /** Every day of the month up to today, 0 for a day without a done task. */
    days: { day: string; n: number }[]
    /** ISO weeks (Monday first); `partial` when the month cuts the week. */
    weeks: { week_start: string; n: number; partial: boolean }[]
    /** Done tasks per elapsed day; null before the month begins. */
    per_day: number | null
    total: number
  }
}
