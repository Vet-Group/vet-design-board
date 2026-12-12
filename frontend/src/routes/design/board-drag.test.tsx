// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { card } from '../../test-support/design-board-fixtures'
import { DragCard, renderDragPreview, type BoardDrag } from './board-drag'

function source(loaded: boolean) {
  const element = document.createElement('li')
  const picture = document.createElement('img')
  picture.src = 'https://thumb.example.test/cover.webp'
  picture.className = 'absolute inset-0 opacity-100'
  Object.defineProperty(picture, 'complete', { value: loaded })
  Object.defineProperty(picture, 'naturalWidth', { value: loaded ? 640 : 0 })
  element.append(picture)
  return element
}

describe('renderDragPreview', () => {
  it('draws a small tag of the card: its loaded picture and its SKU', () => {
    const container = document.createElement('div')
    renderDragPreview(container, card(), source(true))
    const tag = container.firstElementChild as HTMLElement
    expect(tag.className).toContain('shadow-raised')
    const picture = tag.querySelector('img') as HTMLImageElement
    expect(picture.getAttribute('src')).toBe('https://thumb.example.test/cover.webp')
    // Sized for the tag, not left at the card's full-size, faded-in classes.
    expect(picture.className).toBe('size-9 flex-none rounded-[6px] object-cover')
    expect(tag.textContent).toBe('MUG-ABC61')
  })

  it('leaves out a picture that has not loaded, and names a task without SKU in muted words', () => {
    const container = document.createElement('div')
    renderDragPreview(container, card({ sku: null }), source(false))
    expect(container.querySelector('img')).toBeNull()
    const label = container.querySelector('span') as HTMLElement
    expect(label.textContent).toBe('Chưa có SKU')
    expect(label.className).toContain('text-muted')
  })
})

describe('DragCard', () => {
  const idle = { dragging: null, over: null, stateOf: () => null, allows: () => false } as BoardDrag
  const li = (density: 'wide' | 'compact', drag = idle, cover: string | null = null) => {
    const { container } = render(
      <ul>
        <DragCard card={card({ cover })} drag={drag} density={density}>
          <span />
        </DragCard>
      </ul>,
    )
    return container.querySelector('li')!
  }

  it('lets the browser skip the layout of a card out of sight, with the height of its density', () => {
    expect(li('wide', idle, 'https://thumb.example.test/cover.webp').className).toContain('[contain-intrinsic-block-size:auto_330px]')
    expect(li('wide').className).toContain('[contain-intrinsic-block-size:auto_190px]')
    expect(li('compact').className).toContain('[contain-intrinsic-block-size:auto_150px]')
  })

  it('keeps the card being dragged laid out', () => {
    expect(li('wide', { ...idle, dragging: 'DT-0001' }).className).not.toContain('content-visibility')
  })
})
