import { parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  ErrorNotice,
  PageHeader,
  LoadingRows,
  OfflineNotice,
  QueryState,
  Button,
  hasFeature,
  formatNumber,
  todayInVietnam,
  useBoot,
  NotFound,
} from '@vet/ui'
import {
  DESIGN_BOARD_PATH,
  DESIGN_FEATURE,
  DESIGN_STATUS_LABEL,
  DESIGN_WORK_TYPE_LABEL,
  useDesignBoardOptions,
  useDesignerStats,
  useDesignLeadStats,
  useDesignOverview,
} from '../../lib/design-board-api'
import { Combobox } from '../../components/combobox'
import { MonthPicker } from '../../components/date-picker'
import { YEAR_MONTH, monthLabel } from '../../lib/design-points-api'
import type { DesignBoardScope, DesignOverviewCell, DesignOverviewCount, DesignOverviewQuery, LeadStatsQuery } from '../../types/design-board'
import { SCOPE_SETUP } from './board-scope'
import { DesignerPerformance } from './designer-performance'
import { LeadStatsView } from './lead-stats'

const COUNTS: DesignOverviewCount[] = ['todo', 'in_progress', 'submitted', 'returned', 'paused', 'done', 'overdue']
const WORK_TYPES = ['design', 'video'] as const
/** The screens of the board, in the order of the sidebar. */
const SCOPES = ['templates', 'video', 'order', 'internal'] as const satisfies readonly DesignBoardScope[]
const TABS = ['counts', 'performance', 'lead'] as const
const SOURCES = ['1', 'all'] as const
const FILTER_BOX = 'w-[170px] mobile:w-[calc(50%-4px)]'
const EMPTY = 'Không có task nào khớp bộ lọc.'
const EMPTY_STATS = 'Không có task nào xong trong tháng này theo bộ lọc.'
const NOBODY = 'Chưa giao'
const cellClass = 'whitespace-nowrap border-b border-divider px-3 py-2 text-right'
const firstClass = 'sticky left-0 z-[1] min-w-[140px] border-b border-divider bg-surface px-3 py-2 text-left font-normal [overflow-wrap:anywhere]'
// The total stays in sight at the right edge while the stores scroll under it on a narrow screen.
const totalClass = `${cellClass} sticky right-0 z-[1] bg-surface`
// Order tasks carry no store: their column still needs a heading.
const NO_STORE = 'Không có store'

/** What the address carries (`?scope=&type=&month=&store=&legacy=1|all&count=&tab=`): `scope` is the screen of the board the
 * figures are of (absent: every task), which decides the work type; `count` is the status the table counts, `tab`
 * says whether the page shows those counts, the performance of the designers (`performance`) or the Creative Lead's
 * figures (`lead`); the last two are only for a person with `design.points.read`. */
const urlParsers = {
  scope: parseAsStringLiteral(SCOPES),
  type: parseAsStringLiteral(WORK_TYPES),
  month: parseAsString,
  store: parseAsString,
  legacy: parseAsStringLiteral(SOURCES),
  count: parseAsStringLiteral(COUNTS).withDefault('todo'),
  tab: parseAsStringLiteral(TABS).withDefault('counts'),
}

const countLabel = (count: DesignOverviewCount, month: string): string =>
  count === 'overdue' ? 'Quá hạn' : count === 'done' ? `Xong ${monthLabel(month)}` : DESIGN_STATUS_LABEL[count]

interface PersonRow {
  designer: string | null
  name: string
  cells: Map<string, DesignOverviewCell>
}

/** The cells by designer (by name, the tasks nobody holds last) and the stores they fall in. */
function matrix(cells: DesignOverviewCell[]): { people: PersonRow[]; stores: string[] } {
  const people = new Map<string, PersonRow>()
  for (const cell of cells) {
    const key = cell.designer ?? ''
    const row = people.get(key) ?? { designer: cell.designer, name: cell.designer ? cell.designer_name || cell.designer : NOBODY, cells: new Map() }
    row.cells.set(cell.design_store ?? '', cell)
    people.set(key, row)
  }
  const sorted = [...people.values()].sort((a, b) => Number(a.designer === null) - Number(b.designer === null) || a.name.localeCompare(b.name, 'vi'))
  return { people: sorted, stores: [...new Set(cells.map((cell) => cell.design_store ?? ''))] }
}

