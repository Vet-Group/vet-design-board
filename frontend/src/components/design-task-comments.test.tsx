// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UiError } from '@vet/ui'
import type { DesignTaskComment } from '../types/design-board'
import { TaskComments } from './design-task-comments'

const runs = { add: vi.fn() }
const state = { busy: false }
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useAddDesignComment: () => ({ run: runs.add, busy: state.busy }),
}))

const comment = (extra: Partial<DesignTaskComment> = {}): DesignTaskComment => ({
  name: 'c1',
  round_no: 0,
  author_name: 'Trần An',
  body: 'Chữ nhỏ quá',
  creation: '2026-12-01 10:00:00',
  ...extra,
})

const refused: UiError = { kind: 'server', status: 417, title: 'Máy chủ từ chối', detail: 'Bạn bình luận quá nhanh, thử lại sau ít phút.' }

function show(comments: DesignTaskComment[] = [], closed = false) {
  const onAdded = vi.fn()
  render(<TaskComments task="DT-0001" comments={comments} closed={closed} onAdded={onAdded} />)
  return onAdded
}

const box = () => screen.getByRole('textbox', { name: 'Viết bình luận' }) as HTMLTextAreaElement
const send = () => screen.getByRole('button', { name: /^(Gửi|Đang gửi…)$/ }) as HTMLButtonElement

beforeEach(() => {
  runs.add.mockReset()
  state.busy = false
})
afterEach(cleanup)

describe('TaskComments', () => {
  it('lists the comments oldest first with who wrote them, how long ago and in which round', () => {
    show([comment({ name: 'c1' }), comment({ name: 'c2', round_no: 2, author_name: 'Lê Bình', body: 'Đã sửa\nxong' })])
    const items = within(screen.getByRole('list', { name: 'Các bình luận' })).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]!.textContent).toContain('Trần An')
    expect(items[0]!.textContent).toContain('trước')
    expect(items[0]!.textContent).not.toContain('Lần')
    expect(items[0]!.textContent).not.toContain('Chưa gửi thiết kế')
    expect(items[0]!.textContent).toContain('Chữ nhỏ quá')
    expect(items[1]!.textContent).toContain('Lê Bình')
    expect(items[1]!.textContent).toContain('Lần 2')
    expect(screen.queryByText('Chưa có bình luận nào.')).toBeNull()
  })

  it('gives the send button a phone-sized height', () => {
    show()
    expect(send().className).toContain('mobile:h-11')
  })

  it('says "Vừa xong" for a comment of this minute', () => {
    show([comment({ creation: '2999-01-01 00:00:00' })])
    expect(screen.getByText('Vừa xong')).toBeTruthy()
  })

  it('shows a comment as text, never as markup', () => {
    show([comment({ body: '<img src=x onerror=alert(1)><b>đậm</b>' })])
    expect(screen.getByText('<img src=x onerror=alert(1)><b>đậm</b>')).toBeTruthy()
    expect(document.querySelector('img')).toBeNull()
    expect(document.querySelector('b')).toBeNull()
  })

  it('says so when there is none and still offers the box', () => {
    show()
    expect(screen.getByText('Chưa có bình luận nào.')).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Các bình luận' })).toBeNull()
    expect(box().value).toBe('')
  })

  it('sends the trimmed text with the button, clears the box and says what was done', async () => {
    runs.add.mockResolvedValue('c9')
    const onAdded = show()
    expect(send().disabled).toBe(true)
    await userEvent.type(box(), '  Màu ổn rồi  ')
    expect(send().disabled).toBe(false)
    await userEvent.click(send())
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('Đã thêm bình luận'))
    expect(runs.add).toHaveBeenCalledWith({ name: 'DT-0001', body: 'Màu ổn rồi' })
    expect(box().value).toBe('')
    expect(send().disabled).toBe(true)
  })

  it('keeps a blank text from being sent', async () => {
    show()
    await userEvent.type(box(), '   ')
    expect(send().disabled).toBe(true)
    await userEvent.type(box(), '{Control>}{Enter}{/Control}')
    expect(runs.add).not.toHaveBeenCalled()
  })

  it('sends with Ctrl+Enter and with Cmd+Enter, and a plain Enter only breaks the line', async () => {
    runs.add.mockResolvedValue('c9')
    const onAdded = show()
    await userEvent.type(box(), 'Một{Enter}Hai')
    expect(runs.add).not.toHaveBeenCalled()
    expect(box().value).toBe('Một\nHai')
    await userEvent.type(box(), '{Control>}{Enter}{/Control}')
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1))
    expect(runs.add).toHaveBeenLastCalledWith({ name: 'DT-0001', body: 'Một\nHai' })
    await userEvent.type(box(), 'Ba{Meta>}{Enter}{/Meta}')
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(2))
    expect(runs.add).toHaveBeenLastCalledWith({ name: 'DT-0001', body: 'Ba' })
  })

  it('shows the server answer and keeps what was typed when the comment is refused', async () => {
    runs.add.mockRejectedValue(refused)
    const onAdded = show()
    await userEvent.type(box(), 'Viết dở dang')
    await userEvent.click(send())
    expect(await screen.findByText('Bạn bình luận quá nhanh, thử lại sau ít phút.', { exact: false })).toBeTruthy()
    expect(box().value).toBe('Viết dở dang')
    expect(onAdded).not.toHaveBeenCalled()
    expect(send().disabled).toBe(false)
    // The error goes when the next try starts.
    runs.add.mockResolvedValue('c9')
    await userEvent.click(send())
    await waitFor(() => expect(onAdded).toHaveBeenCalled())
    expect(screen.queryByText('Máy chủ từ chối')).toBeNull()
  })

  it('disables the button while sending and ignores a second send', async () => {
    state.busy = true
    show()
    await userEvent.type(box(), 'Đang gửi')
    expect(send().disabled).toBe(true)
    expect(send().textContent).toBe('Đang gửi…')
  })

  it('does not send twice when the shortcut is pressed twice before the first answer', async () => {
    let finish: (name: string) => void = () => undefined
    runs.add.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)))
    const onAdded = show()
    await userEvent.type(box(), 'Một lần')
    await userEvent.type(box(), '{Control>}{Enter}{Enter}{/Control}')
    expect(runs.add).toHaveBeenCalledTimes(1)
    finish('c9')
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1))
  })

  it('limits the text to what the server keeps', () => {
    show()
    expect(box().maxLength).toBe(2000)
  })

  it('only shows the comments of a task taken over from Lark', () => {
    show([comment()], true)
    expect(screen.getByText('Chữ nhỏ quá')).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Gửi' })).toBeNull()
    expect(screen.getByText(/chỉ để xem/)).toBeTruthy()
  })
})
