// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { card } from '../test-support/design-board-fixtures'
import type { DesignTaskRow } from '../types/design-board'
import { TaskPeek } from './task-peek'

vi.mock('../lib/design-board-api', async (original) => ({ ...(await original<typeof import('../lib/design-board-api')>()), useDesignTask: () => ({ data: undefined }) }))

afterEach(cleanup)

const peek = (values: Parameters<typeof card>[0]) =>
  render(
    <MemoryRouter>
      <TaskPeek task={card({ theme: 'Mug ngày cưới', ...values }) as DesignTaskRow} stores={[]} onClose={() => undefined} />
    </MemoryRouter>,
  )

describe('TaskPeek', () => {
  it('names a picture of the brief as a reference, and a design by its task', () => {
    peek({ cover: '/api/method/picture?task=DT-0001', cover_full: null })
    expect(screen.getByRole('img', { name: 'Ảnh tham khảo của Mug ngày cưới' })).toBeTruthy()
    expect(screen.getByText('Tham khảo, không phải thiết kế')).toBeTruthy()
    cleanup()
    peek({ cover: 'https://thumb.example.test/1.webp', cover_full: '/private/files/r.png' })
    expect(screen.getByRole('img', { name: 'Ảnh Mug ngày cưới' })).toBeTruthy()
    expect(screen.queryByText(/không phải thiết kế/)).toBeNull()
  })
})
