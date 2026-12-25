import { ChevronLeft, ChevronRight, Copy, Download, ExternalLink, FileText, Images, Shirt } from 'lucide-react'
import { createSerializer, parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  ErrorNotice,
  fileLabel,
  formatNumber,
  hasFeature,
  LoadingRows,
  MOBILE_QUERY,
  NotFound,
  OfflineNotice,
  PageHeader,
  QueryState,
  SCREEN_GAP_MS,
  Select,
  TablePager,
  useBoot,
  useMediaQuery,
} from '@vet/ui'
import { downloadLink, fileName, mockupPictures, Pictures, roundPictures, videoType } from '../../components/design-round-images'
import { FactList } from '../../components/fact-list'
import { Segmented } from '../../components/segmented'
import { TaskTile, TileGrid, TileSkeleton } from '../../components/task-tile'
import { KindTag } from '../../components/task-tags'
import { Links } from '../../components/task/brief'
import { isDrawn } from '../../components/task/compare-stage'
import { WideSearch } from '../../components/work-list'
import { DESIGN_FEATURE, DESIGN_ROWS_PAGE, designTaskPath, useDesignBoardOptions, useDesignRows, useDesignTask } from '../../lib/design-board-api'
import { useDesignTaskChanged } from '../../lib/design-board-realtime'
import { shortDay, shortDue } from '../../lib/due'
import type { ListContext } from '../../lib/list-context'
import { nasPathOf } from '../../lib/nas-path'
import { taskTitle } from '../../lib/task-look'
import type { DesignBoardFilters, DesignBoardOptions, DesignStoreOption, DesignTaskRound, DesignTaskRow, DesignTaskSheet } from '../../types/design-board'

const LABEL = 'Thư viện thiết kế'
const LIBRARY_PATH = '/design/library'
const NEWEST = 'done_day desc'

const URL_STATE = {
  q: parseAsString,
  store: parseAsString,
  product: parseAsString,
  page: parseAsInteger.withDefault(1),
  /** The designs as they look on the product; absent: the designs themselves. */
  show: parseAsStringLiteral(['mockup']),
  /** The design open in the popup, so the way back from its task leads to it. */
  item: parseAsString,
}
const addressOf = createSerializer(URL_STATE)
const NO_STORES: DesignStoreOption[] = []
type Look = 'print' | 'mockup'
const LOOKS = [
  { key: 'print', label: 'Hình in', icon: Images },
  { key: 'mockup', label: 'Trên sản phẩm', icon: Shirt },
] as const
const PICK = 'w-[170px] mobile:w-[calc(50%-4px)]'

/** Thư viện thiết kế (`/design/library`): the finished designs of the stores a person may read, to get their files again. */
export function DesignLibrary() {
  const boot = useBoot()
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : boot.offline ? <OfflineNotice onRetry={boot.reload} /> : <LoadingRows rows={6} />
  if (!hasFeature(boot.data, DESIGN_FEATURE.read)) return <NotFound />
  // The flag the shell shows "Dữ liệu cơ sở" by: not every reader of the board is let in there.
  return <LibraryScreen mayLookup={boot.data.user.flags.may_open_catalog_lookup === true} />
}

