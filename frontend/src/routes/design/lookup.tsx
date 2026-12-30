import type { ColumnDef } from '@tanstack/react-table'
import { ListFilter, Plus } from 'lucide-react'
import { createSerializer, parseAsInteger, parseAsString, useQueryStates } from 'nuqs'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import {
  ActionToast,
  Button,
  cn,
  DataTable,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  ErrorNotice,
  Field,
  FilterTags,
  formatNumber,
  hasFeature,
  LoadingRows,
  MOBILE_QUERY,
  NotFound,
  OfflineNotice,
  PageHeader,
  SavedViewsMenu,
  SCREEN_GAP_MS,
  Select,
  TablePager,
  useBoot,
  useMediaQuery,
  useSession,
  type Toast,
} from '@vet/ui'
import { CreateTaskDialog, type TaskPrefill } from '../../components/design-task-dialogs'
import { ListSkeleton } from '../../components/list-skeleton'
import { LookSwitch } from '../../components/look-switch'
import { SortedTable } from '../../components/sorted-table'
import { CardBody, TaskCell, TaskCodes, TaskPicture } from '../../components/task-cell'
import { TaskPeek } from '../../components/task-peek'
import { Due, KindTag, StatusTag } from '../../components/task-tags'
import { TaskTile, TileGrid, TileSkeleton } from '../../components/task-tile'
import { FilterChips, WideSearch } from '../../components/work-list'
import { DESIGN_BOARD_PATH, DESIGN_FEATURE, DESIGN_ROWS_PAGE, designTaskPath, useDesignBoardOptions, useDesignRows } from '../../lib/design-board-api'
import { useDesignTaskChanged } from '../../lib/design-board-realtime'
import type { ListContext } from '../../lib/list-context'
import { storeLabel, taskTitle } from '../../lib/task-look'
import type { DesignStoreOption, DesignTaskRow } from '../../types/design-board'
import { DesignBoard } from './board'
import { storesOf } from './board-scope'
import { FILTER_STATE, filterTags, filtersOf, kindFrom, NO_FILTER, orderFrom, pickFilters, type LookupPatch, type PickFilter } from './lookup-filters'

const LABEL = 'Bảng thiết kế'
const TOAST_MS = 6000
/** A design partner keeps no saved view: the Workspace's views may name staff (`partner_access`). */
const PARTNER_ROLE = 'VET Design Partner'

const URL_STATE = {
  ...FILTER_STATE,
  /** `gallery`: the pictures; `grid`: the Creative Lead's grid. Any other, also of an older address, is the list. */
  view: parseAsString,
  sort: parseAsString,
  page: parseAsInteger.withDefault(1),
}
const addressOf = createSerializer(URL_STATE)
// Every hook of this screen watches every key, also to read one: nuqs 2.10.3 lets a hook forget a key it does not watch
// while React has not drawn the new address, and the list reads the old filters again (47ng/nuqs#1677, fix unreleased).

const VIEWS = [
  { key: 'all', label: 'Tất cả', on: {} },
  { key: 'order', label: 'Trả đơn khách', on: { kind: 'order' } },
  { key: 'templates', label: 'Mẫu store', on: { kind: 'templates' } },
  { key: 'video', label: 'Video', on: { kind: 'video' } },
  { key: 'internal', label: 'Thiết kế công ty', on: { kind: 'internal' } },
  { key: 'late', label: 'Trễ, chưa giao', on: { due: 'overdue', unassigned: 1 } },
] as const satisfies readonly { key: string; label: string; on: LookupPatch }[]
type View = (typeof VIEWS)[number]['key']
/** What a view may have set: the next one takes these off and leaves every other filter. */
const OFF_VIEW: Record<View, LookupPatch> = { all: {}, order: { kind: null }, templates: { kind: null }, video: { kind: null }, internal: { kind: null }, late: { due: null, unassigned: null } }

const NO_STORES: DesignStoreOption[] = []

/**
 * Bảng thiết kế (`/design/board`): every design task a person may read, as a list to look things up in, under filters kept in
 * the address. The Creative Lead also has the grid of the former board (`?view=grid`, `design.points.manage`).
 */
