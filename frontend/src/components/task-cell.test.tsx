// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { card, options } from '../test-support/design-board-fixtures'
import { CardBody, TaskCell, TaskCodes, TaskPicture } from './task-cell'

afterEach(cleanup)

const { stores } = options()

describe('TaskCell', () => {
  it('links the title to the task and names its code and store', () => {
    render(<TaskCell task={card({ theme: 'Mèo Noel' })} stores={stores} href="/design/task/DT-0001" />, { wrapper: MemoryRouter })
    expect(screen.getByRole('link', { name: 'Mèo Noel' }).getAttribute('href')).toBe('/design/task/DT-0001')
    expect(screen.getByText('DT-0001').parentElement?.textContent).toBe('DT-0001, Demo design store')
  })

  it('leaves out the store of a task taken over without one', () => {
    render(<TaskCell task={card({ design_store: null })} stores={stores} href="/x" />, { wrapper: MemoryRouter })
    expect(screen.getByText('DT-0001').parentElement?.textContent).toBe('DT-0001')
  })

  it('names the order of an order task, only when the server gave it', () => {
    const task = card({ work_type: 'order', sku: null })
    const { rerender } = render(<TaskCell task={{ ...task, order: 'VO-0001' }} stores={stores} href="/x" />, { wrapper: MemoryRouter })
    expect(screen.getByText('DT-0001').parentElement?.textContent).toBe('DT-0001, Demo design store, đơn VO-0001')
    rerender(<TaskCell task={{ ...task, order: 'VO-0001' }} stores={stores} href="/x" sub={<TaskCodes task={{ ...task, order: 'VO-0001' }} />} />)
    expect(screen.getByText('VO-0001')).toBeTruthy()
    rerender(<TaskCodes task={{ ...task, sku: 'MUG-1', order: 'VO-0001' }} />)
    expect(document.body.textContent).toBe('MUG-1, VO-0001')
    rerender(<TaskCodes task={{ ...task, order: null }} />)
    expect(document.body.textContent).toBe('DT-0001')
    rerender(<TaskCell task={{ ...task, order: null }} stores={stores} href="/x" />)
    expect(document.body.textContent).not.toContain('đơn')
  })
})

describe('TaskPicture', () => {
  it('keeps the same size with the cover and without one', () => {
    const { container, rerender } = render(<TaskPicture task={card({ cover: 'https://thumb.example.test/1.webp' })} />)
    expect(screen.getByRole('img', { name: 'Ảnh Mug wrap' }).className).toContain('size-10')
    rerender(<TaskPicture task={card()} />)
    expect(screen.queryByRole('img', { name: /Ảnh/ })).toBeNull()
    expect((container.firstElementChild as HTMLElement).className).toContain('size-10')
  })

  it('leaves the frame when the picture fails to load, and shows the next one of the task', () => {
    const { container, rerender } = render(<TaskPicture task={card({ cover: '/api/method/refused?task=DT-0001' })} />)
    fireEvent.error(screen.getByRole('img', { name: 'Ảnh Mug wrap' }))
    expect(container.querySelector('img')).toBeNull()
    expect((container.firstElementChild as HTMLElement).className).toContain('size-10')
    rerender(<TaskPicture task={card({ cover: 'https://thumb.example.test/1.webp' })} />)
    expect(container.querySelector('img')).toBeTruthy()
  })
})

describe('the picture of a brief that was replaced', () => {
  const at = (version: string) => card({ cover: `/api/method/brief_picture?task=DT-0001&v=${version}` })

  it.each([
    ['loaded', fireEvent.load],
    ['failed', fireEvent.error],
  ])('is asked for again by the mounted row after the first one %s', (_name, first) => {
    const { container, rerender } = render(<TaskPicture task={at('a1')} />)
    first(container.querySelector('img') as HTMLImageElement)
    rerender(<TaskPicture task={at('b2')} />)
    expect(container.querySelector('img')?.getAttribute('src')).toBe(at('b2').cover)
  })
})

describe('CardBody', () => {
  it('shows the status, the kind and the Lark mark of a task', () => {
    render(<CardBody task={card({ is_legacy: 1 })} stores={stores} />)
    for (const text of ['Mới, chờ nhận', 'Mẫu store', 'Lark']) expect(screen.getByText(text)).toBeTruthy()
  })
})
