// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '@/layout/session-context'
import type { Query } from '@/lib/frappe'
import { bootOf, bootState } from '@/test-support/boot-support'
import { settleThenCleanup } from '@/test-support/nuqs-support'
import { mockViewport, query } from '@/test-support/screen-support'
import type { Paged } from '@/types/catalog'
import type { DesignCatalogOptions, DesignCategoryFilters, DesignCategoryRow } from '@/types/design-catalog'
import { DesignCatalog } from './catalog'

type Asked = { filters: DesignCategoryFilters; q: string; page: number; sort: string }
const state: { page: Query<Paged<DesignCategoryRow>>; options: Query<DesignCatalogOptions>; asked: Asked[] } = {
  page: query<Paged<DesignCategoryRow>>(null),
  options: query<DesignCatalogOptions>(null),
  asked: [],
}
const saveCategory = vi.fn()
const saveProduct = vi.fn()
const upload = vi.fn()

vi.mock('@/lib/frappe', async (original) => (await import('@/test-support/boot-support')).withBoot(await original<typeof import('@/lib/frappe')>()))
vi.mock('@/lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/design-board-api')>()),
  uploadPrivateImage: (file: File) => upload(file),
}))
vi.mock('@/lib/design-catalog-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/design-catalog-api')>()),
  useDesignCatalogOptions: () => state.options,
  useCategoryPage: (filters: DesignCategoryFilters, q: string, page: number, sort: string) => {
    state.asked.push({ filters, q, page, sort })
    return state.page
  },
  useSaveCategory: () => ({ run: saveCategory, busy: false }),
  useSaveProduct: () => ({ run: saveProduct, busy: false }),
}))

const READER = ['design.board.read']
const WRITER = ['design.board.read', 'design.catalog.manage']
const NOTE = 'Điểm mới chỉ tính cho task duyệt sau khi lưu. Task đã xong giữ điểm cũ, tháng đã chốt không đổi.'

const category = (extra: Partial<DesignCategoryRow> = {}): DesignCategoryRow => ({
  name: 'DCAT-0001',
  category_name: 'Mug thường',
  design_kind: null,
  product: 'MUG',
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
const CATALOG: DesignCatalogOptions = {
  products: [
    { name: 'MUG', label: 'Mug sứ', for_video: 0, active: 1 },
    { name: 'TEE', label: null, for_video: 0, active: 0 },
  ],
  groups: ['Áo', 'Mug'],
}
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
  state.page = pageOf([category(), category({ name: 'DCAT-0002', category_name: 'Áo in hai mặt', product: 'TEE', group_name: 'Áo', points: 3.5, active: 0 })])
  state.options = query(CATALOG)
  state.asked = []
  saveCategory.mockReset().mockResolvedValue({ name: 'DCAT-0003' })
  saveProduct.mockReset().mockResolvedValue({ name: 'CUP' })
  upload.mockReset().mockResolvedValue('file-0001')
})
afterEach(settleThenCleanup)

describe('DesignCatalog', () => {
  it('shows the not-found page to a person who does not read the board', () => {
    renderCatalog('/design/catalog', [])
    expect(screen.queryByRole('heading', { name: 'Danh mục thiết kế' })).toBeNull()
    expect(state.asked).toEqual([])
  })

  it('lets a reader read a category with its points note but change nothing', async () => {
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
  })

  it('keeps the filters and the search in the address and asks the server with them', async () => {
    renderCatalog('/design/catalog')
    expect(state.asked.at(-1)).toEqual({ filters: {}, q: '', page: 1, sort: '' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sản phẩm' }), 'MUG')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Nhóm' }), 'Mug')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Trạng thái' }), '0')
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
    await userEvent.click(screen.getByRole('button', { name: 'Xoá bộ lọc' }))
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
    saveCategory.mockRejectedValueOnce({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Tên loại thiết kế đã có.' })
    renderCatalog('/design/catalog')
    await userEvent.click(screen.getByRole('button', { name: 'Sửa' }))
    const dialog = screen.getByRole('dialog', { name: 'Mug thường' })
    expect(within(dialog).getByRole('img', { name: 'Ảnh hiện tại' })).toBeTruthy()
    const points = within(dialog).getByLabelText(/^Điểm/)
    await userEvent.clear(points)
    await userEvent.type(points, '5')
    const picture = new File(['x'], 'mug-new.png', { type: 'image/png' })
    await userEvent.upload(within(dialog).getByLabelText(/^Ảnh/), picture)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog).findByText('Máy chủ báo lỗi')).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Mug thường' })).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(upload).toHaveBeenCalledWith(picture)
    expect(saveCategory.mock.calls.at(-1)?.[0]).toMatchObject({ name: 'DCAT-0001', image_file: 'file-0001' })
    expect(sentValues(saveCategory)).toMatchObject({ points: 5, supplier_refs: [{ supplier: 'Xưởng A', ref: 'M-1' }] })
    expect(sentValues(saveCategory)).not.toHaveProperty('image')
    expect(await screen.findByText('Đã lưu Mug thường')).toBeTruthy()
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

  it('lists the products on their tab, adds one, and keeps the code of a product already in use', async () => {
    renderCatalog('/design/catalog?tab=products')
    const table = screen.getByRole('table', { name: 'Sản phẩm thiết kế' })
    expect(within(table).getByText('Mug sứ')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm sản phẩm' }))
    let dialog = screen.getByRole('dialog', { name: 'Thêm sản phẩm' })
    await userEvent.type(within(dialog).getByLabelText(/^Mã sản phẩm/), 'cup-tall')
    await userEvent.type(within(dialog).getByLabelText('Tên'), 'Cốc cao')
    await userEvent.click(within(dialog).getByLabelText('Dùng cho video'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(saveProduct.mock.calls[0]?.[0]).not.toHaveProperty('name')
    expect(sentValues(saveProduct)).toEqual({ product_code: 'CUP-TALL', label: 'Cốc cao', for_video: 1, active: 1 })
    expect(await screen.findByText('Đã lưu sản phẩm CUP-TALL')).toBeTruthy()

    await userEvent.click(within(table).getAllByRole('button', { name: 'Sửa' })[0] as HTMLElement)
    dialog = screen.getByRole('dialog', { name: 'Sản phẩm MUG' })
    expect((within(dialog).getByLabelText(/^Mã sản phẩm/) as HTMLInputElement).disabled).toBe(true)
    await userEvent.click(within(dialog).getByLabelText('Đang dùng'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(saveProduct.mock.calls.at(-1)?.[0]).toMatchObject({ name: 'MUG' })
    expect(sentValues(saveProduct)).toEqual({ label: 'Mug sứ', for_video: 0, active: 0 })
  })
})
