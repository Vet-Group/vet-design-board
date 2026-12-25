// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UiError } from '@vet/ui'
import { CommentForm } from './design-task-comments'

const runs = { add: vi.fn() }
const state = { busy: false }
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useAddDesignComment: () => ({ run: runs.add, busy: state.busy }),
}))

const refused: UiError = { kind: 'server', status: 417, title: 'Máy chủ từ chối', detail: 'Bạn bình luận quá nhanh, thử lại sau ít phút.' }

function show() {
  const onAdded = vi.fn()
  render(<CommentForm task="DT-0001" to="Viết cho Bưởi" onAdded={onAdded} />)
  return onAdded
}

const box = () => screen.getByRole('textbox', { name: 'Viết cho Bưởi' }) as HTMLTextAreaElement
const send = () => screen.getByRole('button', { name: /^(Gửi lời nhắn|Đang gửi…)$/ }) as HTMLButtonElement

beforeEach(() => {
  runs.add.mockReset()
  state.busy = false
})
afterEach(cleanup)

describe('CommentForm', () => {
  it('gives the send button a phone-sized height', () => {
    show()
    expect(send().className).toContain('mobile:h-11')
  })

  it('sends the trimmed text with the button, clears the box and says what was done', async () => {
    runs.add.mockResolvedValue('c9')
    const onAdded = show()
    expect(send().disabled).toBe(true)
    await userEvent.type(box(), '  Màu ổn rồi  ')
    expect(send().disabled).toBe(false)
    await userEvent.click(send())
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('Đã gửi lời nhắn'))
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
})