/** What a cell counts for a status, as the list its link opens holds it: "Cần sửa" also has the done tasks with a fix asked. */
const countOf = (cell: DesignOverviewCell | undefined, count: DesignOverviewCount): number =>
  cell ? cell[count] + (count === 'returned' ? (cell.fixing ?? 0) : 0) : 0

const sum = (cells: Iterable<DesignOverviewCell | undefined>, count: DesignOverviewCount): number => {
  let total = 0
  for (const cell of cells) total += countOf(cell, count)
  return total
}

/** A count that opens the list of the board on those tasks, or a plain number when there is nothing to open. */
function Count({ value, to, label }: { value: number; to: string | null; label: string }) {
  if (value === 0) return <span className="text-muted">0</span>
  return to ? (
    <Link to={to} aria-label={label} className="font-medium underline">
      {formatNumber(value)}
    </Link>
  ) : (
    <>{formatNumber(value)}</>
  )
}

/**
 * Tổng quan thiết kế (`/design/overview`): how many tasks each designer has in each store, for one status at a time,
 * with the totals of each row and column. The filters are those of the board and stay in the address; a count opens
 * the list of the board on those tasks.
 */
export function DesignOverview() {
  const boot = useBoot()
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : boot.offline ? <OfflineNotice onRetry={boot.reload} /> : <LoadingRows rows={6} />
  // HR reads the performance of the designers and the Creative Lead's figures without the board: the page then holds only those views.
  const canBoard = hasFeature(boot.data, DESIGN_FEATURE.read)
  const canStats = hasFeature(boot.data, DESIGN_FEATURE.pointsRead)
  if (!canBoard && !canStats) return <NotFound />
  return <OverviewScreen canBoard={canBoard} canStats={canStats} />
}