function LibraryScreen({ mayLookup }: { mayLookup: boolean }) {
  const phone = useMediaQuery(MOBILE_QUERY)
  const [url, setUrl] = useQueryStates(URL_STATE)
  const page = Math.max(1, url.page)
  const find = url.q?.trim()
  // A done task with a fix asked is not "done" to the server, so it is not here until the fix is in.
  const filters: DesignBoardFilters = {
    status: 'done',
    // The mockup is then the picture of a row, and a design with no picture of its own may have one.
    ...(url.show ? { mockup: 1 } : { cover: 1 }),
    legacy: 0,
    ...(url.store && { design_store: url.store }),
    ...(url.product && { product: url.product }),
    ...(find && { find }),
  }
  const rows = useDesignRows(filters, page, NEWEST)
  const options = useDesignBoardOptions()
  const stores = options.data?.stores ?? NO_STORES
  useDesignTaskChanged(() => rows.reload(), SCREEN_GAP_MS)

  // A page past the last one, of an old link: the last page there is.
  const total = rows.data?.total ?? 0
  const lastPage = Math.max(1, Math.ceil(total / DESIGN_ROWS_PAGE))
  const past = rows.data !== null && !rows.loading && page > lastPage
  useEffect(() => {
    if (past) void setUrl({ page: lastPage })
  }, [past, lastPage, setUrl])

  const context: ListContext = {
    from: 'library',
    back: addressOf(LIBRARY_PATH, url),
    names: rows.data?.rows.map((row) => row.name) ?? [],
    params: filters,
    order: NEWEST,
    start: (page - 1) * DESIGN_ROWS_PAGE,
    total,
  }
  const open = (name: string) => void setUrl({ item: name })
  const filtered = Boolean(find || url.store || url.product)
  const names = context.names
  const at = url.item === null ? -1 : names.indexOf(url.item)
  const productName = (name: string | null) => options.data?.products?.find((product) => product.name === name)?.label || name
  const storeName = (name: string | null) => stores.find((store) => store.name === name)?.label || name || '—'

  return (
    <div className="min-w-0">
      <div className="[&>div]:mb-4">
      <PageHeader
        title={LABEL}
        subtitle={rows.data && (total || filtered) ? `${formatNumber(total)} thiết kế ${url.show ? 'có mockup' : 'đã xong'}${filtered ? ' khớp bộ lọc' : ''}, mới nhất trước.` : '\u00a0'}
        actions={
          <>
            <Segmented<Look> strong label="Xem" value={url.show ?? 'print'} onChange={(look) => void setUrl({ show: look === 'mockup' ? look : null, page: null })} options={LOOKS} />
            {mayLookup ? (
              <Button size="touch" asChild>
                <Link to="/catalog-lookup">
                  Dữ liệu cơ sở
                  <ExternalLink className="size-4" aria-hidden />
                </Link>
              </Button>
            ) : null}
          </>
        }
      />
      </div>
      <div role="group" aria-label="Bộ lọc" className="mb-4 flex flex-wrap items-center gap-2 mobile:[&>:first-child]:basis-full">
        <WideSearch value={url.q ?? ''} onSearch={(text) => void setUrl({ q: text.trim() || null, page: null })} />
        <Select aria-label="Store" className={PICK} value={url.store ?? ''} onChange={(event) => void setUrl({ store: event.target.value || null, page: null })}>
          <option value="">Mọi store</option>
          {stores.map((store) => (
            <option key={store.name} value={store.name}>
              {store.label || store.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Loại sản phẩm" className={PICK} value={url.product ?? ''} onChange={(event) => void setUrl({ product: event.target.value || null, page: null })}>
          <option value="">Mọi sản phẩm</option>
          {options.data?.products?.map((product) => (
            <option key={product.name} value={product.name}>
              {product.label || product.name}
            </option>
          ))}
        </Select>
      </div>
      {options.error ? <ErrorNotice error={options.error} /> : null}
      <div className="min-h-[520px]">
        {!rows.data ? (
          rows.error || rows.offline ? (
            <QueryState query={rows}>{() => null}</QueryState>
          ) : (
            <TileSkeleton />
          )
        ) : rows.data.rows.length ? (
          <>
            <TileGrid label={LABEL} busy={rows.loading}>
              {rows.data.rows.map((task) => (
                <TaskTile
                  key={task.name}
                  task={task}
                  title={
                    <button type="button" onClick={() => open(task.name)} className="border-0 bg-transparent p-0 text-left font-semibold text-fg after:absolute after:inset-0">
                      {taskTitle(task)}
                    </button>
                  }
                  sub={[productName(task.product), storeName(task.design_store)].filter(Boolean).join(', ')}
                  foot={task.done_day ? <span className="tabular-nums text-muted">Xong {shortDay(task.done_day)}</span> : null}
                />
              ))}
            </TileGrid>
            <div className="flex justify-end py-3">
              <TablePager label={LABEL} compact={phone} page={page} total={total} pageSize={DESIGN_ROWS_PAGE} loading={rows.loading} onPageChange={(next) => void setUrl({ page: next })} />
            </div>
          </>
        ) : (
          <section aria-label={LABEL} className="grid justify-items-center gap-3 rounded-card border border-line bg-surface px-4 py-10 text-center">
            <p className="m-0 text-[14px] font-medium text-fg">{filtered ? 'Không có thiết kế nào khớp bộ lọc' : url.show ? 'Chưa có mockup nào.' : 'Chưa có thiết kế nào xong'}</p>
            {filtered ? <Button onClick={() => void setUrl({ q: null, store: null, product: null, page: null })}>Xoá lọc</Button> : null}
          </section>
        )}
      </div>
      <Dialog open={url.item !== null} onOpenChange={(next) => (next ? undefined : void setUrl({ item: null }))}>
        {url.item ? (
          <DesignPopup
            name={url.item}
            row={rows.data?.rows.find((row) => row.name === url.item)}
            options={options.data}
            stores={stores}
            context={context}
            before={names[at - 1]}
            after={at < 0 ? undefined : names[at + 1]}
            onShow={open}
            first={url.show ?? 'print'}
          />
        ) : null}
      </Dialog>
    </div>
  )
}

/** The round whose files are the design: the last one its designer or a reviewer did not take back. */
const lastRound = (sheet: DesignTaskSheet): DesignTaskRound | undefined => sheet.rounds.findLast((round) => round.decision !== 'recalled' && round.decision !== 'withdrawn')

function DesignPopup({
  name,
  row,
  options,
  stores,
  context,
  before,
  after,
  onShow,
  first,
}: {
  name: string
  row?: DesignTaskRow
  options: DesignBoardOptions | null
  stores: readonly DesignStoreOption[]
  context: ListContext
  /** The designs beside this one on the page. */
  before?: string
  after?: string
  onShow: (name: string) => void
  /** What the list behind it shows. */
  first: Look
}) {
  // Kept from one design to the next; one with no mockup shows its file.
  const [look, setLook] = useState(first)
  const sheet = useDesignTask(name)
  const task = sheet.data?.task.name === name ? sheet.data.task : undefined
  const round = task && sheet.data ? lastRound(sheet.data) : undefined
  const mocked = round ? mockupPictures(round) : []
  const onMockup = look === 'mockup' && mocked.length > 0
  const files = onMockup ? mocked : round ? roundPictures(round) : []
  const drawn = files.filter(isDrawn)
  const only = files.length === 1 ? files[0] : undefined
  // The path leads to the file of the design, not to the picture in view.
  const path = onMockup ? null : nasPathOf(round?.result_links)
  // Of one design: the next one has not been copied.
  const [copied, setCopied] = useState<{ name: string; ok: boolean } | null>(null)
  const copy = (text: string) =>
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => setCopied({ name, ok: true }),
        () => setCopied({ name, ok: false }),
      )
  const said = copied?.name === name ? copied.ok : null
  const productOf = (product: string | null) => options?.products?.find((entry) => entry.name === product)?.label || product
  // The row is at hand before the task is read, and is not there for an address of another page.
  const shown = row ?? (task && { theme: task.theme, sku: task.sku, category_name: options?.categories.find((category) => category.name === task.category)?.category_name ?? '' })
  return (
    <DialogContent size="wide" title={shown ? taskTitle(shown) : name} description={[shown?.sku, name].filter(Boolean).join(', ')}>
      <DialogBody>
        <QueryState query={task || !sheet.data ? sheet : { ...sheet, data: null, loading: true }} rows={5}>
          {({ task: read }) => (
            <div className="grid grid-cols-[minmax(0,1fr)_300px] items-start gap-5 mobile:grid-cols-1">
              {drawn.length ? <Pictures pictures={drawn} size={drawn.length === 1 ? 'large' : 'medium'} /> : <p className="m-0 grid min-h-40 place-items-center rounded-card border border-line text-[14px] text-muted">Chưa có ảnh để xem</p>}
              <div className="grid min-w-0 gap-3.5">
              {mocked.length ? <Segmented<Look> strong label="Xem thiết kế" className="justify-self-start" value={onMockup ? 'mockup' : 'print'} onChange={setLook} options={LOOKS} /> : null}
              <FactList
                rows={[
                  ['Sản phẩm', productOf(read.product) || '—'],
                  ['Store', stores.find((store) => store.name === read.design_store)?.label || read.design_store || '—'],
                  ['Loại việc', <KindTag key="kind" task={read} stores={stores} />],
                  ['Người làm', read.designer_name || read.designer || '—'],
                  ['Xong lúc', read.done_at ? shortDue(read.done_at) : read.done_day ? shortDay(read.done_day) : '—'],
                  ['File', files.length ? <Files key="files" files={files} /> : 'Gửi bằng link'],
                  round?.result_links ? ['Link kết quả', <Links key="links" text={round.result_links} />] : null,
                ]}
              />
              </div>
            </div>
          )}
        </QueryState>
      </DialogBody>
      <DialogFooter className="flex-wrap">
        {before || after ? (
          <div className="mr-auto flex gap-2">
            {/* They stay in reach at either end: a button that went off would drop the focus. */}
            <Button size="touch" aria-disabled={before ? undefined : true} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50" onClick={() => (before ? onShow(before) : undefined)}>
              <ChevronLeft className="size-4" aria-hidden />
              Trước
            </Button>
            <Button size="touch" aria-disabled={after ? undefined : true} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50" onClick={() => (after ? onShow(after) : undefined)}>
              Sau
              <ChevronRight className="size-4" aria-hidden />
            </Button>
          </div>
        ) : null}
        {said === false ? <span role="status" className="text-[13px] text-danger-strong">Trình duyệt không cho chép. Chọn đường dẫn ở trên rồi chép tay.</span> : null}
        <Button size="touch" asChild>
          <Link to={designTaskPath(name)} state={context}>
            <ExternalLink className="size-4" aria-hidden />
            Mở task
          </Link>
        </Button>
        {/* Several files each have a button of their own above: a browser drops all but one of the downloads a page starts at once. */}
        {only ? (
          <Button size="touch" variant={path ? undefined : 'primary'} asChild>
            <a {...downloadLink(only.url)}>
              <Download className="size-4" aria-hidden />
              Tải file
            </a>
          </Button>
        ) : null}
        {path ? (
          <Button size="touch" variant="primary" onClick={() => copy(path)}>
            <Copy className="size-4" aria-hidden />
            {said ? 'Đã chép' : 'Chép đường dẫn NAS'}
          </Button>
        ) : null}
      </DialogFooter>
    </DialogContent>
  )
}

function Files({ files }: { files: ReturnType<typeof roundPictures> }) {
  return (
    <ul className="m-0 grid list-none gap-1 p-0">
      {files.map((file) => {
        const name = fileLabel(file.name ?? fileName(file.url))
        return (
          <li key={file.url} className="flex min-w-0 flex-wrap items-center gap-x-2">
            <a {...downloadLink(file.url)} title={`Tải ${name.full}`} className="inline-flex min-w-0 items-center gap-1.5 font-medium text-fg underline decoration-line-strong underline-offset-2 mobile:min-h-11">
              {isDrawn(file) || videoType(file.url) ? <Download className="size-3.5 shrink-0" aria-hidden /> : <FileText className="size-3.5 shrink-0" aria-hidden />}
              <span className="truncate">{name.short}</span>
            </a>
            {file.size ? <span className="text-[12.5px] text-muted">{file.size}</span> : null}
          </li>
        )
      })}
    </ul>
  )
}
