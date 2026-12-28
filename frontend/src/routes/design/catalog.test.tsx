// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider, type Query, type Paged } from '@vet/ui'
import { bootOf, bootState, settleThenCleanup, mockViewport, query } from '@vet/ui/test-support'
import { choose, listed } from '../../test-support/combobox'
import type { DesignCatalogOptions, DesignCategoryFilters, DesignCategoryRow, DesignPointsImpact, DesignStoreList, DesignStoreRow } from '../../types/design-catalog'
import { DesignCatalog } from './catalog'

type Asked = { filters: DesignCategoryFilters; q: string; page: number; sort: string }
const state: {
  page: Query<Paged<DesignCategoryRow>>
  options: Query<DesignCatalogOptions>
  stores: Query<DesignStoreList>
  asked: Asked[]
  impact: DesignPointsImpact | null
  impactOf: (string | null)[]
} = {
  page: query<Paged<DesignCategoryRow>>(null),
  options: query<DesignCatalogOptions>(null),
  stores: query<DesignStoreList>(null),
  asked: [],
  impact: null,
  impactOf: [],
}
const saveCategory = vi.fn()
const saveProduct = vi.fn()
const setProductCode = vi.fn()
const setStoreChannel = vi.fn()
const upload = vi.fn()

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  uploadPrivateImage: (file: File) => upload(file),
}))
vi.mock('../../lib/design-catalog-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-catalog-api')>()),
  useDesignCatalogOptions: () => state.options,
  useCategoryPage: (filters: DesignCategoryFilters, q: string, page: number, sort: string) => {
    state.asked.push({ filters, q, page, sort })
    return state.page
  },
  useSaveCategory: () => ({ run: saveCategory, busy: false }),
  useSaveProduct: () => ({ run: saveProduct, busy: false }),
  useSetProductCode: () => ({ run: setProductCode, busy: false }),
  useDesignStores: () => state.stores,
  useSetStoreChannel: () => ({ run: setStoreChannel, busy: false }),
  usePointsImpact: (category: string | null) => {
    state.impactOf.push(category)
    return query(category ? state.impact : null)
  },
}))

const READER = ['design.board.read']
const WRITER = ['design.board.read', 'design.catalog.manage']
// Fulfillment's catalog staff: no role of the design board, the product codes only.
const PRODUCTS = ['design.product.manage']
const NOTE = 'Điểm mới chỉ tính cho task duyệt sau khi lưu. Task đã xong giữ điểm cũ, tháng đã chốt không đổi.'

const category = (extra: Partial<DesignCategoryRow> = {}): DesignCategoryRow => ({
  name: 'DCAT-0001',
  category_name: 'Mug thường',
  design_kind: null,
  product: 'MUG',
  product_confirmed: 0,
  group_name: 'Mug',
  difficulty: 'Dễ',
  points: 2,
  avg_time: null,
  rules: null,
  image: null,
  active: 1,
  supplier_refs: [],
  ...extra,
})
const catalogOf = (can: DesignCatalogOptions['can']): DesignCatalogOptions => ({
  products: [
    { name: 'MUG', label: 'Mug sứ', for_video: 0, active: 1, product_line: 'MUG-LINE' },
    { name: 'TEE', label: null, for_video: 0, active: 0, product_line: null },
  ],
  groups: ['Áo', 'Mug'],
  lines: can.products ? [{ name: 'MUG-LINE', title: 'Cốc' }, { name: 'CUP-LINE', title: 'Cốc cao' }] : [],
  can,
})
const designStore = (extra: Partial<DesignStoreRow> = {}): DesignStoreRow => ({
  name: 'VET-A',
  store_code: 'VA',
  label: 'Store A',
  status: 'live',
  partner: 0,
  internal: 0,
  channel_store: null,
  ...extra,
})
const storesOf = (rows: DesignStoreRow[], channels = true, canUnlink = true): DesignStoreList => ({
  rows,
  can_unlink: canUnlink,
  channel_stores: channels
    ? [
        { name: 'SHOP-A', display_name: 'Shop A' },
        { name: 'SHOP-B', display_name: null },
      ]
    : [],
})
const LEAD_CAN = { categories: true, products: false }
const PRODUCTS_CAN = { categories: false, products: true }
const pageOf = (rows: DesignCategoryRow[]) => query<Paged<DesignCategoryRow>>({ rows, total: rows.length, page: 1, page_size: 50 })