export function DesignLookup() {
  const boot = useBoot()
  const [{ view, kind }] = useQueryStates(URL_STATE)
  const keepKind = useKindOfSavedView()
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : boot.offline ? <OfflineNotice onRetry={boot.reload} /> : <LoadingRows rows={6} />
  if (!hasFeature(boot.data, DESIGN_FEATURE.read)) return <NotFound />
  const mayGrid = hasFeature(boot.data, DESIGN_FEATURE.pointsManage)
  const scope = kindFrom(kind) ?? undefined
  return (
    <div className="contents" onClickCapture={keepKind}>
      {view === 'grid' && mayGrid ? <DesignBoard key={scope} scope={scope} gridOnly /> : <LookupScreen mayCreate={hasFeature(boot.data, DESIGN_FEATURE.create)} mayGrid={mayGrid} />}
    </div>
  )
}

/**
 * The saved views of "Trả đơn khách" and the other kinds do not name their kind (each kind is a list of its own to the
 * server), and applying one replaces the whole address: the kind it was picked under is put back.
 */
function useKindOfSavedView() {
  const location = useLocation()
  const navigation = useNavigationType()
  const [{ kind }, setUrl] = useQueryStates(URL_STATE)
  const picked = useRef<string | null>(null)
  const before = useRef(location)
  useEffect(() => {
    const last = before.current
    const asked = new URLSearchParams(location.search)
    before.current = location
    if (last.key === location.key) return
    // The company's default view comes as a replacement of the entry, with no click, for the kind the screen opened on. That
    // kind is read from the entry it replaced: `kind` itself is already empty a moment before the location changes.
    const held = picked.current ?? (navigation === 'REPLACE' ? new URLSearchParams(last.search).get('kind') : null)
    picked.current = null
    if (held && !asked.get('kind') && asked.size) void setUrl({ kind: held }, { history: 'replace' })
  }, [location, navigation, setUrl])
  return (event: MouseEvent) => {
    // The menu draws outside this box, but its clicks still pass here.
    picked.current = (event.target as Element).closest('[role="menuitem"]') ? kind : null
  }
}

