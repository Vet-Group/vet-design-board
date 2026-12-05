import type { ColumnDef } from '@tanstack/react-table'
import { Plus, X } from 'lucide-react'
import { parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { useEffect, useState, type ReactNode } from 'react'
import { ActionToast, type Toast } from '@/components/action-toast'
import { DataTable } from '@/components/data-table/data-table'
import { ErrorNotice } from '@/components/error-notice'
import { PageHeader } from '@/components/page-header'
import { LoadingRows, QueryState } from '@/components/query-state'
import { SearchBox } from '@/components/search-box'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { Field, Input, Select, Textarea } from '@/components/ui/field'
import { useSession } from '@/layout/session-context'
import { DESIGN_FEATURE, uploadPrivateImage } from '@/lib/design-board-api'
import { CATEGORY_PAGE, useCategoryPage, useDesignCatalogOptions, useSaveCategory, useSaveProduct } from '@/lib/design-catalog-api'
import { useDensity } from '@/lib/density'
import type { UiError } from '@/lib/errors'
import { hasFeature } from '@/lib/features'
import { formatNumber } from '@/lib/format'
import { useBoot } from '@/lib/frappe'
import { NotFound } from '@/routes/not-found'
import type { DesignCategoryFilters, DesignCategoryRow, DesignProductRow, DesignSupplierRef } from '@/types/design-catalog'

const TOAST_MS = 6000
const FILTER_SELECT = 'w-auto max-w-[220px] mobile:w-[calc(50%-4px)] mobile:max-w-none'
const EMPTY = 'Chưa có loại thiết kế nào.'
const NO_MATCH = 'Không có loại thiết kế khớp bộ lọc.'
/** What a new value of the points changes (`design_catalog.py`): a task takes its points when it is approved. */
const POINTS_NOTE = 'Điểm mới chỉ tính cho task duyệt sau khi lưu. Task đã xong giữ điểm cũ, tháng đã chốt không đổi.'

/** What the address carries (`?tab=products&q=&product=&group=&active=&page=&sort=`). */
const urlParsers = {
  tab: parseAsStringLiteral(['products'] as const),
  q: parseAsString,
  product: parseAsString,
  group: parseAsString,
  active: parseAsInteger,
  page: parseAsInteger.withDefault(1),
  sort: parseAsString,
}

const ActiveBadge = ({ active }: { active: 0 | 1 }) => (active ? <Badge tone="success">Đang dùng</Badge> : <Badge tone="neutral">Đã tắt</Badge>)
const Num = ({ children }: { children: ReactNode }) => <span className="block text-right tabular-nums">{children}</span>

function categoryColumns(onEdit: ((row: DesignCategoryRow) => void) | null): ColumnDef<DesignCategoryRow>[] {
  const out: ColumnDef<DesignCategoryRow>[] = [
    { id: 'category_name', header: 'Loại thiết kế', cell: ({ row }) => <span className="block min-w-[180px] font-medium [overflow-wrap:anywhere]">{row.original.category_name}</span> },
    { id: 'product', header: 'Sản phẩm', cell: ({ row }) => row.original.product ?? '—' },
    { id: 'group_name', header: 'Nhóm', cell: ({ row }) => row.original.group_name ?? '—' },
    { id: 'difficulty', header: 'Độ khó', enableSorting: false, cell: ({ row }) => row.original.difficulty ?? '—' },
    { id: 'points', header: 'Điểm', cell: ({ row }) => <Num>{formatNumber(row.original.points)}</Num> },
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

function productColumns(onEdit: ((row: DesignProductRow) => void) | null): ColumnDef<DesignProductRow>[] {
  const out: ColumnDef<DesignProductRow>[] = [
    { id: 'name', header: 'Mã sản phẩm', enableSorting: false, cell: ({ row }) => <span className="font-mono">{row.original.name}</span> },
    { id: 'label', header: 'Tên', enableSorting: false, cell: ({ row }) => row.original.label ?? '—' },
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
 * SKU. The board's readers read it; a Creative Lead adds and changes a record, and turns it off rather than deleting it.
 * Filters, the tab and the page stay in the address.
 */
export function DesignCatalog() {
  const boot = useBoot()
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : <LoadingRows rows={6} />
  if (!hasFeature(boot.data, DESIGN_FEATURE.read)) return <NotFound />
  return <CatalogScreen mayWrite={hasFeature(boot.data, DESIGN_FEATURE.catalogManage)} />
}

function CatalogScreen({ mayWrite }: { mayWrite: boolean }) {
  const session = useSession()
  const [density] = useDensity(session.user, session.roles)
  const [url, setUrl] = useQueryStates(urlParsers, { history: 'push' })
  const [category, setCategory] = useState<DesignCategoryRow | 'new' | null>(null)
  const [product, setProduct] = useState<DesignProductRow | 'new' | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const products = url.tab === 'products'
  const filters: DesignCategoryFilters = {
    ...(url.product ? { product: url.product } : {}),
    ...(url.group ? { group_name: url.group } : {}),
    ...(url.active === 0 || url.active === 1 ? { active: url.active } : {}),
  }
  const q = url.q?.trim() ?? ''
  const options = useDesignCatalogOptions()
  const list = useCategoryPage(filters, q, url.page, url.sort ?? '')

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast((current) => (current?.id === toast.id ? null : current)), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])
  const done = (text: string) => {
    setCategory(null)
    setProduct(null)
    setToast({ id: Date.now(), text })
    list.reload()
    options.reload()
  }
  const setFilter = (patch: Partial<{ q: string | null; product: string | null; group: string | null; active: number | null }>) =>
    void setUrl({ ...patch, page: 1 })
  const filtered = Object.keys(filters).length > 0 || q !== ''
  const allProducts = options.data?.products ?? []

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageHeader
        title="Danh mục thiết kế"
        actions={
          <>
            <div role="group" aria-label="Danh mục" className="flex gap-1">
              {(
                [
                  { tab: null, label: 'Loại thiết kế' },
                  { tab: 'products', label: 'Sản phẩm' },
                ] as const
              ).map((entry) => (
                <Button key={entry.label} size="sm" variant={url.tab === entry.tab ? 'ink' : 'secondary'} aria-pressed={url.tab === entry.tab} onClick={() => void setUrl({ tab: entry.tab, page: 1 })}>
                  {entry.label}
                </Button>
              ))}
            </div>
            {mayWrite ? (
              <Button variant="primary" size="touch" disabled={!options.data} onClick={() => (products ? setProduct('new') : setCategory('new'))}>
                <Plus className="size-4" aria-hidden />
                {products ? 'Thêm sản phẩm' : 'Thêm loại'}
              </Button>
            ) : null}
          </>
        }
      />
      {products ? (
        <QueryState query={options} rows={6}>
          {(data) => (
            <DataTable<DesignProductRow>
              label="Sản phẩm thiết kế"
              columns={productColumns(mayWrite ? setProduct : null)}
              rows={data.products}
              total={data.products.length}
              page={1}
              pageSize={Math.max(data.products.length, 1)}
              onPageChange={() => undefined}
              getRowId={(row) => row.name}
              density={density}
              pager={false}
              renderCard={(row) => (
                <span className="flex min-w-0 flex-col gap-0.5 text-left text-[13px]">
                  <span className="font-mono font-semibold">{row.name}</span>
                  <span className="text-muted">{[row.label, row.for_video ? 'Video' : null].filter(Boolean).join(' · ') || '—'}</span>
                  <ActiveBadge active={row.active} />
                </span>
              )}
              onOpenRow={mayWrite ? (name) => setProduct(data.products.find((row) => row.name === name) ?? null) : undefined}
              openOnRowClick={mayWrite}
              empty="Chưa có sản phẩm nào."
            />
          )}
        </QueryState>
      ) : (
        <>
          <div role="group" aria-label="Bộ lọc" className="flex min-w-0 flex-wrap items-center gap-2">
            <Select aria-label="Sản phẩm" className={FILTER_SELECT} value={url.product ?? ''} onChange={(event) => setFilter({ product: event.target.value || null })}>
              <option value="">Mọi sản phẩm</option>
              {allProducts.map((entry) => (
                <option key={entry.name} value={entry.name}>
                  {entry.label ? `${entry.name} · ${entry.label}` : entry.name}
                </option>
              ))}
            </Select>
            <Select aria-label="Nhóm" className={FILTER_SELECT} value={url.group ?? ''} onChange={(event) => setFilter({ group: event.target.value || null })}>
              <option value="">Mọi nhóm</option>
              {(options.data?.groups ?? []).map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </Select>
            <Select aria-label="Trạng thái" className={FILTER_SELECT} value={url.active ?? ''} onChange={(event) => setFilter({ active: event.target.value === '' ? null : Number(event.target.value) })}>
              <option value="">Mọi trạng thái</option>
              <option value="1">Đang dùng</option>
              <option value="0">Đã tắt</option>
            </Select>
            <div className="flex flex-1 mobile:basis-full">
              <SearchBox value={url.q ?? ''} onSearch={(text) => void setUrl({ q: text.trim() || null, page: 1 }, { history: 'replace' })} label="Tìm loại thiết kế" placeholder="Tìm loại thiết kế" />
            </div>
          </div>
          {options.error ? <ErrorNotice error={options.error} /> : null}
          {list.error ? (
            <div className="flex flex-col items-start gap-2">
              <ErrorNotice error={list.error} />
              <Button onClick={list.reload}>Thử lại</Button>
            </div>
          ) : (
            <DataTable<DesignCategoryRow>
              label="Loại thiết kế"
              columns={categoryColumns(mayWrite ? setCategory : null)}
              rows={list.data?.rows ?? []}
              total={list.data?.total ?? 0}
              page={url.page}
              pageSize={CATEGORY_PAGE}
              onPageChange={(next) => void setUrl({ page: next })}
              sort={url.sort ?? ''}
              onSortChange={(sort) => void setUrl({ sort: sort || null, page: 1 })}
              getRowId={(row) => row.name}
              density={density}
              loading={list.loading && !list.data}
              onOpenRow={(name) => setCategory(list.data?.rows.find((row) => row.name === name) ?? null)}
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
                    <Button size="sm" onClick={() => setFilter({ q: null, product: null, group: null, active: null })}>
                      Xoá bộ lọc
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
          readOnly={!mayWrite}
          onClose={() => setCategory(null)}
          onDone={done}
        />
      ) : null}
      {product ? <ProductDialog row={product === 'new' ? null : product} onClose={() => setProduct(null)} onDone={done} /> : null}
      <ActionToast toast={toast} onNext={() => setToast(null)} onClose={() => setToast(null)} />
    </div>
  )
}

const pointsOk = (text: string): boolean => text.trim() !== '' && Number.isFinite(Number(text)) && Number(text) >= 0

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
  const [dropPicture, setDropPicture] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<UiError | null>(null)
  const ready = text.category_name.trim() !== '' && pointsOk(text.points)
  const set = (field: keyof typeof text) => (event: { target: { value: string } }) => setText((current) => ({ ...current, [field]: event.target.value }))
  // A category keeps a product that was turned off; a new link takes a product in use.
  const choices = products.filter((entry) => entry.active || entry.name === row?.product)

  const submit = async () => {
    setError(null)
    setBusy(true)
    try {
      const imageFile = picture ? await uploadPrivateImage(picture) : undefined
      const values = {
        ...text,
        points: Number(text.points),
        active: active ? 1 : 0,
        supplier_refs: refs,
        ...(dropPicture && !picture ? { image: '' } : {}),
      }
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
            <Field label="Điểm" hint={POINTS_NOTE} className="col-span-2 mobile:col-span-1">
              <Input type="number" inputMode="decimal" min={0} step="0.1" className="max-w-[160px]" value={text.points} onChange={set('points')} />
            </Field>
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

function ProductDialog({ row, onClose, onDone }: { row: DesignProductRow | null; onClose: () => void; onDone: (text: string) => void }) {
  const save = useSaveProduct()
  const [code, setCode] = useState(row?.name ?? '')
  const [label, setLabel] = useState(row?.label ?? '')
  const [video, setVideo] = useState(row?.for_video === 1)
  const [active, setActive] = useState(row ? row.active === 1 : true)
  const [error, setError] = useState<UiError | null>(null)
  const submit = async () => {
    setError(null)
    try {
      const values = { ...(row ? {} : { product_code: code.trim() }), label, for_video: video ? 1 : 0, active: active ? 1 : 0 }
      await save.run({ values: JSON.stringify(values), ...(row ? { name: row.name } : {}) })
      onDone(`Đã lưu sản phẩm ${row?.name ?? code.trim()}`)
    } catch (failure) {
      setError(failure as UiError)
    }
  }
  const box = (text: string, checked: boolean, onChange: (value: boolean) => void) => (
    <label className="flex items-center gap-2 text-[13px]">
      <input type="checkbox" className="size-4 accent-accent" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {text}
    </label>
  )
  return (
    <Dialog open onOpenChange={(next) => (!next && !save.busy ? onClose() : undefined)}>
      <DialogContent title={row ? `Sản phẩm ${row.name}` : 'Thêm sản phẩm'}>
        <DialogBody>
          {error ? <ErrorNotice error={error} /> : null}
          <Field label="Mã sản phẩm" hint={row ? 'Mã đã có trong SKU nên không đổi được.' : 'Chữ in hoa và số, nối bằng dấu gạch ngang.'}>
            <Input value={code} disabled={row !== null} maxLength={140} autoCapitalize="characters" onChange={(event) => setCode(event.target.value.toUpperCase())} />
          </Field>
          <Field label="Tên">
            <Input value={label} maxLength={140} onChange={(event) => setLabel(event.target.value)} />
          </Field>
          {box('Dùng cho video', video, setVideo)}
          {box('Đang dùng', active, setActive)}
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