function OverviewScreen({ canBoard, canStats }: { canBoard: boolean; canStats: boolean }) {
  const [url, setUrl] = useQueryStates(urlParsers, { history: 'push' })
  const month = url.month && YEAR_MONTH.test(url.month) ? url.month : todayInVietnam().slice(0, 7)
  // Only a reader of the board picks a screen: for anyone else a `scope` in the address is ignored, never a hidden filter.
  const scope = canBoard ? url.scope : null
  // A screen has decided the work type already: the picker is hidden and what the address says of it is not asked.
  const type = scope ? null : url.type
  const params: DesignOverviewQuery = {
    month,
    ...(scope ? { scope } : {}),
    ...(type ? { work_type: type } : {}),
    ...(url.store ? { design_store: url.store } : {}),
    ...(url.legacy === '1' ? { legacy: 1 as const } : url.legacy === 'all' ? { legacy: 'all' as const } : {}),
  }
  const lead = canStats && url.tab === 'lead'
  const performance = canStats && !lead && (url.tab === 'performance' || !canBoard)
  const leadParams: LeadStatsQuery = { month, ...(scope ? { scope } : {}), ...(type ? { work_type: type } : {}), ...(url.store ? { design_store: url.store } : {}) }
  const overview = useDesignOverview(params, canBoard && !lead)
  const stats = useDesignerStats(params, performance)
  const leadStats = useDesignLeadStats(leadParams, lead)
  const options = useDesignBoardOptions(canBoard)
  const stores = options.data?.stores ?? []
  const storeLabel = (store: string) => (store ? stores.find((entry) => entry.name === store)?.label || store : NO_STORE)
  const count = url.count
  const cells = overview.data?.cells ?? []
  const filtered = lead ? Boolean(scope || url.type || url.store) : Boolean(scope || url.type || url.store || url.legacy)

  // The list of the board under the same filters, narrowed to a store, a designer and the status counted. The board
  // has no month, so its done list would hold more than the done count of the month: that count opens nothing.
  const listOf: Record<string, string> = scope ? { view: 'list', kind: scope } : { view: 'list' }
  const boardLink = (store: string | null, designer: string | null, unassigned = false): string | null => {
    // The board has no filter for the tasks of no store, so their column opens nothing rather than every store.
    if (count === 'done' || store === '') return null
    const query = new URLSearchParams({ ...listOf, ...(count === 'overdue' ? { due: 'overdue' } : { status: count }) })
    const where = store ?? url.store
    if (where) query.set('store', where)
    if (designer) query.set('designer', designer)
    if (unassigned) query.set('unassigned', '1')
    if (type) query.set('type', type)
    // The board shows both sources when none is named; the overview counts the board's own tasks unless told otherwise,
    // so the link names the source it counted.
    if (url.legacy !== 'all') query.set('legacy', url.legacy === '1' ? '1' : '0')
    return `${DESIGN_BOARD_PATH}?${query.toString()}`
  }

  // A list of the board under the filters of the Creative Lead's figures: its own tasks, whatever the status or person.
  const leadLink = (extra: Record<string, string>): string => {
    const query = new URLSearchParams({ ...listOf, ...extra, legacy: '0' })
    if (url.store) query.set('store', url.store)
    if (type) query.set('type', type)
    return `${DESIGN_BOARD_PATH}?${query.toString()}`
  }

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageHeader title="Tổng quan thiết kế" />
      <div role="group" aria-label="Bộ lọc" className="flex min-w-0 flex-wrap items-center gap-2">
        {canBoard ? (
          <Combobox
            aria-label="Màn"
            boxClassName={FILTER_BOX}
            options={[{ value: '', label: 'Tất cả' }, ...SCOPES.map((scope) => ({ value: scope, label: SCOPE_SETUP[scope].title }))]}
            value={scope ?? ''}
            onChange={(next) => void setUrl({ scope: (next || null) as DesignBoardScope | null, ...(next ? { type: null } : {}) })}
          />
        ) : null}
        {scope ? null : (
          <Combobox
            aria-label="Loại việc"
            boxClassName={FILTER_BOX}
            options={[{ value: '', label: 'Mọi loại việc' }, ...WORK_TYPES.map((work) => ({ value: work, label: DESIGN_WORK_TYPE_LABEL[work] }))]}
            value={url.type ?? ''}
            onChange={(next) => void setUrl({ type: (next || null) as (typeof WORK_TYPES)[number] | null })}
          />
        )}
        {canBoard ? (
          <Combobox
            aria-label="Store"
            boxClassName={FILTER_BOX}
            options={[{ value: '', label: 'Mọi store' }, ...stores.map((store) => ({ value: store.name, label: store.label || store.name }))]}
            value={url.store ?? ''}
            emptyText="Không có store khớp."
            onChange={(next) => void setUrl({ store: next || null })}
          />
        ) : null}
        <MonthPicker aria-label={lead ? 'Tháng' : 'Tháng tính task xong'} className={FILTER_BOX} value={month} onChange={(next) => void setUrl({ month: next })} />
        {/* The board's own tasks by default: points and performance are judged on them, the Lark rows only on request. */}
        {lead ? null : (
          <Combobox
            aria-label="Nguồn"
            boxClassName={FILTER_BOX}
            options={[
              { value: '', label: 'Task ERP' },
              { value: '1', label: 'Lịch sử Lark' },
              { value: 'all', label: 'Mọi nguồn' },
            ]}
            value={url.legacy ?? ''}
            onChange={(next) => void setUrl({ legacy: (next || null) as (typeof SOURCES)[number] | null })}
          />
        )}
      </div>
      {canStats ? (
        <div role="group" aria-label="Chế độ xem" className="flex flex-wrap gap-1">
          {canBoard ? (
            <Button size="sm" className="mobile:h-11" variant={performance || lead ? 'secondary' : 'ink'} aria-pressed={!performance && !lead} onClick={() => void setUrl({ tab: null })}>
              Số task
            </Button>
          ) : null}
          <Button size="sm" className="mobile:h-11" variant={performance ? 'ink' : 'secondary'} aria-pressed={performance} onClick={() => void setUrl({ tab: 'performance' })}>
            Hiệu suất designer
          </Button>
          <Button size="sm" className="mobile:h-11" variant={lead ? 'ink' : 'secondary'} aria-pressed={lead} onClick={() => void setUrl({ tab: 'lead' })}>
            Chỉ số
          </Button>
        </div>
      ) : null}
      {performance || lead ? null : (
        <div role="group" aria-label="Đếm theo" className="flex flex-wrap gap-1">
          {COUNTS.map((entry) => (
            <Button key={entry} size="sm" className="mobile:h-11" variant={count === entry ? 'ink' : 'secondary'} aria-pressed={count === entry} onClick={() => void setUrl({ count: entry })}>
              {countLabel(entry, month)}
              {/* The space keeps the label and the number apart in the name a screen reader says; the flex gap draws it. */}
              {overview.data ? <> <span className="tabular-nums">{formatNumber(sum(cells, entry))}</span></> : null}
            </Button>
          ))}
        </div>
      )}
      {options.error ? <ErrorNotice error={options.error} /> : null}
      {lead ? (
        <LeadStatsView
          stats={leadStats}
          month={month}
          filtered={filtered}
          onClear={() => void setUrl({ scope: null, type: null, store: null })}
          link={canBoard ? leadLink : null}
          // The figures are of the board's own tasks: the counts open on that source too.
          onLoad={canBoard ? () => void setUrl({ tab: null, count: 'overdue', legacy: null }) : null}
        />
      ) : performance ? (
        <QueryState query={stats} rows={6}>
          {(data) =>
            data.rows.length === 0 ? (
              <EmptyNotice text={EMPTY_STATS} filtered={filtered} onClear={() => void setUrl({ scope: null, type: null, store: null, legacy: null })} />
            ) : (
              <DesignerPerformance rows={data.rows} caption={`Hiệu suất designer ${monthLabel(month)}`} />
            )
          }
        </QueryState>
      ) : (
        <QueryState query={overview} rows={6}>
          {(data) =>
            data.cells.length === 0 ? (
              <EmptyNotice text={EMPTY} filtered={filtered} onClear={() => void setUrl({ scope: null, type: null, store: null, legacy: null })} />
            ) : (
              <Matrix cells={data.cells} caption={`${countLabel(count, month)} theo designer và store`} count={count} storeLabel={storeLabel} boardLink={boardLink} />
            )
          }
        </QueryState>
      )}
    </div>
  )
}