function LookupScreen({ mayCreate: mayAsk, mayGrid }: { mayCreate: boolean; mayGrid: boolean }) {
  const session = useSession()
  const phone = useMediaQuery(MOBILE_QUERY)
  const navigate = useNavigate()
  const { search } = useLocation()
  const [url, setUrl] = useQueryStates(URL_STATE)
  const kind = kindFrom(url.kind)
  const gallery = url.view === 'gallery'
  const partner = session.roles.includes(PARTNER_ROLE)
  // An order task comes from its order: nobody makes one here.
  const mayCreate = mayAsk && kind !== 'order'
  const page = Math.max(1, url.page)
  const { order, column: sort, text: orderText } = orderFrom(url.sort, url.assigned)
  const filters = filtersOf(url)
  const rows = useDesignRows(filters, page, order)
  const options = useDesignBoardOptions()
  const stores = options.data?.stores ?? NO_STORES
  const [toast, setToast] = useState<(Toast & { task?: string }) | null>(null)
  const [creating, setCreating] = useState(false)
  const [filtering, setFiltering] = useState(false)
  const [peek, setPeek] = useState<DesignTaskRow | null>(null)
  // The company's default view is for the kind the screen opened on: choosing another one is a choice of the person.
  const [openedOn] = useState({ kind: url.kind, filtered: new URLSearchParams(search).size > (url.kind ? 1 : 0) })

  useDesignTaskChanged(() => rows.reload(), SCREEN_GAP_MS)

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast((current) => (current?.id === toast.id ? null : current)), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])

  // A page past the last one, of an old link or once tasks left the list: the last page there is.
  const total = rows.data?.total ?? 0
  const lastPage = Math.max(1, Math.ceil(total / DESIGN_ROWS_PAGE))
  const past = rows.data !== null && !rows.loading && page > lastPage
  useEffect(() => {
    if (past) void setUrl({ page: lastPage })
  }, [past, lastPage, setUrl])

  const setFilter = (patch: LookupPatch) => void setUrl({ ...patch, page: null })
  const clearAll = () => setFilter(NO_FILTER)
  const picks = pickFilters(url, options.data)
  const tags = filterTags(url, options.data, setFilter)
  const view: View = url.due === 'overdue' && url.unassigned && !url.kind ? 'late' : (kind ?? 'all')
  const setView = (key: View) => setFilter({ ...OFF_VIEW[view], ...VIEWS.find((entry) => entry.key === key)?.on })

  // What a task opened from here takes along: the way back to this very list, and the tasks around it.
  const context: ListContext = {
    from: 'board',
    back: addressOf(DESIGN_BOARD_PATH, url),
    names: rows.data?.rows.map((row) => row.name) ?? [],
    params: filters,
    order,
    start: (page - 1) * DESIGN_ROWS_PAGE,
    total,
  }
  const openTask = (name: string) => void navigate(designTaskPath(name), { state: context })
  // A row taken over from Lark is only read: a quick look says all there is.
  const open = (name: string) => {
    const row = rows.data?.rows.find((entry) => entry.name === name)
    if (row?.is_legacy) setPeek(row)
    else openTask(name)
  }

  const empty = (
    <div className="grid justify-items-center gap-3 px-4 py-10 text-center">
      <p className="m-0 text-[14px] font-medium text-fg">{tags.length ? 'Không có task nào khớp bộ lọc' : 'Chưa có task nào'}</p>
      {tags.length ? <Button onClick={clearAll}>Xoá lọc</Button> : null}
    </div>
  )
  const paging = { page, total, pageSize: DESIGN_ROWS_PAGE, loading: rows.loading, onPageChange: (next: number) => void setUrl({ page: next }) }
  const columns = lookupColumns(stores, context, setPeek)
  const prefill: TaskPrefill = {
    ...(kind === 'video' && { work_type: 'video' as const }),
    ...(url.store && stores.some((store) => store.name === url.store && store.status === 'live') && { design_store: url.store }),
  }

  return (
    <div className="min-w-0">
      <div className="[&>div]:mb-4">
        <PageHeader
          title={LABEL}
          subtitle={rows.data ? `${formatNumber(total)} task${tags.length || view !== 'all' ? ' khớp bộ lọc' : ''}.` : '\u00a0'}
          actions={
            <>
              <LookSwitch
                value={gallery ? 'gallery' : 'list'}
                mayGrid={mayGrid}
                onChange={(look) => void setUrl(look === 'grid' ? { view: look, sort: null, page: null } : { view: look === 'gallery' ? look : null })}
              />
              {mayCreate ? (
                <Button size="touch" disabled={!options.data} onClick={() => setCreating(true)}>
                  <Plus className="size-4" aria-hidden />
                  Tạo task
                </Button>
              ) : null}
            </>
          }
        />
      </div>
      <FilterChips<View> label="Góc nhìn" value={view} onChange={setView} chips={VIEWS} />
      <div role="group" aria-label="Bộ lọc" className="mt-3 flex flex-wrap items-center gap-2 mobile:flex-nowrap">
        <WideSearch value={url.q ?? ''} onSearch={(text) => setFilter({ q: text.trim() || null })} />
        {phone ? (
          <Button size="touch" onClick={() => setFiltering(true)}>
            <ListFilter className="size-4" aria-hidden />
            {tags.length ? `Bộ lọc (${tags.length})` : 'Bộ lọc'}
          </Button>
        ) : (
          picks.map((pick) => <PickSelect key={pick.key} pick={pick} empty={pick.label} aria-label={pick.label} className="w-[132px] mid:w-[116px]" onPick={(value) => setFilter(pick.patch(value))} />)
        )}
      </div>
      {/* The same height with and without a filter: the list under it never moves. */}
      <div className="my-1.5 flex min-h-11 items-center justify-between gap-3 text-[13px] text-muted mobile:flex-wrap mobile:gap-y-1">
        <div className="flex min-w-0 items-center gap-2 overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
          {tags.length ? (
            <>
              <span className="shrink-0">Đang lọc</span>
              <FilterTags tags={tags} onClearAll={clearAll} className="flex-nowrap [&>*]:shrink-0" />
            </>
          ) : (
            <span>Chưa lọc gì</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3 mobile:w-full mobile:justify-between [&>button]:shrink-0">
          {orderText ? <span className="min-w-0">{orderText}</span> : null}
          {partner ? null : <SavedViewsMenu key={kind} list={kind ? `design_board_${kind}` : 'design_board'} skipDefault={openedOn.filtered || openedOn.kind !== url.kind} />}
        </div>
      </div>
      {options.error ? <ErrorNotice error={options.error} /> : null}
      <div aria-busy={rows.loading || undefined} className={cn('min-h-[640px] transition-opacity duration-150', rows.loading && rows.data && 'opacity-60')}>
        {rows.error ? (
          <div className="grid justify-items-start gap-2">
            <ErrorNotice error={rows.error} />
            <div className="flex gap-2">
              <Button size="touch" onClick={rows.reload}>
                Thử lại
              </Button>
              {tags.length ? (
                <Button size="touch" onClick={clearAll}>
                  Xoá lọc
                </Button>
              ) : null}
            </div>
          </div>
        ) : !rows.data ? (
          rows.offline ? (
            <OfflineNotice onRetry={rows.reload} />
          ) : gallery ? (
            <TileSkeleton tall={kind === 'video'} />
          ) : (
            <ListSkeleton />
          )
        ) : gallery ? (
          rows.data.rows.length ? (
            <>
              <TileGrid label="Ảnh task thiết kế">
                {rows.data.rows.map((task) => (
                  <TaskTile
                    key={task.name}
                    task={task}
                    tall={kind === 'video'}
                    title={
                      task.is_legacy ? (
                        <button type="button" onClick={() => setPeek(task)} className={cn('border-0 bg-transparent p-0 text-left font-semibold text-fg', COVERS)}>
                          {taskTitle(task)}
                        </button>
                      ) : (
                        <Link to={designTaskPath(task.name)} state={context} className={cn('text-fg hover:text-fg', COVERS)}>
                          {taskTitle(task)}
                        </Link>
                      )
                    }
                    sub={
                      <>
                        <TaskCodes task={task} />, {storeText(task, stores)}
                      </>
                    }
                    foot={
                      <>
                        <StatusTag task={task} />
                        {/* On a line of its own: it stands beside a short status only, and the tiles would differ. */}
                        <Due task={task} className="w-full" />
                      </>
                    }
                    // A phone has no room for a second target in a tile: a tap opens the task.
                    onPicture={phone ? undefined : () => setPeek(task)}
                  />
                ))}
              </TileGrid>
              <div className="flex justify-end py-3">
                <TablePager label={LABEL} compact={phone} {...paging} />
              </div>
            </>
          ) : (
            <section aria-label={LABEL} className="rounded-card border border-line bg-surface">
              {empty}
            </section>
          )
        ) : (
          <SortedTable columns={columns.map((column) => column.id ?? '')} sort={sort}>
            <DataTable<DesignTaskRow>
              label={LABEL}
              columns={columns}
              rows={rows.data.rows}
              {...paging}
              // The rows stay, dimmed, while others are read.
              loading={false}
              briefPager
              totalNoun="task"
              sort={sort}
              onSortChange={(next) => void setUrl({ sort: next || null, page: null })}
              getRowId={(row) => row.name}
              density="compact"
              openOnRowClick
              onOpenRow={open}
              rowHref={(name) => designTaskPath(name)}
              renderCard={(task) => (
                <CardBody
                  task={task}
                  stores={stores}
                  sub={
                    <>
                      <TaskCodes task={task} />
                      <span className="block">
                        {[storeLabel(task, stores), task.designer_name || task.designer || 'Chưa giao'].filter(Boolean).join(', ')}
                      </span>
                    </>
                  }
                />
              )}
              empty={empty}
            />
          </SortedTable>
        )}
      </div>
      <TaskPeek task={peek} stores={stores} state={context} onClose={() => setPeek(null)} />
      <FiltersDialog
        open={filtering}
        picks={picks}
        onClose={() => setFiltering(false)}
        onApply={(patch) => {
          setFiltering(false)
          setFilter(patch)
        }}
        onClear={() => {
          setFiltering(false)
          clearAll()
        }}
      />
      <CreateTaskDialog
        open={creating}
        options={options.data && kind ? { ...options.data, stores: storesOf(kind, stores) } : options.data}
        prefill={Object.keys(prefill).length ? prefill : null}
        onClose={() => setCreating(false)}
        onCreated={(created) => {
          setCreating(false)
          setToast({ id: Date.now(), text: `Đã tạo task ${created.sku}`, next: 'Mở task', task: created.task })
          rows.reload()
        }}
        onOpenTask={openTask}
      />
      <ActionToast
        toast={toast}
        onNext={() => {
          if (toast?.task) openTask(toast.task)
        }}
        onClose={() => setToast(null)}
      />
    </div>
  )
}

/** The name of a tile takes the clicks of the whole tile. */
const COVERS = 'after:absolute after:inset-0'

const storeText = (task: DesignTaskRow, stores: readonly DesignStoreOption[]) => stores.find((store) => store.name === task.design_store)?.label || task.design_store || '—'

/** The columns; each but the task has a width of its own, so they stay put under every filter. The ids are the server's orders. */
function lookupColumns(stores: readonly DesignStoreOption[], context: ListContext, onPeek: (task: DesignTaskRow) => void): ColumnDef<DesignTaskRow>[] {
  return [
    {
      id: 'theme',
      header: 'Task',
      meta: { grow: true, selfOpens: true },
      cell: ({ row: { original: task } }) => (
        <TaskCell
          task={task}
          stores={stores}
          href={task.is_legacy ? null : designTaskPath(task.name)}
          state={context}
          sub={<TaskCodes task={task} />}
          picture={
            <button type="button" aria-label={`Xem nhanh ${taskTitle(task)}`} title="Xem nhanh" onClick={() => onPeek(task)} className="shrink-0 cursor-zoom-in rounded-[6px] border-0 bg-transparent p-0">
              <TaskPicture task={task} className="size-12" />
            </button>
          }
        />
      ),
    },
    { id: 'work', header: 'Trạng thái', cell: ({ row }) => <span className="block w-[112px]"><StatusTag task={row.original} /></span> },
    { id: 'kind', header: 'Loại', enableSorting: false, cell: ({ row }) => <span className="block w-[82px]"><KindTag task={row.original} stores={stores} /></span> },
    {
      id: 'store',
      header: 'Store',
      enableSorting: false,
      cell: ({ row }) => (
        <span title={storeText(row.original, stores)} className="block w-[104px] truncate">
          {storeText(row.original, stores)}
        </span>
      ),
    },
    {
      id: 'designer',
      header: 'Designer',
      cell: ({ row: { original: task } }) => {
        const name = task.designer_name || task.designer
        return (
          <span title={name ?? undefined} className={cn('block w-[104px] truncate', !name && 'text-muted')}>
            {name || 'Chưa giao'}
          </span>
        )
      },
    },
    { id: 'due', header: 'Hạn', cell: ({ row }) => <span className="block w-[128px]"><Due task={row.original} /></span> },
  ]
}

function PickSelect({ pick, empty, onPick, value = pick.value, className, ...aria }: { pick: PickFilter; empty: string; value?: string; onPick: (value: string) => void; className?: string; 'aria-label'?: string }) {
  return (
    <Select {...aria} value={value} onChange={(event) => onPick(event.target.value)} className={cn('pr-1', value && 'border-ink font-medium', className)}>
      <option value="">{empty}</option>
      {pick.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </Select>
  )
}

/** The filters of a phone, in a popup: nothing is read until "Áp dụng". */
function FiltersDialog({ open, picks, onClose, onApply, onClear }: { open: boolean; picks: PickFilter[]; onClose: () => void; onApply: (patch: LookupPatch) => void; onClear: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      {open ? <FiltersForm picks={picks} onApply={onApply} onClear={onClear} /> : null}
    </Dialog>
  )
}

function FiltersForm({ picks, onApply, onClear }: { picks: PickFilter[]; onApply: (patch: LookupPatch) => void; onClear: () => void }) {
  const [draft, setDraft] = useState<Record<string, string>>({})
  return (
    <DialogContent title="Bộ lọc">
      <DialogBody className="grid gap-3">
        {picks.map((pick) => (
          <Field key={pick.key} label={pick.label}>
            <PickSelect pick={pick} empty="Tất cả" value={draft[pick.key] ?? pick.value} onPick={(value) => setDraft((now) => ({ ...now, [pick.key]: value }))} />
          </Field>
        ))}
      </DialogBody>
      <DialogFooter>
        <Button size="touch" onClick={onClear}>
          Xoá lọc
        </Button>
        {/* Only what was changed here: a filter of the address with no control stays. */}
        <Button size="touch" variant="primary" onClick={() => onApply(Object.assign({}, ...picks.filter((pick) => draft[pick.key] !== undefined).map((pick) => pick.patch(draft[pick.key] ?? ''))) as LookupPatch)}>
          Áp dụng
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
