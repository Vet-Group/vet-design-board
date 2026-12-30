import type { ColumnDef } from '@tanstack/react-table'
import { Plus, X } from 'lucide-react'
import { parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { useEffect, useState, type ReactNode } from 'react'
import {
  ActionToast,
  type Toast,
  BulkBar,
  DataTable,
  ErrorNotice,
  PageHeader,
  LoadingRows,
  OfflineNotice,
  QueryState,
  SearchBox,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  Field,
  Input,
  Select,
  Textarea,
  useSession,
  useDensity,
  type UiError,
  type Query,
  type Density,
  hasFeature,
  formatNumber,
  formatServerDatetime,
  useBoot,
  NotFound,
} from '@vet/ui'
import { Combobox } from '../../components/combobox'
import { DESIGN_FEATURE, uploadPrivateImage } from '../../lib/design-board-api'
import { CATEGORY_PAGE, useCategoryPage, useDesignCatalogOptions, useDesignStores, usePointsImpact, useSaveCategory, useSaveProduct, useSetProductCode, useSetStoreChannel } from '../../lib/design-catalog-api'
import type { DesignStoreList, DesignCategoryFilters, DesignCategoryRow, DesignChannelStore, DesignProductLine, DesignProductRow, DesignStoreRow, DesignSupplierRef } from '../../types/design-catalog'
import { Toggle } from './board'

const TOAST_MS = 6000
const FILTER_BOX = 'w-[190px] mobile:w-[calc(50%-4px)]'
const EMPTY = 'Chưa có loại thiết kế nào.'
const NO_MATCH = 'Không có loại thiết kế khớp bộ lọc.'
/** What a new value of the points changes (`design_catalog.py`): a task takes its points when it is approved. */
const POINTS_NOTE = 'Điểm mới chỉ tính cho task duyệt sau khi lưu. Task đã xong giữ điểm cũ, tháng đã chốt không đổi.'

/** What the address carries (`?tab=products|stores&noline=1&unconfirmed=1&q=&product=&group=&active=&page=&sort=`). */
const urlParsers = {
  tab: parseAsStringLiteral(['products', 'stores'] as const),
  noline: parseAsInteger,
  unconfirmed: parseAsInteger,
  q: parseAsString,
  product: parseAsString,
  group: parseAsString,
  active: parseAsInteger,
  page: parseAsInteger.withDefault(1),
  sort: parseAsString,
}

const TABS = [
  { tab: null, label: 'Loại thiết kế' },
  { tab: 'products', label: 'Sản phẩm' },
  { tab: 'stores', label: 'Store thiết kế' },
] as const

const ActiveBadge = ({ active }: { active: 0 | 1 }) => (active ? <Badge tone="success">Đang dùng</Badge> : <Badge tone="neutral">Đã tắt</Badge>)
const Num = ({ children }: { children: ReactNode }) => <span className="block text-right tabular-nums">{children}</span>

function categoryColumns(onEdit: ((row: DesignCategoryRow) => void) | null, onCode: ((row: DesignCategoryRow) => void) | null): ColumnDef<DesignCategoryRow>[] {
  const out: ColumnDef<DesignCategoryRow>[] = [
    { id: 'category_name', header: 'Loại thiết kế', cell: ({ row }) => <span className="block min-w-[180px] font-medium [overflow-wrap:anywhere]">{row.original.category_name}</span> },
    { id: 'product', header: 'Sản phẩm', cell: ({ row }) => row.original.product ?? '—' },
    { id: 'group_name', header: 'Nhóm', cell: ({ row }) => row.original.group_name ?? '—' },
    { id: 'difficulty', header: 'Độ khó', enableSorting: false, cell: ({ row }) => row.original.difficulty ?? '—' },
    { id: 'points', header: 'Điểm', cell: ({ row }) => <Num>{formatNumber(row.original.points)}</Num> },
    { id: 'active', header: 'Trạng thái', enableSorting: false, cell: ({ row }) => <ActiveBadge active={row.original.active} /> },
  ]
  if (onEdit || onCode) {
    out.push({
      id: 'edit',
      header: () => <span className="sr-only">Thao tác</span>,
      enableSorting: false,
      meta: { tight: true },
      cell: ({ row }) => (
        <span className="flex gap-1">
          {onCode ? (
            <Button size="sm" onClick={() => onCode(row.original)}>
              Đổi mã
            </Button>
          ) : null}
          {onEdit ? (
            <Button size="sm" onClick={() => onEdit(row.original)}>
              Sửa
            </Button>
          ) : null}
        </span>
      ),
    })
  }
  return out
}

const STORE_STATUS: Record<DesignStoreRow['status'], string> = { legacy: 'Chưa mở trên ERP', live: 'Đang mở', closed: 'Đã đóng' }
/** Whether a store takes the order tasks of its channel store: only a live store of the company does (`design_order.pick_store`). */
const takesOrders = (row: DesignStoreRow) => row.status === 'live' && !row.partner && !row.internal
/** A partner's or an internal store keeps the channel store that decides who sees it: the server refuses to change it here. */
const channelEditable = (row: DesignStoreRow) => !row.partner && !row.internal

function storeColumns(channels: DesignChannelStore[], onEdit: ((row: DesignStoreRow) => void) | null): ColumnDef<DesignStoreRow>[] {
  const out: ColumnDef<DesignStoreRow>[] = [
    { id: 'store_code', header: 'Mã store', enableSorting: false, cell: ({ row }) => <span className="font-mono">{row.original.store_code}</span> },
    { id: 'label', header: 'Tên', enableSorting: false, cell: ({ row }) => <span className="[overflow-wrap:anywhere]">{row.original.label}</span> },
    { id: 'status', header: 'Trạng thái', enableSorting: false, cell: ({ row }) => STORE_STATUS[row.original.status] },
    {
      id: 'kind',
      header: 'Loại',
      enableSorting: false,
      cell: ({ row }) => (row.original.partner ? 'Đối tác' : row.original.internal ? 'Nội bộ' : 'Công ty'),
    },
    { id: 'channel_store', header: 'Store kênh bán', enableSorting: false, cell: ({ row }) => <ChannelCell row={row.original} channels={channels} /> },
  ]
  if (onEdit) {
    out.push({
      id: 'edit',
      header: () => <span className="sr-only">Thao tác</span>,
      enableSorting: false,
      meta: { tight: true },
      cell: ({ row }) =>
        channelEditable(row.original) ? (
          <Button size="sm" aria-label={`${row.original.channel_store ? 'Đổi' : 'Gắn'} store kênh bán của ${row.original.store_code}`} onClick={() => onEdit(row.original)}>
            {row.original.channel_store ? 'Đổi' : 'Gắn'}
          </Button>
        ) : null,
    })
  }
  return out
}

/** The channel store of a design store, or the flag that a live store of the company has none, so no order goes to it. */
function ChannelCell({ row, channels }: { row: DesignStoreRow; channels: DesignChannelStore[] }) {
  if (row.channel_store) {
    const name = channels.find((entry) => entry.name === row.channel_store)?.display_name
    return <span className="[overflow-wrap:anywhere]">{name ? `${row.channel_store} · ${name}` : row.channel_store}</span>
  }
  return takesOrders(row) ? <Badge tone="warn">Chưa gắn</Badge> : <span>—</span>
}

function productColumns(onEdit: ((row: DesignProductRow) => void) | null): ColumnDef<DesignProductRow>[] {
  const out: ColumnDef<DesignProductRow>[] = [
    { id: 'name', header: 'Mã sản phẩm', enableSorting: false, cell: ({ row }) => <span className="font-mono">{row.original.name}</span> },
    { id: 'label', header: 'Tên', enableSorting: false, cell: ({ row }) => row.original.label ?? '—' },
    { id: 'product_line', header: 'Dòng sản phẩm', enableSorting: false, cell: ({ row }) => row.original.product_line ?? '—' },
    { id: 'for_video', header: 'Video', enableSorting: false, cell: ({ row }) => (row.original.for_video ? 'Có' : '—') },
    { id: 'active', header: 'Trạng thái', enableSorting: false, cell: ({ row }) => <ActiveBadge active={row.original.active} /> },
  ]
  if (onEdit) {
    out.push({
      id: 'edit',
      header: () => <span className="sr-only">Thao tác</span>,
      enableSorting: false,
      meta: { tight: true },
      cell: ({ row }) => (
        <Button size="sm" onClick={() => onEdit(row.original)}>
          Sửa
        </Button>
      ),
    })
  }
  return out
}

/**
 * Danh mục thiết kế (`/design/catalog`): the design categories with their points, and the products whose codes start a
 * SKU. The board's readers and Fulfillment's catalog staff read it. The Creative Lead changes the categories, Fulfillment
 * the product codes and which code each category takes, one category or the selected ones at a time (`options().can`
 * says which); a record is turned off rather than deleted, and a code turned off is never offered. Filters, the tab and
 * the page stay in the address.
 */
export function DesignCatalog() {
  const boot = useBoot()
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : boot.offline ? <OfflineNotice onRetry={boot.reload} /> : <LoadingRows rows={6} />
  if (!hasFeature(boot.data, DESIGN_FEATURE.read) && !hasFeature(boot.data, DESIGN_FEATURE.productManage)) return <NotFound />
  return <CatalogScreen />
}

function CatalogScreen() {
  const session = useSession()
  // The design stores are the board's: Fulfillment's catalog staff, with no role of the board, have no tab for them.
  const mayStores = hasFeature(useBoot().data, DESIGN_FEATURE.read)
  const [density] = useDensity(session.user, session.roles)
  const [url, setUrl] = useQueryStates(urlParsers, { history: 'push' })
  const [category, setCategory] = useState<DesignCategoryRow | 'new' | null>(null)
  const [product, setProduct] = useState<DesignProductRow | 'new' | null>(null)
  const [store, setStore] = useState<DesignStoreRow | null>(null)
  // The categories whose product code Fulfillment is setting, and those it selected in the list.
  const [codeOf, setCodeOf] = useState<DesignCategoryRow[] | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [toast, setToast] = useState<Toast | null>(null)
  const products = url.tab === 'products'
  const stores = url.tab === 'stores' && mayStores
  const filters: DesignCategoryFilters = {
    ...(url.product ? { product: url.product } : {}),
    ...(url.unconfirmed ? { product_confirmed: 0 } : {}),
    ...(url.group ? { group_name: url.group } : {}),
    ...(url.active === 0 || url.active === 1 ? { active: url.active } : {}),
  }
  const q = url.q?.trim() ?? ''
  const options = useDesignCatalogOptions()
  const list = useCategoryPage(filters, q, url.page, url.sort ?? '')
  const storeList = useDesignStores(stores)
  // A page past the last one (its rows left it, say a type turned off under "active"): go to the last page there is.
  const lastPage = Math.max(1, Math.ceil((list.data?.total ?? 0) / CATEGORY_PAGE))
  useEffect(() => {
    if (list.data && !list.loading && url.page > lastPage) void setUrl({ page: lastPage }, { history: 'replace' })
  }, [list.data, list.loading, url.page, lastPage, setUrl])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast((current) => (current?.id === toast.id ? null : current)), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])
  const done = (text: string) => {
    setCategory(null)
    setProduct(null)
    setCodeOf(null)
    setStore(null)
    setSelected(new Set())
    setToast({ id: Date.now(), text })
    list.reload()
    options.reload()
    if (stores) storeList.reload()
  }
  const setFilter = (patch: Partial<{ q: string | null; product: string | null; group: string | null; active: number | null; unconfirmed: number | null }>) => {
    setSelected(new Set())
    void setUrl({ ...patch, page: 1 })
  }
  const filtered = Object.keys(filters).length > 0 || q !== ''
  // A person the server refuses the catalog (a design partner who typed the address) sees no screen at all.
  if (options.error?.kind === 'permission') return <NotFound />
  const allProducts = options.data?.products ?? []
  const can = options.data?.can ?? { categories: false, products: false }
  const mayWrite = products ? can.products : can.categories
  const pageRows = list.data?.rows ?? []
  const chosen = pageRows.filter((row) => selected.has(row.name))

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageHeader
        title="Danh mục thiết kế"
        actions={
          <>
            <div role="group" aria-label="Danh mục" className="flex gap-1">
              {TABS.filter((entry) => entry.tab !== 'stores' || mayStores).map((entry) => (
                <Button key={entry.label} size="sm" variant={url.tab === entry.tab ? 'ink' : 'secondary'} aria-pressed={url.tab === entry.tab} onClick={() => void setUrl({ tab: entry.tab, page: 1 })}>
                  {entry.label}
                </Button>
              ))}
            </div>
            {mayWrite && !stores ? (
              <Button variant="primary" size="touch" disabled={!options.data} onClick={() => (products ? setProduct('new') : setCategory('new'))}>
                <Plus className="size-4" aria-hidden />
                {products ? 'Thêm sản phẩm' : 'Thêm loại'}
              </Button>
            ) : null}
          </>
        }
      />
      {stores ? (
        <StoreTab query={storeList} canEdit={can.categories} density={density} onEdit={setStore} />
      ) : products ? (
        <QueryState query={options} rows={6}>
          {(data) => {
            const rows = url.noline ? data.products.filter((row) => !row.product_line) : data.products
            return (
              <>
                <div role="group" aria-label="Bộ lọc" className="flex flex-wrap items-center gap-2">
                  <Toggle pressed={Boolean(url.noline)} onChange={(next) => void setUrl({ noline: next ? 1 : null })}>
                    Chưa có dòng sản phẩm
                  </Toggle>
                </div>
                <DataTable<DesignProductRow>
                  label="Sản phẩm thiết kế"
                  columns={productColumns(mayWrite ? setProduct : null)}
                  rows={rows}
                  total={rows.length}
                  page={1}
                  pageSize={Math.max(rows.length, 1)}
                  onPageChange={() => undefined}
                  getRowId={(row) => row.name}
                  density={density}
                  pager={false}
                  renderCard={(row) => (
                    <span className="flex min-w-0 flex-col gap-0.5 text-left text-[13px]">
                      <span className="font-mono font-semibold">{row.name}</span>
                      <span className="text-muted">{[row.label, row.product_line, row.for_video ? 'Video' : null].filter(Boolean).join(' · ') || '—'}</span>
                      <ActiveBadge active={row.active} />
                    </span>
                  )}
                  onOpenRow={mayWrite ? (name) => setProduct(data.products.find((row) => row.name === name) ?? null) : undefined}
                  openOnRowClick={mayWrite}
                  empty={url.noline ? 'Mã nào cũng đã có dòng sản phẩm.' : 'Chưa có sản phẩm nào.'}
                />
              </>
            )
          }}
        </QueryState>
      ) : (
        <>
          <div role="group" aria-label="Bộ lọc" className="flex min-w-0 flex-wrap items-center gap-2">
            <Combobox
              aria-label="Sản phẩm"
              boxClassName={FILTER_BOX}
              options={[
                { value: '', label: 'Mọi sản phẩm' },
                ...allProducts.filter((entry) => entry.active || entry.name === url.product).map((entry) => ({ value: entry.name, label: entry.name, detail: entry.label || undefined })),
              ]}
              value={url.product ?? ''}
              emptyText="Không có sản phẩm khớp."
              onChange={(next) => setFilter({ product: next || null })}
            />
            <Combobox
              aria-label="Nhóm"
              boxClassName={FILTER_BOX}
              options={[{ value: '', label: 'Mọi nhóm' }, ...(options.data?.groups ?? []).map((group) => ({ value: group, label: group }))]}
              value={url.group ?? ''}
              emptyText="Không có nhóm khớp."
              onChange={(next) => setFilter({ group: next || null })}
            />
            <Combobox
              aria-label="Trạng thái"
              boxClassName={FILTER_BOX}
              options={[
                { value: '', label: 'Mọi trạng thái' },
                { value: '1', label: 'Đang dùng' },
                { value: '0', label: 'Đã tắt' },
              ]}
              value={url.active === null || url.active === undefined ? '' : String(url.active)}
              onChange={(next) => setFilter({ active: next === '' ? null : Number(next) })}
            />
            {can.products ? (
              <Toggle pressed={Boolean(url.unconfirmed)} onChange={(next) => setFilter({ unconfirmed: next ? 1 : null })}>
                Chưa có mã mới
              </Toggle>
            ) : null}
            <div className="flex flex-1 mobile:basis-full">
              <SearchBox value={url.q ?? ''} onSearch={(text) => void setUrl({ q: text.trim() || null, page: 1 }, { history: 'replace' })} label="Tìm loại thiết kế" placeholder="Tìm loại thiết kế" />
            </div>
          </div>
          {options.error ? <ErrorNotice error={options.error} /> : null}
          {can.products ? (
            <BulkBar selected={chosen.length} total={chosen.length} allMatching={false} onSelectAllMatching={() => undefined} onClear={() => setSelected(new Set())}>
              <Button variant="primary" onClick={() => setCodeOf(chosen)}>
                {`Đổi mã cho ${formatNumber(chosen.length)} loại`}
              </Button>
            </BulkBar>
          ) : null}
          {list.error ? (
            <div className="flex flex-col items-start gap-2">
              <ErrorNotice error={list.error} />
              <Button onClick={list.reload}>Thử lại</Button>
            </div>
          ) : (
            <DataTable<DesignCategoryRow>
              label="Loại thiết kế"
              columns={categoryColumns(can.categories ? setCategory : null, can.products ? (row) => setCodeOf([row]) : null)}
              rows={pageRows}
              total={list.data?.total ?? 0}
              page={url.page}
              pageSize={CATEGORY_PAGE}
              onPageChange={(next) => {
                setSelected(new Set())
                void setUrl({ page: next })
              }}
              sort={url.sort ?? ''}
              onSortChange={(sort) => void setUrl({ sort: sort || null, page: 1 })}
              getRowId={(row) => row.name}
              density={density}
              loading={list.loading && !list.data}
              selected={can.products ? selected : undefined}
              onSelectedChange={can.products ? setSelected : undefined}
              selectCards={can.products}
              onOpenRow={(name) => {
                const row = pageRows.find((entry) => entry.name === name)
                if (!row) return
                // Fulfillment opens a category to set its code; the Creative Lead and the readers open its form.
                if (can.products && !can.categories) setCodeOf([row])
                else setCategory(row)
              }}
              openOnRowClick
              renderCard={(row) => (
                <span className="flex min-w-0 flex-col gap-0.5 text-left text-[13px]">
                  <span className="font-semibold [overflow-wrap:anywhere]">{row.category_name}</span>
                  <span className="text-muted">{[row.product, row.group_name].filter(Boolean).join(' · ') || '—'}</span>
                  <span className="flex items-center gap-2 tabular-nums">
                    {formatNumber(row.points)} điểm <ActiveBadge active={row.active} />
                  </span>
                </span>
              )}
              empty={
                filtered ? (
                  <span className="flex flex-col items-start gap-2">
                    {NO_MATCH}
                    <Button size="sm" onClick={() => setFilter({ q: null, product: null, group: null, active: null, unconfirmed: null })}>
                      Xoá lọc
                    </Button>
                  </span>
                ) : (
                  EMPTY
                )
              }
              totalNoun="loại"
            />
          )}
        </>
      )}
      {category ? (
        <CategoryDialog
          row={category === 'new' ? null : category}
          products={allProducts}
          groups={options.data?.groups ?? []}
          readOnly={!can.categories}
          onClose={() => setCategory(null)}
          onDone={done}
        />
      ) : null}
      {product ? <ProductDialog row={product === 'new' ? null : product} lines={options.data?.lines ?? []} onClose={() => setProduct(null)} onDone={done} /> : null}
      {store ? <StoreChannelDialog row={store} channels={storeList.data?.channel_stores ?? []} canUnlink={storeList.data?.can_unlink ?? false} onClose={() => setStore(null)} onDone={done} /> : null}
      {codeOf ? <ProductCodeDialog rows={codeOf} products={allProducts} lines={options.data?.lines ?? []} onClose={() => setCodeOf(null)} onDone={done} /> : null}
      <ActionToast toast={toast} onNext={() => setToast(null)} onClose={() => setToast(null)} />
    </div>
  )
}

