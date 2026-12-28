// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '@vet/ui'
import { bootOf, bootState, mockViewport, query, settleThenCleanup } from '@vet/ui/test-support'
import { fields, options, round, row, sheet } from '../../test-support/design-board-fixtures'
import { readListContext } from '../../lib/list-context'
import { shortDay, shortDue } from '../../lib/due'
import type { DesignBoardFilters, DesignTaskRound, DesignTaskRow } from '../../types/design-board'
import { DesignLibrary } from './library'

const state: { rows: DesignTaskRow[]; total: number | null; rounds: DesignTaskRound[]; asked: { filters: DesignBoardFilters; page: number; sort: string }[] } = { rows: [], total: null, rounds: [], asked: [] }
const last = () => state.asked.at(-1)!

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({ useDesignTaskChanged: () => undefined }))
vi.mock('../../lib/design-board-api', async (original) => ({
  ...(await original<object>()),
  useDesignBoardOptions: () => query(options({ products: [{ name: 'MUG', label: 'Mug gốm' }] })),
  useDesignRows: (filters: DesignBoardFilters, page: number, sort: string) => {
    state.asked.push({ filters, page, sort })
    return query({ rows: state.rows, total: state.total ?? state.rows.length })
  },
  useDesignTask: (name: string | null) => query(name ? sheet({ task: fields({ name, sku: 'MUG-1', theme: 'Mug ngày cưới', status: 'done', done_day: '2026-12-18', done_at: '2026-12-18 11:20:00' }), rounds: state.rounds }) : null),
}))

const LIBRARY = { status: 'done', cover: 2, legacy: 0 }
const NAS = '\\\\nas\\design\\mug-1'

function TaskPage() {
  const { state: sent } = useLocation()
  return <h1 data-sent={JSON.stringify(sent)}>task open</h1>
}

function open(url = '/design/library', { features = ['design.board.read'], lookup = true }: { features?: string[]; lookup?: boolean } = {}) {
  bootState.boot = bootOf(['VET Seller'], { features, flags: { may_open_catalog_lookup: lookup } })
  bootState.pending = false
  window.history.pushState({}, '', url)
  return render(
    <BrowserRouter>
      <NuqsAdapter>
        <SessionProvider value={{ user: 'reader@example.test', full_name: 'Reader', roles: ['VET Seller'] }}>
          <Routes>
            <Route path="/design/library" element={<DesignLibrary />} />
            <Route path="/design/task/:name" element={<TaskPage />} />
          </Routes>
        </SessionProvider>
      </NuqsAdapter>
    </BrowserRouter>,
  )
}
const popup = () => screen.getByRole('dialog', { name: 'Mug ngày cưới' })
const see = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Mug ngày cưới' }))
  return popup()
}

beforeEach(() => {
  mockViewport(1440)
  Object.assign(state, {
    rows: [
      row({ name: 'DT-1', sku: 'MUG-1', theme: 'Mug ngày cưới', status: 'done', done_day: '2026-12-18', cover: 'https://img.example.test/1.webp' }),
      row({ name: 'DT-2', sku: 'CAP-2', theme: 'Mũ', status: 'done', done_day: '2026-12-17', cover: 'https://img.example.test/2.webp' }),
    ],
    total: null,
    rounds: [round({ round_no: 1, result_files: '/private/files/old.png' }), round({ round_no: 2, result_links: null, result_files: '/private/files/art.png', decision: 'approved' })],
    asked: [],
  })
})
afterEach(settleThenCleanup)