function renderCatalog(url: string, features: string[] = WRITER) {
  bootState.boot = bootOf(['VET Seller'], { features })
  bootState.pending = false
  window.history.pushState({}, '', url)
  return render(
    <BrowserRouter>
      <NuqsAdapter>
        <SessionProvider value={{ user: 'lead@example.test', full_name: 'Lead', roles: ['VET Creative Lead'] }}>
          <Routes>
            <Route path="/design/catalog" element={<DesignCatalog />} />
          </Routes>
        </SessionProvider>
      </NuqsAdapter>
    </BrowserRouter>,
  )
}

const search = () => new URLSearchParams(window.location.search)
const sentValues = (mock: ReturnType<typeof vi.fn>) => JSON.parse((mock.mock.calls.at(-1)?.[0] as { values: string }).values) as Record<string, unknown>

beforeEach(() => {
  mockViewport(1440)
  bootState.offline = false
  state.page = pageOf([category(), category({ name: 'DCAT-0002', category_name: 'Áo in hai mặt', product: 'TEE', group_name: 'Áo', points: 3.5, active: 0 })])
  state.options = query(catalogOf(LEAD_CAN))
  state.stores = query(storesOf([designStore(), designStore({ name: 'VET-B', store_code: 'VB', label: 'Store B', channel_store: 'SHOP-A' })]))
  state.asked = []
  state.impact = { waiting: 0, done: 0, history: [] }
  state.impactOf = []
  saveCategory.mockReset().mockResolvedValue({ name: 'DCAT-0003' })
  saveProduct.mockReset().mockResolvedValue({ name: 'CUP' })
  setStoreChannel.mockReset().mockResolvedValue({ name: 'VET-A', channel_store: 'SHOP-B' })
  setProductCode.mockReset().mockResolvedValue({ product: 'CUP-TALL', created: true, moved: 1, turned_off: ['MUG'] })
  upload.mockReset().mockResolvedValue('file-0001')
})
afterEach(settleThenCleanup)

