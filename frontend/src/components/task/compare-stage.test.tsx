// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isDrawn, OverlayStage, pinMarks, SideFrame, type Source } from './compare-stage'
import { round } from '../../test-support/design-board-fixtures'
import type { DesignPin } from '../../types/design-board'

afterEach(cleanup)

const picture = (url: string, label: string) => ({ url, label })
const pin = (name: string, file_url: string, extra: Partial<DesignPin> = {}) => ({ name, file_url, x: 0.25, y: 0.75, note: `Ý ${name}`, creation: '2026-12-02 10:00:00', ...extra }) as DesignPin

describe('the two pictures laid over one another', () => {
  const layer = () => screen.getByTestId('before-layer').style.clipPath
  const slider = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Kéo để so' })

  it('cuts the one before where the slider stands, half to start', () => {
    render(<OverlayStage before={picture('/a.png', 'A')} after={picture('/b.png', 'B')} beforeNote="Mẫu đang bán" />)
    expect(layer()).toBe('inset(0 50% 0 0)')
    fireEvent.change(slider(), { target: { value: '80' } })
    expect(layer()).toBe('inset(0 20% 0 0)')
    expect(slider().getAttribute('aria-valuetext')).toBe('Trước 80%, Sau 20%')
    expect(screen.getByText('Trước, Mẫu đang bán')).toBeTruthy()
  })

  it('moves by five with an arrow, and stops at the ends', () => {
    render(<OverlayStage before={picture('/a.png', 'A')} after={picture('/b.png', 'B')} beforeNote="" />)
    fireEvent.keyDown(slider(), { key: 'ArrowRight' })
    expect(slider().value).toBe('55')
    fireEvent.keyDown(slider(), { key: 'ArrowLeft' })
    fireEvent.keyDown(slider(), { key: 'ArrowLeft' })
    expect(slider().value).toBe('45')
    for (let at = 0; at < 12; at++) fireEvent.keyDown(slider(), { key: 'ArrowLeft' })
    expect(slider().value).toBe('0')
  })
})

describe('one side', () => {
  const pictures = [picture('/r1.png', 'Ảnh 1'), picture('/r2.png', 'Ảnh 2')]
  const pinned = round({ pins: [pin('P1', '/r1.png'), pin('P2', '/r2.png'), pin('P3', '/r1.png', { resolved_at: '2026-12-03 10:00:00' })] as never })
  const source: Source = { key: 'v1', label: 'V1', note: '', pictures, round: pinned }

  it('numbers the pins of the picture shown by their place in the round, each on its spot', async () => {
    const onPin = vi.fn()
    const marks = pinMarks(pinned, pictures[0])
    expect(marks.map(({ pin: { name }, n }) => [name, n])).toEqual([['P1', 1], ['P3', 3]])
    render(<SideFrame source={source} picture={pictures[0]} marks={marks} active={null} onActive={() => undefined} onPin={onPin} onLarge={() => undefined} />)
    const first = screen.getByRole('button', { name: 'Ghim 1: Ý P1' })
    expect([first.style.left, first.style.top]).toEqual(['25%', '75%'])
    await userEvent.click(first)
    expect(onPin).toHaveBeenCalledWith(marks[0])
  })

  it('names a file the browser does not draw, plays a video, and says where a version sent as a link is', () => {
    const frame = (shown: Source, at?: Source['pictures'][number]) => <SideFrame source={shown} picture={at} marks={[]} active={null} onActive={() => undefined} onPin={() => undefined} onLarge={() => undefined} />
    const pdf = { url: '/files/in.pdf', label: 'File in', name: 'in.pdf' }
    expect([isDrawn(pdf), isDrawn(pictures[0]!)]).toEqual([false, true])
    const view = render(frame(source, pdf))
    expect(screen.getByText('in.pdf')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Xem lớn/ })).toBeNull()
    view.rerender(frame(source, { url: '/files/clip.mp4', label: 'Clip', name: 'clip.mp4' }))
    expect(document.querySelector('video')?.getAttribute('aria-label')).toBe('Clip')
    view.rerender(frame({ ...source, pictures: [], round: round({ result_links: 'https://a.test/1' }) }))
    expect(screen.getByText('Bản này gửi bằng link, xem bên dưới.')).toBeTruthy()
  })
})