function EmptyNotice({ text, filtered, onClear }: { text: string; filtered: boolean; onClear: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-card border border-line p-4 text-[13.5px] text-fg-2">
      {text}
      {filtered ? (
        <Button size="sm" className="mobile:h-11" onClick={onClear}>
          Xoá lọc
        </Button>
      ) : null}
    </div>
  )
}

function Matrix({
  cells,
  caption,
  count,
  storeLabel,
  boardLink,
}: {
  cells: DesignOverviewCell[]
  caption: string
  count: DesignOverviewCount
  storeLabel: (store: string) => string
  boardLink: (store: string | null, designer: string | null, unassigned?: boolean) => string | null
}) {
  const { people, stores } = matrix(cells)
  // What a screen reader says of a count link: "3 task chờ làm, <designer>, <store>".
  const what = count === 'overdue' ? 'quá hạn' : DESIGN_STATUS_LABEL[count].toLowerCase()
  const name = (value: number, person: string, store: string) => `${formatNumber(value)} task ${what}, ${person}, ${store}`
  const ordered = [...stores].sort((a, b) => storeLabel(a).localeCompare(storeLabel(b), 'vi'))
  const head = (children: ReactNode, key?: string) => (
    <th key={key} scope="col" className={`${cellClass} font-medium`}>
      {children}
    </th>
  )
  return (
    <div className="overflow-x-auto rounded-card border border-divider">
      <table className="w-full border-collapse text-[13px] tabular-nums">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-muted">
          <tr>
            <th scope="col" className={`${firstClass} font-medium`}>
              Designer
            </th>
            {ordered.map((store) => head(storeLabel(store), store))}
            <th scope="col" className={`${totalClass} font-medium`}>
              Tổng
            </th>
          </tr>
        </thead>
        <tbody>
          {people.map((person) => (
            <tr key={person.designer ?? ''}>
              <th scope="row" className={firstClass}>
                {person.name}
              </th>
              {ordered.map((store) => (
                <td key={store} className={cellClass}>
                  <Count
                    value={countOf(person.cells.get(store), count)}
                    to={boardLink(store, person.designer, person.designer === null)}
                    label={name(countOf(person.cells.get(store), count), person.name, storeLabel(store))}
                  />
                </td>
              ))}
              <td className={`${totalClass} font-semibold`}>
                <Count
                  value={sum(person.cells.values(), count)}
                  to={boardLink(null, person.designer, person.designer === null)}
                  label={name(sum(person.cells.values(), count), person.name, 'mọi store')}
                />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="font-semibold">
          <tr>
            <th scope="row" className={`${firstClass} font-semibold`}>
              Tổng
            </th>
            {ordered.map((store) => (
              <td key={store} className={cellClass}>
                <Count
                  value={sum(cells.filter((cell) => (cell.design_store ?? '') === store), count)}
                  to={boardLink(store, null)}
                  label={name(sum(cells.filter((cell) => (cell.design_store ?? '') === store), count), 'mọi designer', storeLabel(store))}
                />
              </td>
            ))}
            <td className={totalClass}>
              <Count value={sum(cells, count)} to={boardLink(null, null)} label={name(sum(cells, count), 'mọi designer', 'mọi store')} />
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