describe('DesignCatalog', () => {
  it('goes to the last page there is when the page asked for is past it', async () => {
    state.page = query<Paged<DesignCategoryRow>>({ rows: [], total: 51, page: 3, page_size: 50 })
    renderCatalog('/design/catalog?page=3')
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('page')).toBe('2'))
  })

  it('says there is no network when the boot cannot load offline', () => {
    bootState.offline = true
    renderCatalog('/design/catalog')
    expect(screen.getByText('Không có mạng')).toBeTruthy()
  })

  it('shows the not-found page to a person who neither reads the board nor keeps the product codes', () => {
    renderCatalog('/design/catalog', [])
    expect(screen.queryByRole('heading', { name: 'Danh mục thiết kế' })).toBeNull()
    expect(state.asked).toEqual([])
  })

  it('opens to the catalog staff of Fulfillment without the board, the categories read-only', () => {
    state.options = query(catalogOf(PRODUCTS_CAN))
    renderCatalog('/design/catalog', PRODUCTS)
    expect(screen.getByRole('table', { name: 'Loại thiết kế' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Thêm loại' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sửa' })).toBeNull()
  })

  it('lets a reader read a category with its points note but change nothing', async () => {
    state.options = query(catalogOf({ categories: false, products: false }))
    renderCatalog('/design/catalog', READER)
    const table = screen.getByRole('table', { name: 'Loại thiết kế' })
    expect(within(table).getByText('Mug thường')).toBeTruthy()
    expect(within(table).getByText('Đã tắt')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Thêm loại' })).toBeNull()
    expect(within(table).queryByRole('button', { name: 'Sửa' })).toBeNull()
    await userEvent.click(within(table).getByText('Mug thường'))
    const dialog = screen.getByRole('dialog', { name: 'Mug thường' })
    expect(within(dialog).getByText(NOTE)).toBeTruthy()
    expect(within(dialog).getByLabelText('Tên loại').closest('fieldset')?.disabled).toBe(true)
    expect(within(dialog).queryByRole('button', { name: 'Lưu' })).toBeNull()
    // The footer's button, after the cross of the dialog's header.
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Đóng' }).at(-1) as HTMLElement)
    expect(screen.queryByRole('dialog')).toBeNull()
    // What a new value would reach is for who may change it.
    expect(state.impactOf.every((asked) => asked === null)).toBe(true)
  })

  it('keeps the filters and the search in the address and asks the server with them', async () => {
    renderCatalog('/design/catalog')
    expect(state.asked.at(-1)).toEqual({ filters: {}, q: '', page: 1, sort: '' })
    await choose(null, 'Sản phẩm', 'MUG')
    await choose(null, 'Nhóm', 'Mug')
    await choose(null, 'Trạng thái', 'Đã tắt')
    await userEvent.type(screen.getByRole('searchbox', { name: 'Tìm loại thiết kế' }), 'mug')
    await waitFor(() => expect(Object.fromEntries(search())).toEqual({ product: 'MUG', group: 'Mug', active: '0', q: 'mug' }))
    expect(state.asked.at(-1)).toEqual({ filters: { product: 'MUG', group_name: 'Mug', active: 0 }, q: 'mug', page: 1, sort: '' })
  })

  it('says when there is no category, and offers to clear the filters when they hide them all', async () => {
    state.page = pageOf([])
    const view = renderCatalog('/design/catalog')
    expect(screen.getByText('Chưa có loại thiết kế nào.')).toBeTruthy()
    view.unmount()
    renderCatalog('/design/catalog?group=Mug&active=0')
    expect(screen.getByText('Không có loại thiết kế khớp bộ lọc.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
    await waitFor(() => expect(search().get('group')).toBeNull())
    expect(search().get('active')).toBeNull()
  })

  it('adds a category with its points and its suppliers codes, then reads the list again', async () => {
    renderCatalog('/design/catalog')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm loại' }))
    const dialog = screen.getByRole('dialog', { name: 'Thêm loại thiết kế' })
    const saveButton = within(dialog).getByRole('button', { name: 'Lưu' }) as HTMLButtonElement
    await userEvent.type(within(dialog).getByLabelText('Tên loại'), 'Tranh canvas')
    expect(saveButton.disabled).toBe(true)
    // The turned-off product is not offered to a new category.
    expect(within(within(dialog).getByLabelText('Sản phẩm')).queryByRole('option', { name: /TEE/ })).toBeNull()
    await userEvent.selectOptions(within(dialog).getByLabelText('Sản phẩm'), 'MUG')
    await userEvent.type(within(dialog).getByLabelText(/^Điểm/), '4.5')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm dòng' }))
    await userEvent.type(within(dialog).getByLabelText('Nhà cung cấp dòng 1'), 'Xưởng A')
    await userEvent.type(within(dialog).getByLabelText('Mã dòng 1'), 'CV-01')
    await userEvent.click(saveButton)
    expect(saveCategory).toHaveBeenCalledTimes(1)
    expect(saveCategory.mock.calls[0]?.[0]).not.toHaveProperty('name')
    expect(sentValues(saveCategory)).toMatchObject({
      category_name: 'Tranh canvas',
      product: 'MUG',
      points: 4.5,
      active: 1,
      supplier_refs: [{ supplier: 'Xưởng A', ref: 'CV-01' }],
    })
    expect(await screen.findByText('Đã lưu Tranh canvas')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(state.page.reload).toHaveBeenCalled()
    expect(state.options.reload).toHaveBeenCalled()
  })

  it('changes the points of a category, sends its new picture, and keeps the dialog open on an error', async () => {
    state.page = pageOf([category({ image: '/private/files/mug.png', supplier_refs: [{ supplier: 'Xưởng A', ref: 'M-1' }] })])
    state.impact = { waiting: 3, done: 0, history: [{ at: '2026-12-01 09:30:00', by: 'Lead One', old: 2, new: 4 }] }
    saveCategory.mockRejectedValueOnce({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Tên loại thiết kế đã có.' })
    renderCatalog('/design/catalog')
    await userEvent.click(screen.getByRole('button', { name: 'Sửa' }))
    const dialog = screen.getByRole('dialog', { name: 'Mug thường' })
    // Before the save: the open tasks that will copy the new value, and who changed it before.
    expect(state.impactOf).toContain('DCAT-0001')
    const impact = within(dialog).getByRole('region', { name: 'Ảnh hưởng của điểm mới' })
    expect(within(impact).getByText('3 task đang mở sẽ lấy điểm mới khi được duyệt.')).toBeTruthy()
    expect(within(impact).getByText(/Lead One: 2 → 4/)).toBeTruthy()
    expect(within(dialog).getByRole('img', { name: 'Ảnh hiện tại' })).toBeTruthy()
    const points = within(dialog).getByLabelText(/^Điểm/)
    await userEvent.clear(points)
    await userEvent.type(points, '5')
    const picture = new File(['x'], 'mug-new.png', { type: 'image/png' })
    await userEvent.upload(within(dialog).getByLabelText('Ảnh'), picture)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog).findByText('Máy chủ báo lỗi')).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Mug thường' })).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    // The picture went up with the first try; the second reuses it.
    expect(upload).toHaveBeenCalledTimes(1)
    expect(upload).toHaveBeenCalledWith(picture)
    expect(saveCategory.mock.calls.at(-1)?.[0]).toMatchObject({ name: 'DCAT-0001', image_file: 'file-0001' })
    // Only what changed goes to the server, so the history holds only that.
    expect(sentValues(saveCategory)).toEqual({ points: 5 })
    expect(await screen.findByText('Đã lưu Mug thường')).toBeTruthy()
  })

  it('refuses points above the cap and warns before turning off a category whose approved tasks a revision needs', async () => {
    state.impact = { waiting: 0, done: 4, history: [] }
    state.page = pageOf([category()])
    renderCatalog('/design/catalog')
    await userEvent.click(screen.getByRole('button', { name: 'Sửa' }))
    const dialog = screen.getByRole('dialog', { name: 'Mug thường' })
    expect(within(dialog).getByText('Không có task đang mở nào thuộc loại này.')).toBeTruthy()
    expect(within(dialog).queryByRole('alert')).toBeNull()
    const points = within(dialog).getByLabelText(/^Điểm/)
    await userEvent.clear(points)
    await userEvent.type(points, '1001')
    expect(within(dialog).getByText('Điểm tối đa là 1.000 cho mỗi đơn vị.')).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: 'Lưu' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(within(dialog).getByLabelText('Đang dùng'))
    // The field's own error is announced too (an alert since @vet/ui 0.1.7), next to the warning about the tasks.
    const alerts = () => within(dialog).getAllByRole('alert').map((node) => node.textContent ?? '')
    expect(alerts()).toContain('Điểm tối đa là 1.000 cho mỗi đơn vị.')
    expect(alerts().filter((text) => /^4 task đã duyệt dùng loại này\. Tắt loại thì/.test(text))).toHaveLength(1)
    await userEvent.click(within(dialog).getByLabelText('Đang dùng'))
    await userEvent.selectOptions(within(dialog).getByLabelText('Sản phẩm'), '')
    expect(alerts().filter((text) => /Đổi sản phẩm thì/.test(text))).toHaveLength(1)
  })

  it('shows a design partner who typed the address no screen when the server refuses the catalog', () => {
    state.options = query<DesignCatalogOptions>(null, { error: { kind: 'permission', status: 403, title: 'Bạn không có quyền thực hiện việc này', detail: null } })
    renderCatalog('/design/catalog', READER)
    expect(screen.queryByRole('heading', { name: 'Danh mục thiết kế' })).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('removes the picture of a category when asked', async () => {
    state.page = pageOf([category({ image: '/private/files/mug.png' })])
    renderCatalog('/design/catalog')
    await userEvent.click(screen.getByRole('button', { name: 'Sửa' }))
    const dialog = screen.getByRole('dialog', { name: 'Mug thường' })
    await userEvent.click(within(dialog).getByLabelText('Bỏ ảnh'))
    expect(within(dialog).queryByRole('img', { name: 'Ảnh hiện tại' })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(sentValues(saveCategory)).toMatchObject({ image: '' })
    expect(upload).not.toHaveBeenCalled()
  })

  it('shows the Creative Lead the product codes read-only, with their product line', () => {
    renderCatalog('/design/catalog?tab=products')
    const table = screen.getByRole('table', { name: 'Sản phẩm thiết kế' })
    expect(within(table).getByText('MUG-LINE')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Thêm sản phẩm' })).toBeNull()
    expect(within(table).queryByRole('button', { name: 'Sửa' })).toBeNull()
  })

  it('narrows the products to the codes with no product line, in the address', async () => {
    renderCatalog('/design/catalog?tab=products')
    await userEvent.click(screen.getByRole('button', { name: 'Chưa có dòng sản phẩm' }))
    await waitFor(() => expect(search().get('noline')).toBe('1'))
    const table = screen.getByRole('table', { name: 'Sản phẩm thiết kế' })
    expect(within(table).queryByText('MUG')).toBeNull()
    expect(within(table).getByText('TEE')).toBeTruthy()
  })

  it('lets the catalog staff add a product in a product line and keep the code of one already in use', async () => {
    state.options = query(catalogOf(PRODUCTS_CAN))
    renderCatalog('/design/catalog?tab=products', PRODUCTS)
    const table = screen.getByRole('table', { name: 'Sản phẩm thiết kế' })
    expect(within(table).getByText('Mug sứ')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm sản phẩm' }))
    let dialog = screen.getByRole('dialog', { name: 'Thêm sản phẩm' })
    await userEvent.type(within(dialog).getByLabelText(/^Mã sản phẩm/), 'cup-tall')
    await userEvent.type(within(dialog).getByLabelText('Tên'), 'Cốc cao')
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Dòng sản phẩm/), 'CUP-LINE')
    await userEvent.click(within(dialog).getByLabelText('Dùng cho video'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(saveProduct.mock.calls[0]?.[0]).not.toHaveProperty('name')
    expect(sentValues(saveProduct)).toEqual({ product_code: 'CUP-TALL', label: 'Cốc cao', product_line: 'CUP-LINE', for_video: 1, active: 1 })
    expect(await screen.findByText('Đã lưu sản phẩm CUP-TALL')).toBeTruthy()

    await userEvent.click(within(table).getAllByRole('button', { name: 'Sửa' })[0] as HTMLElement)
    dialog = screen.getByRole('dialog', { name: 'Sản phẩm MUG' })
    expect((within(dialog).getByLabelText(/^Mã sản phẩm/) as HTMLInputElement).disabled).toBe(true)
    await userEvent.click(within(dialog).getByLabelText('Đang dùng'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(saveProduct.mock.calls.at(-1)?.[0]).toMatchObject({ name: 'MUG' })
    // only what the person changed: a name somebody else saved since this form was opened stays
    expect(sentValues(saveProduct)).toEqual({ active: 0 })
  })

  it('lets Fulfillment give a category a new code, made with its label and product line', async () => {
    state.options = query(catalogOf(PRODUCTS_CAN))
    renderCatalog('/design/catalog', PRODUCTS)
    const table = screen.getByRole('table', { name: 'Loại thiết kế' })
    await userEvent.click(within(table).getAllByRole('button', { name: 'Đổi mã' })[0] as HTMLElement)
    const dialog = screen.getByRole('dialog', { name: 'Mã sản phẩm của Mug thường' })
    const code = within(dialog).getByLabelText(/^Mã sản phẩm/) as HTMLInputElement
    expect(code.value).toBe('MUG')
    expect(within(dialog).queryByLabelText('Tên')).toBeNull()
    await userEvent.clear(code)
    await userEvent.type(code, 'cup-tall')
    expect(within(dialog).getByText('Mã mới: lưu sẽ tạo mã này.')).toBeTruthy()
    await userEvent.type(within(dialog).getByLabelText('Tên'), 'Cốc cao')
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Dòng sản phẩm/), 'CUP-LINE')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(setProductCode).toHaveBeenCalledWith({ categories: '["DCAT-0001"]', product_code: 'CUP-TALL', label: 'Cốc cao', product_line: 'CUP-LINE' })
    expect(await screen.findByText('Đã đổi mã 1 loại sang CUP-TALL. Đã tắt mã MUG.')).toBeTruthy()
  })

  it('refuses a code turned off and keeps a code in use without making a product', async () => {
    state.options = query(catalogOf(PRODUCTS_CAN))
    setProductCode.mockResolvedValue({ product: 'MUG', created: false, moved: 1, turned_off: [] })
    renderCatalog('/design/catalog', PRODUCTS)
    await userEvent.click(within(screen.getByRole('table', { name: 'Loại thiết kế' })).getByText('Áo in hai mặt'))
    const dialog = screen.getByRole('dialog', { name: 'Mã sản phẩm của Áo in hai mặt' })
    const code = within(dialog).getByLabelText(/^Mã sản phẩm/) as HTMLInputElement
    // Its code is off: the field starts empty and does not offer it.
    expect(code.value).toBe('')
    await userEvent.type(code, 'tee')
    expect(within(dialog).getByText('Mã TEE đã tắt, chọn mã khác.')).toBeTruthy()
    const save = within(dialog).getByRole('button', { name: 'Lưu' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    await userEvent.clear(code)
    await userEvent.type(code, 'mug')
    expect(within(dialog).getByText('Mug sứ · MUG-LINE')).toBeTruthy()
    await userEvent.click(save)
    expect(setProductCode).toHaveBeenCalledWith({ categories: '["DCAT-0002"]', product_code: 'MUG' })
    expect(await screen.findByText('Đã đổi mã 1 loại sang MUG.')).toBeTruthy()
  })

  it('narrows the list to the categories without a new code, for the product owners only', async () => {
    renderCatalog('/design/catalog')
    expect(screen.queryByRole('button', { name: 'Chưa có mã mới' })).toBeNull()
    await settleThenCleanup()
    state.options = query(catalogOf(PRODUCTS_CAN))
    renderCatalog('/design/catalog', PRODUCTS)
    await userEvent.click(screen.getByRole('button', { name: 'Chưa có mã mới' }))
    await waitFor(() => expect(search().get('unconfirmed')).toBe('1'))
    expect(state.asked.at(-1)?.filters).toEqual({ product_confirmed: 0 })
  })

  it('sets one code for the categories Fulfillment selected', async () => {
    state.options = query(catalogOf(PRODUCTS_CAN))
    setProductCode.mockResolvedValue({ product: 'MUG', created: false, moved: 2, turned_off: [] })
    renderCatalog('/design/catalog', PRODUCTS)
    await userEvent.click(screen.getByLabelText('Chọn DCAT-0001'))
    await userEvent.click(screen.getByLabelText('Chọn DCAT-0002'))
    await userEvent.click(screen.getByRole('button', { name: 'Đổi mã cho 2 loại' }))
    const dialog = screen.getByRole('dialog', { name: 'Đổi mã cho 2 loại' })
    await userEvent.type(within(dialog).getByLabelText(/^Mã sản phẩm/), 'MUG')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(setProductCode).toHaveBeenCalledWith({ categories: '["DCAT-0001","DCAT-0002"]', product_code: 'MUG' })
    expect(await screen.findByText('Đã đổi mã 2 loại sang MUG.')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Thao tác hàng loạt' })).toBeNull()
  })

  it('never offers a code turned off: not in the filter, and not to turn back on', async () => {
    state.options = query(catalogOf(PRODUCTS_CAN))
    renderCatalog('/design/catalog', PRODUCTS)
    const names = await listed(null, 'Sản phẩm')
    expect(names).toHaveLength(2)
    expect(names[0]).toBe('Mọi sản phẩm')
    expect(names[1]).toMatch(/^MUG/)
    await settleThenCleanup()
    renderCatalog('/design/catalog?tab=products', PRODUCTS)
    const table = screen.getByRole('table', { name: 'Sản phẩm thiết kế' })
    await userEvent.click(within(table).getAllByRole('button', { name: 'Sửa' })[1] as HTMLElement)
    const dialog = screen.getByRole('dialog', { name: 'Sản phẩm TEE' })
    expect((within(dialog).getByLabelText('Đang dùng') as HTMLInputElement).disabled).toBe(true)
    expect(within(dialog).getByText('Mã đã tắt không bật lại được.')).toBeTruthy()
  })
  it('lists the design stores with their channel store and warns about a live store that takes no order', () => {
    state.stores = query(
      storesOf([
        designStore(),
        designStore({ name: 'VET-B', store_code: 'VB', label: 'Store B', channel_store: 'SHOP-A' }),
        designStore({ name: 'VET-C', store_code: 'VC', label: 'Store C', status: 'legacy' }),
        designStore({ name: 'VET-D', store_code: 'VD', label: 'Store D', internal: 1, channel_store: 'SHOP-B' }),
        designStore({ name: 'VET-E', store_code: 'VE', label: 'Store E', partner: 1 }),
      ]),
    )
    renderCatalog('/design/catalog?tab=stores')
    const table = screen.getByRole('table', { name: 'Store thiết kế' })
    expect(within(table).getByText('SHOP-A · Shop A')).toBeTruthy()
    expect(within(table).getByText('SHOP-B')).toBeTruthy()
    // Only the live store of the company with no channel store is flagged.
    expect(within(table).getAllByText('Chưa gắn')).toHaveLength(1)
    expect(within(table).getByText('Chưa mở trên ERP')).toBeTruthy()
    expect(within(table).getByText('Nội bộ')).toBeTruthy()
    expect(within(table).getByText('Đối tác')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Thêm loại' })).toBeNull()
    // A partner's and an internal store have no button to change the channel store.
    expect(within(table).getAllByRole('button', { name: /store kênh bán của/ })).toHaveLength(3)
    expect(within(table).queryByRole('button', { name: /store kênh bán của VD/ })).toBeNull()
    expect(within(table).queryByRole('button', { name: /store kênh bán của VE/ })).toBeNull()
  })

  it('lets the Creative Lead link a store to a channel store and says so', async () => {
    renderCatalog('/design/catalog?tab=stores')
    const table = screen.getByRole('table', { name: 'Store thiết kế' })
    await userEvent.click(within(table).getByRole('button', { name: 'Gắn store kênh bán của VA' }))
    const dialog = screen.getByRole('dialog', { name: 'Store kênh bán của VA' })
    const save = within(dialog).getByRole('button', { name: 'Lưu' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    await userEvent.selectOptions(within(dialog).getByLabelText('Store kênh bán'), 'SHOP-B')
    await userEvent.click(save)
    expect(setStoreChannel).toHaveBeenCalledWith({ store: 'VET-A', channel_store: 'SHOP-B' })
    expect(await screen.findByText('Đã gắn store VA với SHOP-B')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lets the Creative Lead unlink a store from its channel store', async () => {
    setStoreChannel.mockResolvedValue({ name: 'VET-B', channel_store: null })
    renderCatalog('/design/catalog?tab=stores')
    const table = screen.getByRole('table', { name: 'Store thiết kế' })
    await userEvent.click(within(table).getByRole('button', { name: 'Đổi store kênh bán của VB' }))
    const dialog = screen.getByRole('dialog', { name: 'Store kênh bán của VB' })
    expect((within(dialog).getByLabelText('Store kênh bán') as HTMLSelectElement).value).toBe('SHOP-A')
    await userEvent.selectOptions(within(dialog).getByLabelText('Store kênh bán'), '')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(setStoreChannel).toHaveBeenCalledWith({ store: 'VET-B' })
    expect(await screen.findByText('Đã bỏ store kênh bán của VB')).toBeTruthy()
  })

  it('offers a person limited to some stores no way to unlink a store', async () => {
    state.stores = query(storesOf([designStore({ channel_store: 'SHOP-A' })], true, false))
    renderCatalog('/design/catalog?tab=stores')
    await userEvent.click(within(screen.getByRole('table', { name: 'Store thiết kế' })).getByRole('button', { name: 'Đổi store kênh bán của VA' }))
    const dialog = screen.getByRole('dialog', { name: 'Store kênh bán của VA' })
    expect(within(dialog).queryByRole('option', { name: 'Chưa gắn' })).toBeNull()
    expect(within(dialog).getAllByRole('option')).toHaveLength(2)
  })

  it('keeps the dialog open with the refusal when the server refuses the link', async () => {
    setStoreChannel.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Không có store kênh bán này.' })
    renderCatalog('/design/catalog?tab=stores')
    await userEvent.click(within(screen.getByRole('table', { name: 'Store thiết kế' })).getByRole('button', { name: 'Gắn store kênh bán của VA' }))
    const dialog = screen.getByRole('dialog', { name: 'Store kênh bán của VA' })
    await userEvent.selectOptions(within(dialog).getByLabelText('Store kênh bán'), 'SHOP-A')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog).findByText('Không có store kênh bán này.')).toBeTruthy()
  })

  it('shows the readers the stores without a button to change them', () => {
    state.options = query(catalogOf({ categories: false, products: false }))
    state.stores = query(storesOf([designStore()], false))
    renderCatalog('/design/catalog?tab=stores', READER)
    const table = screen.getByRole('table', { name: 'Store thiết kế' })
    expect(within(table).getByText('Store A')).toBeTruthy()
    expect(within(table).queryByRole('button', { name: /store kênh bán của/ })).toBeNull()
  })
  it('gives the design stores tab to the board readers only, not to the catalog staff', () => {
    state.options = query(catalogOf(PRODUCTS_CAN))
    renderCatalog('/design/catalog?tab=stores', PRODUCTS)
    expect(screen.queryByRole('button', { name: 'Store thiết kế' })).toBeNull()
    // The address alone opens the categories, not a store list the server would refuse.
    expect(screen.getByRole('table', { name: 'Loại thiết kế' })).toBeTruthy()
  })

  it('keeps the store kênh bán a store holds in the dialog when the server no longer offers it', async () => {
    state.stores = query(storesOf([designStore({ channel_store: 'OLD-SHOP' })]))
    renderCatalog('/design/catalog?tab=stores')
    await userEvent.click(screen.getByRole('button', { name: 'Đổi store kênh bán của VA' }))
    const dialog = screen.getByRole('dialog', { name: 'Store kênh bán của VA' })
    expect((within(dialog).getByLabelText('Store kênh bán') as HTMLSelectElement).value).toBe('OLD-SHOP')
  })
})