function StoreTab({ query, canEdit, density, onEdit }: { query: Query<DesignStoreList>; canEdit: boolean; density: Density; onEdit: (row: DesignStoreRow) => void }) {
  return (
    <QueryState query={query} rows={6}>
      {(data) => (
        <DataTable<DesignStoreRow>
          label="Store thiết kế"
          columns={storeColumns(data.channel_stores, canEdit ? onEdit : null)}
          rows={data.rows}
          total={data.rows.length}
          page={1}
          pageSize={Math.max(data.rows.length, 1)}
          onPageChange={() => undefined}
          getRowId={(row) => row.name}
          density={density}
          pager={false}
          renderCard={(row) => (
            <span className="flex min-w-0 flex-col gap-0.5 text-left text-[13px]">
              <span className="font-semibold [overflow-wrap:anywhere]">
                <span className="font-mono">{row.store_code}</span> · {row.label}
              </span>
              <span className="text-muted">{[STORE_STATUS[row.status], row.partner ? 'Đối tác' : row.internal ? 'Nội bộ' : null].filter(Boolean).join(' · ')}</span>
              <span className="self-start">
                <ChannelCell row={row} channels={data.channel_stores} />
              </span>
            </span>
          )}
          onOpenRow={
            canEdit
              ? (name) => {
                  const row = data.rows.find((entry) => entry.name === name)
                  if (row && channelEditable(row)) onEdit(row)
                }
              : undefined
          }
          openOnRowClick={canEdit}
          empty="Chưa có store thiết kế nào."
        />
      )}
    </QueryState>
  )
}

