// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { card } from '../../test-support/design-board-fixtures'
import { CROSS_LANE, DragCard, DropColumn, renderDragPreview, useBoardDrag, type BoardDrag } from './board-drag'

type Source = { source: { data: Record<string, unknown> } }
const targets = vi.hoisted(() => [] as { canDrop: (args: Source) => boolean }[])
const monitors = vi.hoisted(() => [] as { onDragStart: (args: Source) => void; onDrop: (args: { location: { current: { dropTargets: unknown[] } } }) => void }[])
// What a drag reads of the task it holds: never answered here.
vi.mock('../../lib/design-board-api', async (original) => ({
  ...(await original<typeof import('../../lib/design-board-api')>()),
  useDesignTaskRead: () => ({ run: () => new Promise(() => {}), busy: false }),
  useClaimDesignTask: () => ({ run: vi.fn(), busy: false }),
  useUnclaimDesignTask: () => ({ run: vi.fn(), busy: false }),
  useResumeDesignTask: () => ({ run: vi.fn(), busy: false }),
  usePauseDesignTask: () => ({ run: vi.fn(), busy: false }),
}))
// The real adapter, with a note of each drop target a column registers.
vi.mock('@atlaskit/pragmatic-drag-and-drop/element/adapter', async (original) => {
  const real = await original<typeof import('@atlaskit/pragmatic-drag-and-drop/element/adapter')>()
  return {
    ...real,
    monitorForElements: (args: Parameters<typeof real.monitorForElements>[0]) => {
      monitors.push(args as unknown as (typeof monitors)[number])
      return real.monitorForElements(args)
    },
    dropTargetForElements: (args: Parameters<typeof real.dropTargetForElements>[0]) => {
      targets.push(args as unknown as (typeof targets)[number])
      return real.dropTargetForElements(args)
    },
  }
})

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
    expect(picture.className).toBe('size-9 flex-none rounded-md object-cover')
    expect(tag.textContent).toBe('MUG-ABC61')
  })

  it('leaves out a picture that has not loaded, and names a task without SKU in muted words', () => {
    const container = document.createElement('div')
    renderDragPreview(container, card({ sku: null }), source(false))
    expect(container.querySelector('img')).toBeNull()
    const label = container.querySelector('span') as HTMLElement
    expect(label.textContent).toBe('Chưa có SKU')
    expect(label.className).toContain('text-secondary')
  })
})

describe('DragCard', () => {
  const idle = { dragging: null, lane: null, over: null, stateOf: () => null, allows: () => false } as BoardDrag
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

describe('DropColumn in a lane', () => {
  const open = { allowed: true, reason: null, lead: null }
  const dragging = { dragging: 'DT-0001', lane: 'a@example.test', over: null, stateOf: () => open, allows: () => true } as unknown as BoardDrag
  const canDrop = (index: number, designer: string | null) => targets[index]!.canDrop({ source: { data: { designTaskCard: card({ designer }) } } })

  beforeEach(() => {
    targets.length = 0
  })

  it('takes a drop only from a card of its own lane, the unassigned lane from a card nobody holds', () => {
    render(
      <>
        <DropColumn status="in_progress" lane="a@example.test" drag={dragging} />
        <DropColumn status="in_progress" lane="b@example.test" drag={dragging} />
        <DropColumn status="in_progress" lane="" drag={dragging} />
      </>,
    )
    expect([0, 1, 2].map((index) => canDrop(index, 'a@example.test'))).toEqual([true, false, false])
    expect([0, 1, 2].map((index) => canDrop(index, null))).toEqual([false, false, true])
  })

  it('outlines only the cell of the lane the card is dragged in, and a column of no lane takes any card', () => {
    const { container } = render(
      <>
        <DropColumn status="in_progress" lane="a@example.test" drag={dragging} />
        <DropColumn status="in_progress" lane="b@example.test" drag={dragging} />
        <DropColumn status="in_progress" drag={dragging} />
      </>,
    )
    const [own, other, plain] = Array.from(container.querySelectorAll('section'))
    expect(own!.className).toContain('border-dashed')
    expect(other!.className).not.toContain('border-dashed')
    expect(other!.getAttribute('data-lane')).toBe('b@example.test')
    expect(plain!.hasAttribute('data-lane')).toBe(false)
    expect(canDrop(2, 'b@example.test')).toBe(true)
  })
})

describe('letting go of a card over a cell of another lane', () => {
  afterEach(cleanup)
  function Lanes({ onSay }: { onSay: (text: string) => void }) {
    const drag = useBoardDrag({ move: vi.fn(), onSay, onStep: vi.fn(), onDone: vi.fn() })
    return (
      <>
        <DropColumn status="in_progress" lane="a@example.test" drag={drag} data-testid="own" />
        <DropColumn status="in_progress" lane="b@example.test" drag={drag} data-testid="other" />
      </>
    )
  }
  const letGo = (testid: string, onSay: (text: string) => void) => {
    const view = render(<Lanes onSay={onSay} />)
    const monitor = monitors.at(-1)!
    act(() => monitor.onDragStart({ source: { data: { designTaskCard: card({ designer: 'a@example.test' }) } } }))
    fireEvent.dragEnter(view.getByTestId(testid))
    // Nothing takes the card: no drop target of the cell it is over.
    act(() => monitor.onDrop({ location: { current: { dropTargets: [] } } }))
  }

  it('says it drops only in its own lane, and where to change the person', () => {
    const onSay = vi.fn()
    letGo('other', onSay)
    expect(onSay).toHaveBeenCalledWith(CROSS_LANE)
    expect(CROSS_LANE).toBe('Thả thẻ trong làn của nó: nhận hay trả việc thì thẻ tự sang làn mới; muốn giao cho người khác thì dùng "Giao cho…".')
  })

  it('does not say it for a dragenter that came before the card was known', () => {
    const onSay = vi.fn()
    const view = render(<Lanes onSay={onSay} />)
    const monitor = monitors.at(-1)!
    fireEvent.dragEnter(view.getByTestId('own'))
    act(() => monitor.onDragStart({ source: { data: { designTaskCard: card({ designer: 'a@example.test' }) } } }))
    act(() => monitor.onDrop({ location: { current: { dropTargets: [] } } }))
    expect(onSay).not.toHaveBeenCalledWith(CROSS_LANE)
  })

  it('does not say it over a cell of its own lane', () => {
    const onSay = vi.fn()
    letGo('own', onSay)
    expect(onSay).not.toHaveBeenCalledWith(CROSS_LANE)
  })
})