describe('the library', () => {
  it('reads the finished designs that have a picture, the newest first', () => {
    open()
    expect(last()).toEqual({ filters: LIBRARY, page: 1, sort: 'done_day desc' })
    const tiles = within(screen.getByRole('list', { name: 'Thư viện thiết kế' })).getAllByRole('listitem')
    expect(tiles).toHaveLength(2)
    expect(tiles[0]!.textContent).toBe(`Mug ngày cướiMug gốm, Demo design storeXong ${shortDay('2026-12-18')}`)
  })

  it('narrows by store, product and SKU, from the first page', async () => {
    state.total = 60
    open('/design/library?page=2')
    expect(last().page).toBe(2)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Store' }), 'E2EDS')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Loại sản phẩm' }), 'MUG')
    await userEvent.type(screen.getByRole('searchbox', { name: 'Tìm số đơn, SKU, mã task' }), 'mug-1')
    await waitFor(() => expect(last()).toMatchObject({ filters: { ...LIBRARY, design_store: 'E2EDS', product: 'MUG', find: 'mug-1' }, page: 1 }))
  })

  it('shows the designs on the product instead, from the first page, and says when none has a mockup', async () => {
    state.total = 60
    open('/design/library?page=2&store=E2EDS')
    await userEvent.click(screen.getByRole('button', { name: 'Trên sản phẩm' }))
    await waitFor(() => expect(last()).toEqual({ filters: { status: 'done', mockup: 1, legacy: 0, design_store: 'E2EDS' }, page: 1, sort: 'done_day desc' }))
    expect(screen.getByText('60 thiết kế có mockup khớp bộ lọc, mới nhất trước.')).toBeTruthy()
    state.rows = []
    state.total = 0
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Store' }), '')
    expect(await screen.findByText('Chưa có mockup nào.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Hình in' }))
    await waitFor(() => expect(last().filters).toEqual(LIBRARY))
  })

  it('offers a way out of filters nothing matches, and none when it is empty', async () => {
    state.rows = []
    open('/design/library?store=E2EDS')
    await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
    expect(last().filters).toEqual(LIBRARY)
    expect(screen.getByText('Chưa có thiết kế nào xong')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Xoá lọc' })).toBeNull()
  })

  it('goes back to the last page of an address past it', async () => {
    state.total = 60
    open('/design/library?page=99')
    await waitFor(() => expect(last().page).toBe(3))
  })

  it('leads to the base data only who the shell lets in there', () => {
    open()
    expect(screen.getByRole('link', { name: 'Dữ liệu cơ sở' }).getAttribute('href')).toBe('/catalog-lookup')
  })

  it('does not lead there anyone else, a design partner among them', () => {
    open('/design/library', { lookup: false })
    expect(screen.getByRole('list', { name: 'Thư viện thiết kế' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Dữ liệu cơ sở' })).toBeNull()
  })

  it('is for who reads the board', () => {
    open('/design/library', { features: ['catalog.read'] })
    expect(screen.getByRole('heading', { name: 'Không tìm thấy màn này' })).toBeTruthy()
    expect(state.asked).toEqual([])
  })
})

describe('a design of the library', () => {
  it('shows the files of the last round and the facts of its task, and saves the file', async () => {
    open()
    const dialog = await see()
    expect(dialog.textContent).toContain(shortDue('2026-12-18 11:20:00'))
    expect(dialog.textContent).toContain('art.png')
    expect(dialog.textContent).not.toContain('old.png')
    expect(within(dialog).getByRole('link', { name: 'Tải file' }).getAttribute('href')).toContain('file_url=%2Fprivate%2Ffiles%2Fart.png&download=1')
    expect(within(dialog).queryByRole('button', { name: 'Chép đường dẫn NAS' })).toBeNull()
  })

  it('leaves out a round its designer took back', async () => {
    state.rounds.push(round({ round_no: 3, result_files: '/private/files/recalled.png', decision: 'recalled' }))
    open()
    expect((await see()).textContent).not.toContain('recalled.png')
  })

  it('has a way to save each of several files, one of them no picture', async () => {
    state.rounds = [round({ result_files: '/private/files/front.png\n/private/files/back.pdf' })]
    open()
    const dialog = await see()
    expect(within(dialog).queryByRole('link', { name: 'Tải file' })).toBeNull()
    expect(within(dialog).getByRole('link', { name: 'back.pdf' }).getAttribute('href')).toContain('back.pdf&download=1')
    expect(within(dialog).getByRole('link', { name: 'front.png' })).toBeTruthy()
    // Only the picture is drawn.
    expect(within(dialog).getAllByRole('img')).toHaveLength(1)
  })

  it('opens on the mockup from the mockups, saves the one in view, and shows the file at a press', async () => {
    state.rounds = [round({ result_links: NAS, result_files: '/private/files/art.png', mockups: ['/private/files/shirt.jpg'] })]
    open('/design/library?show=mockup')
    const dialog = await see()
    const saved = () => within(dialog).getByRole('link', { name: 'Tải file' }).getAttribute('href')
    expect(within(dialog).getByRole('img').getAttribute('src')).toBe('/private/files/shirt.jpg')
    expect(saved()).toContain('shirt.jpg&download=1')
    // The path on the NAS is that of the print file, not of the picture in view.
    expect(within(dialog).queryByRole('button', { name: 'Chép đường dẫn NAS' })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hình in' }))
    expect(within(dialog).getByRole('img').getAttribute('src')).toBe('/private/files/art.png')
    expect(saved()).toContain('art.png&download=1')
    expect(within(dialog).getByRole('button', { name: 'Chép đường dẫn NAS' })).toBeTruthy()
  })

  it('offers no choice for a design with no mockup', async () => {
    open()
    expect(within(await see()).queryByRole('button', { name: 'Trên sản phẩm' })).toBeNull()
  })

  it('copies the path of a file on the NAS', async () => {
    state.rounds = [round({ result_links: NAS, result_files: '/private/files/preview.png' })]
    const user = userEvent.setup()
    open()
    await user.click(screen.getByRole('button', { name: 'Mug ngày cưới' }))
    await user.click(within(popup()).getByRole('button', { name: 'Chép đường dẫn NAS' }))
    expect(await within(popup()).findByRole('button', { name: 'Đã chép' })).toBeTruthy()
    expect(await navigator.clipboard.readText()).toBe(NAS)
  })

  it('leads to its task, and from there back to it', async () => {
    open('/design/library?store=E2EDS')
    const dialog = await see()
    await waitFor(() => expect(window.location.search).toContain('item=DT-1'))
    await userEvent.click(within(dialog).getByRole('link', { name: 'Mở task' }))
    expect(window.location.pathname).toBe('/design/task/DT-1')
    const sent = readListContext(JSON.parse((await screen.findByRole('heading', { name: 'task open' })).dataset.sent!))
    expect(sent).toMatchObject({ from: 'library', back: '/design/library?store=E2EDS&item=DT-1', names: ['DT-1', 'DT-2'], order: 'done_day desc' })
  })

  it('goes to the designs beside it on the page, and no further', async () => {
    open()
    await see()
    const step = (name: string) => within(screen.getByRole('dialog')).getByRole('button', { name })
    expect(step('Trước').getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(step('Trước'))
    await userEvent.click(step('Sau'))
    await waitFor(() => expect(window.location.search).toContain('item=DT-2'))
    expect(await screen.findByRole('dialog', { name: 'Mũ' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Mở task' }).getAttribute('href')).toBe('/design/task/DT-2')
    expect(step('Sau').getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(step('Trước'))
    await waitFor(() => expect(window.location.search).toContain('item=DT-1'))
  })

  it('says so when its round has no picture to show', async () => {
    state.rounds = [round({ result_links: 'https://drive.example.test/1', result_files: '' })]
    open()
    expect((await see()).textContent).toContain('Chưa có ảnh để xem')
  })

  it('opens from its address, whatever page its tile is on', () => {
    open('/design/library?item=DT-9')
    expect(within(popup()).getByRole('link', { name: 'Mở task' }).getAttribute('href')).toBe('/design/task/DT-9')
    expect(within(popup()).queryByRole('button', { name: 'Trước' })).toBeNull()
  })
})