/** Link a design store to a channel store, or unlink it (`set_store_channel`); nothing else of the store changes. Only a person with every store unlinks. */
function StoreChannelDialog({ row, channels, canUnlink, onClose, onDone }: { row: DesignStoreRow; channels: DesignChannelStore[]; canUnlink: boolean; onClose: () => void; onDone: (text: string) => void }) {
  const save = useSetStoreChannel()
  const [channel, setChannel] = useState(row.channel_store ?? '')
  const [error, setError] = useState<UiError | null>(null)
  // The store's own channel store stays in the list when the server no longer offers it (a partner's store holds it now).
  const offered = !row.channel_store || channels.some((entry) => entry.name === row.channel_store) ? channels : [...channels, { name: row.channel_store, display_name: null }]
  const submit = async () => {
    setError(null)
    try {
      await save.run({ store: row.name, ...(channel ? { channel_store: channel } : {}) })
      onDone(channel ? `Đã gắn store ${row.store_code} với ${channel}` : `Đã bỏ store kênh bán của ${row.store_code}`)
    } catch (failure) {
      setError(failure as UiError)
    }
  }
  return (
    <Dialog open onOpenChange={(next) => (!next && !save.busy ? onClose() : undefined)}>
      <DialogContent title={`Store kênh bán của ${row.store_code}`}>
        <DialogBody>
          {error ? <ErrorNotice error={error} /> : null}
          <Field label="Store kênh bán">
            <Select value={channel} onChange={(event) => setChannel(event.target.value)}>
              {canUnlink ? <option value="">Chưa gắn</option> : null}
              {offered.map((entry) => (
                <option key={entry.name} value={entry.name}>
                  {entry.display_name ? `${entry.name} · ${entry.display_name}` : entry.name}
                </option>
              ))}
            </Select>
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button disabled={save.busy} onClick={onClose}>
            Huỷ
          </Button>
          <Button variant="primary" disabled={channel === (row.channel_store ?? '') || save.busy} onClick={() => void submit()}>
            {save.busy ? 'Đang lưu…' : 'Lưu'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The most a unit of design work is worth (`VET Design Category`'s `MAX_POINTS`). */
const MAX_POINTS = 1000
const pointsOk = (text: string): boolean => text.trim() !== '' && Number.isFinite(Number(text)) && Number(text) >= 0 && Number(text) <= MAX_POINTS

function CategoryDialog({
  row,
  products,
  groups,
  readOnly,
  onClose,
  onDone,
}: {
  row: DesignCategoryRow | null
  products: DesignProductRow[]
  groups: string[]
  readOnly: boolean
  onClose: () => void
  onDone: (text: string) => void
}) {
  const save = useSaveCategory()
  const impact = usePointsImpact(row && !readOnly ? row.name : null)
  const [text, setText] = useState({
    category_name: row?.category_name ?? '',
    design_kind: row?.design_kind ?? '',
    product: row?.product ?? '',
    group_name: row?.group_name ?? '',
    difficulty: row?.difficulty ?? '',
    points: row ? String(row.points) : '',
    avg_time: row?.avg_time ?? '',
    rules: row?.rules ?? '',
  })
  const [refs, setRefs] = useState<DesignSupplierRef[]>(row?.supplier_refs ?? [])
  const [active, setActive] = useState(row ? row.active === 1 : true)
  const [picture, setPicture] = useState<File | null>(null)
  // The upload of a save that failed, reused when the person tries again with the same picture.
  const [uploaded, setUploaded] = useState<{ file: File; name: string } | null>(null)
  const [dropPicture, setDropPicture] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<UiError | null>(null)
  const ready = text.category_name.trim() !== '' && pointsOk(text.points)
  const set = (field: keyof typeof text) => (event: { target: { value: string } }) => setText((current) => ({ ...current, [field]: event.target.value }))
  const productChanges = row !== null && text.product !== (row.product ?? '')
  const turnsOff = row !== null && row.active === 1 && !active
  const pointsTooHigh = Number(text.points) > MAX_POINTS
  // A category keeps a product that was turned off; a new link takes a product in use.
  const choices = products.filter((entry) => entry.active || entry.name === row?.product)

  const submit = async () => {
    setError(null)
    setBusy(true)
    try {
      let imageFile: string | undefined
      if (picture) {
        imageFile = uploaded?.file === picture ? uploaded.name : await uploadPrivateImage(picture)
        setUploaded({ file: picture, name: imageFile })
      }
      const all = {
        ...text,
        points: Number(text.points),
        active: active ? 1 : 0,
        supplier_refs: refs,
        ...(dropPicture && !picture ? { image: '' } : {}),
      }
      // A change sends only what the person changed, so the Version holds only that.
      const values = row ? Object.fromEntries(Object.entries(all).filter(([field, value]) => changed(row, field, value))) : all
      await save.run({ values: JSON.stringify(values), ...(row ? { name: row.name } : {}), ...(imageFile ? { image_file: imageFile } : {}) })
      onDone(`Đã lưu ${text.category_name.trim()}`)
    } catch (failure) {
      setError(failure as UiError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => (!next && !busy ? onClose() : undefined)}>
      <DialogContent title={row ? row.category_name : 'Thêm loại thiết kế'} size="wide">
        <DialogBody>
          {error ? <ErrorNotice error={error} /> : null}
          <fieldset disabled={readOnly || busy} className="m-0 grid min-w-0 grid-cols-2 gap-3 border-0 p-0 mobile:grid-cols-1">
            <Field label="Tên loại" className="col-span-2 mobile:col-span-1">
              <Input value={text.category_name} maxLength={140} onChange={set('category_name')} />
            </Field>
            <Field label="Sản phẩm">
              <Select value={text.product} onChange={set('product')}>
                <option value="">Không gắn sản phẩm</option>
                {choices.map((entry) => (
                  <option key={entry.name} value={entry.name}>
                    {entry.label ? `${entry.name} · ${entry.label}` : entry.name}
                    {entry.active ? '' : ' (đã tắt)'}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Nhóm">
              <Input value={text.group_name} maxLength={140} list="design-category-groups" onChange={set('group_name')} />
            </Field>
            <Field
              label="Điểm"
              hint={POINTS_NOTE}
              error={pointsTooHigh ? `Điểm tối đa là ${formatNumber(MAX_POINTS)} cho mỗi đơn vị.` : null}
              className="col-span-2 mobile:col-span-1"
            >
              <Input type="number" inputMode="decimal" min={0} max={MAX_POINTS} step="0.1" className="max-w-[160px]" value={text.points} onChange={set('points')} />
            </Field>
            {impact.data ? <PointsImpact waiting={impact.data.waiting} history={impact.data.history} /> : null}
            {impact.data && impact.data.done > 0 && (productChanges || turnsOff) ? (
              <p role="alert" className="col-span-2 m-0 rounded-control border border-line bg-selected p-3 text-[13px] mobile:col-span-1">
                {`${formatNumber(impact.data.done)} task đã duyệt dùng loại này. ${
                  turnsOff ? 'Tắt loại' : 'Đổi sản phẩm'
                } thì các task đó không sửa lại được nữa: task sửa lại cần loại đang dùng và cùng sản phẩm với SKU.`}
              </p>
            ) : null}
            <Field label="Kiểu thiết kế">
              <Input value={text.design_kind} maxLength={140} onChange={set('design_kind')} />
            </Field>
            <Field label="Độ khó">
              <Input value={text.difficulty} maxLength={140} onChange={set('difficulty')} />
            </Field>
            <Field label="Thời gian trung bình">
              <Input value={text.avg_time} maxLength={140} onChange={set('avg_time')} />
            </Field>
            <Field label="Quy định" className="col-span-2 mobile:col-span-1">
              <Textarea value={text.rules} maxLength={5000} onChange={set('rules')} />
            </Field>
            <PictureField current={row?.image ?? null} picture={picture} drop={dropPicture} onPick={setPicture} onDrop={setDropPicture} />
            <RefsField refs={refs} onChange={setRefs} />
            <label className="col-span-2 flex items-center gap-2 text-[13px] mobile:col-span-1">
              <input type="checkbox" className="size-4 accent-accent" checked={active} onChange={(event) => setActive(event.target.checked)} />
              Đang dùng
            </label>
          </fieldset>
          <datalist id="design-category-groups">
            {groups.map((group) => (
              <option key={group} value={group} />
            ))}
          </datalist>
        </DialogBody>
        <DialogFooter>
          <Button disabled={busy} onClick={onClose}>
            {readOnly ? 'Đóng' : 'Huỷ'}
          </Button>
          {readOnly ? null : (
            <Button variant="primary" disabled={!ready || busy} onClick={() => void submit()}>
              {busy ? 'Đang lưu…' : 'Lưu'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Before a change of the points: the open tasks that will copy the new value at approval, and the changes before. */
function PointsImpact({ waiting, history }: { waiting: number; history: { at: string; by: string; old: number; new: number }[] }) {
  return (
    <section aria-label="Ảnh hưởng của điểm mới" className="col-span-2 flex flex-col gap-1 rounded-control border border-line p-3 text-[13px] mobile:col-span-1">
      <p className="m-0">
        {waiting === 0
          ? 'Không có task đang mở nào thuộc loại này.'
          : `${formatNumber(waiting)} task đang mở sẽ lấy điểm mới khi được duyệt.`}
      </p>
      {history.length > 0 ? (
        <>
          <p className="m-0 font-medium">Lịch sử đổi điểm</p>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-muted">
            {history.map((change) => (
              <li key={`${change.at}-${change.new}`} className="tabular-nums">
                {formatServerDatetime(change.at)} · {change.by}: {formatNumber(change.old)} → {formatNumber(change.new)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  )
}

/** Whether `field` of the form differs from the category as saved; an empty text equals no value. */
function changed(row: DesignCategoryRow, field: string, value: unknown): boolean {
  if (field === 'supplier_refs') return JSON.stringify(value) !== JSON.stringify(row.supplier_refs)
  if (field === 'image') return true
  const saved = row[field as keyof DesignCategoryRow]
  return typeof value === 'string' ? value.trim() !== ((saved as string | null) ?? '').trim() : value !== saved
}

function PictureField({
  current,
  picture,
  drop,
  onPick,
  onDrop,
}: {
  current: string | null
  picture: File | null
  drop: boolean
  onPick: (file: File | null) => void
  onDrop: (drop: boolean) => void
}) {
  return (
    <div className="col-span-2 flex flex-wrap items-start gap-3 mobile:col-span-1">
      {current && !drop && !picture ? <img src={current} alt="Ảnh hiện tại" className="size-20 rounded-control border border-line object-cover" /> : null}
      <Field label="Ảnh" hint={picture ? picture.name : 'JPG, PNG, GIF hoặc WEBP'} className="min-w-0 flex-1">
        <input
          type="file"
          accept="image/jpeg,image/png,image/gif,image/webp"
          onChange={(event) => onPick(event.target.files?.[0] ?? null)}
          className="text-[13px] file:mr-2 file:rounded-control file:border file:border-line file:bg-surface file:px-2.5 file:py-1.5 file:text-fg"
        />
      </Field>
      {current ? (
        <label className="flex items-center gap-2 self-center text-[13px]">
          <input type="checkbox" className="size-4 accent-accent" checked={drop} onChange={(event) => onDrop(event.target.checked)} />
          Bỏ ảnh
        </label>
      ) : null}
    </div>
  )
}

function RefsField({ refs, onChange }: { refs: DesignSupplierRef[]; onChange: (refs: DesignSupplierRef[]) => void }) {
  const change = (index: number, patch: Partial<DesignSupplierRef>) => onChange(refs.map((ref, at) => (at === index ? { ...ref, ...patch } : ref)))
  return (
    <fieldset className="col-span-2 m-0 flex min-w-0 flex-col gap-2 border-0 p-0 mobile:col-span-1">
      <legend className="mb-1 text-[13px] font-medium">Mã của nhà cung cấp</legend>
      {refs.map((ref, index) => (
        <div key={index} className="flex min-w-0 items-center gap-2">
          <Input aria-label={`Nhà cung cấp dòng ${index + 1}`} placeholder="Nhà cung cấp" maxLength={140} value={ref.supplier} onChange={(event) => change(index, { supplier: event.target.value })} />
          <Input aria-label={`Mã dòng ${index + 1}`} placeholder="Mã" maxLength={140} value={ref.ref} onChange={(event) => change(index, { ref: event.target.value })} />
          <Button size="icon" variant="ghost" aria-label={`Xoá dòng ${index + 1}`} onClick={() => onChange(refs.filter((_ref, at) => at !== index))}>
            <X className="size-4" aria-hidden />
          </Button>
        </div>
      ))}
      <Button size="sm" className="self-start" onClick={() => onChange([...refs, { supplier: '', ref: '' }])}>
        Thêm dòng
      </Button>
    </fieldset>
  )
}

function ProductDialog({
  row,
  lines,
  onClose,
  onDone,
}: {
  row: DesignProductRow | null
  lines: DesignProductLine[]
  onClose: () => void
  onDone: (text: string) => void
}) {
  const save = useSaveProduct()
  const [code, setCode] = useState(row?.name ?? '')
  const [label, setLabel] = useState(row?.label ?? '')
  const [line, setLine] = useState(row?.product_line ?? '')
  const [video, setVideo] = useState(row?.for_video === 1)
  const [active, setActive] = useState(row ? row.active === 1 : true)
  const [error, setError] = useState<UiError | null>(null)
  const submit = async () => {
    setError(null)
    try {
      const values = { label, product_line: line, for_video: video ? 1 : 0, active: active ? 1 : 0 }
      // an existing product: send only what was changed here, so what somebody else saved meanwhile stays
      const opened: typeof values | null = row ? { label: row.label ?? '', product_line: row.product_line ?? '', for_video: row.for_video === 1 ? 1 : 0, active: row.active === 1 ? 1 : 0 } : null
      const sent = opened
        ? Object.fromEntries(Object.entries(values).filter(([field, value]) => value !== opened[field as keyof typeof values]))
        : { product_code: code.trim(), ...values }
      await save.run({ values: JSON.stringify(sent), ...(row ? { name: row.name } : {}) })
      onDone(`Đã lưu sản phẩm ${row?.name ?? code.trim()}`)
    } catch (failure) {
      setError(failure as UiError)
    }
  }
  const box = (text: string, checked: boolean, onChange: (value: boolean) => void, disabled = false) => (
    <label className="flex items-center gap-2 text-[13px]">
      <input type="checkbox" className="size-4 accent-accent" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      {text}
    </label>
  )
  return (
    <Dialog open onOpenChange={(next) => (!next && !save.busy ? onClose() : undefined)}>
      <DialogContent title={row ? `Sản phẩm ${row.name}` : 'Thêm sản phẩm'}>
        <DialogBody>
          {error ? <ErrorNotice error={error} /> : null}
          <Field label="Mã sản phẩm" hint={row ? 'Mã đã có trong SKU nên không đổi được.' : 'Chữ in hoa và số, nối bằng dấu gạch ngang.'}>
            <Input value={code} disabled={row !== null} maxLength={40} autoCapitalize="characters" onChange={(event) => setCode(event.target.value.toUpperCase())} />
          </Field>
          <Field label="Tên">
            <Input value={label} maxLength={140} onChange={(event) => setLabel(event.target.value)} />
          </Field>
          <Field label="Dòng sản phẩm" hint="Để trống với mã video và mockup.">
            <Select value={line} onChange={(event) => setLine(event.target.value)}>
              <option value="">Không thuộc dòng nào</option>
              {lines.map((entry) => (
                <option key={entry.name} value={entry.name}>
                  {entry.title ? `${entry.name} · ${entry.title}` : entry.name}
                </option>
              ))}
            </Select>
          </Field>
          {box('Dùng cho video', video, setVideo)}
          {row?.active === 0 ? (
            <span className="flex flex-col gap-1">
              {box('Đang dùng', false, setActive, true)}
              <span className="text-[12.5px] text-muted">Mã đã tắt không bật lại được.</span>
            </span>
          ) : (
            box('Đang dùng', active, setActive)
          )}
        </DialogBody>
        <DialogFooter>
          <Button disabled={save.busy} onClick={onClose}>
            Huỷ
          </Button>
          <Button variant="primary" disabled={code.trim() === '' || save.busy} onClick={() => void submit()}>
            {save.busy ? 'Đang lưu…' : 'Lưu'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Fulfillment's product code editor: the code one category, or each selected one, takes (`set_product_code`). A code
 * in use is offered as the person types; a code turned off is refused; a code that does not exist yet is made, with its
 * label and product line, when it is saved.
 */
function ProductCodeDialog({
  rows,
  products,
  lines,
  onClose,
  onDone,
}: {
  rows: DesignCategoryRow[]
  products: DesignProductRow[]
  lines: DesignProductLine[]
  onClose: () => void
  onDone: (text: string) => void
}) {
  const run = useSetProductCode()
  const one = rows.length === 1 ? rows[0] : undefined
  const inUse = products.filter((entry) => entry.active)
  const [code, setCode] = useState(one?.product && inUse.some((entry) => entry.name === one.product) ? one.product : '')
  const [label, setLabel] = useState('')
  const [line, setLine] = useState('')
  const [error, setError] = useState<UiError | null>(null)
  const typed = code.trim()
  const match = typed === '' ? undefined : products.find((entry) => entry.name.toUpperCase() === typed)
  const off = match !== undefined && !match.active
  const isNew = typed !== '' && match === undefined
  const submit = async () => {
    setError(null)
    try {
      const out = await run.run({
        categories: JSON.stringify(rows.map((row) => row.name)),
        product_code: typed,
        ...(isNew && label.trim() ? { label: label.trim() } : {}),
        ...(isNew && line ? { product_line: line } : {}),
      })
      const moved = out.moved > 0 ? `Đã đổi mã ${formatNumber(out.moved)} loại sang ${out.product}.` : `Các loại đã dùng mã ${out.product}.`
      onDone(out.turned_off.length > 0 ? `${moved} Đã tắt mã ${out.turned_off.join(', ')}.` : moved)
    } catch (failure) {
      setError(failure as UiError)
    }
  }
  return (
    <Dialog open onOpenChange={(next) => (!next && !run.busy ? onClose() : undefined)}>
      <DialogContent title={one ? `Mã sản phẩm của ${one.category_name}` : `Đổi mã cho ${formatNumber(rows.length)} loại`}>
        <DialogBody>
          {error ? <ErrorNotice error={error} /> : null}
          <ul aria-label="Loại thiết kế" className="m-0 flex max-h-40 list-none flex-col gap-1 overflow-y-auto p-0 text-[13px]">
            {rows.map((row) => (
              <li key={row.name} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
                <span className="[overflow-wrap:anywhere]">{row.category_name}</span>
                <span className="font-mono text-muted">{row.product ?? '—'}</span>
              </li>
            ))}
          </ul>
          <Field
            label="Mã sản phẩm"
            error={off ? `Mã ${typed} đã tắt, chọn mã khác.` : null}
            hint={isNew ? 'Mã mới: lưu sẽ tạo mã này.' : match ? [match.label, match.product_line].filter(Boolean).join(' · ') || 'Mã đang dùng' : 'Chọn mã đang dùng hoặc gõ mã mới.'}
          >
            <Input
              value={code}
              maxLength={40}
              list="design-product-codes"
              autoCapitalize="characters"
              autoComplete="off"
              className="font-mono"
              onChange={(event) => setCode(event.target.value.toUpperCase())}
            />
          </Field>
          <datalist id="design-product-codes">
            {inUse.map((entry) => (
              <option key={entry.name} value={entry.name}>
                {entry.label ?? entry.name}
              </option>
            ))}
          </datalist>
          {isNew ? (
            <>
              <Field label="Tên">
                <Input value={label} maxLength={140} onChange={(event) => setLabel(event.target.value)} />
              </Field>
              <Field label="Dòng sản phẩm" hint="Để trống với mã video và mockup.">
                <Select value={line} onChange={(event) => setLine(event.target.value)}>
                  <option value="">Không thuộc dòng nào</option>
                  {lines.map((entry) => (
                    <option key={entry.name} value={entry.name}>
                      {entry.title ? `${entry.name} · ${entry.title}` : entry.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button disabled={run.busy} onClick={onClose}>
            Huỷ
          </Button>
          <Button variant="primary" disabled={typed === '' || off || run.busy} onClick={() => void submit()}>
            {run.busy ? 'Đang lưu…' : 'Lưu'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
