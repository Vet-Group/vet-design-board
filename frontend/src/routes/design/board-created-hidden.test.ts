import { describe, expect, it } from 'vitest'
import type { CreateArgs } from '../../lib/design-board-api'
import { hiddenByFilters } from './board-created-hidden'

const TODAY = '2026-12-13'
const args: CreateArgs = { work_type: 'design', design_store: 'S1', category: 'CAT-MUG', personalized: 0, quantity: 1, theme: 'Cats and dogs', priority: 0 }
const hidden = (filters: Parameters<typeof hiddenByFilters>[0], given: Partial<CreateArgs> = {}, list = false, sku = 'MUG-ABC70', internalStore?: 0 | 1) =>
  hiddenByFilters(filters, { ...args, ...given }, sku, TODAY, list, 'me@example.test', internalStore)

describe('hiddenByFilters', () => {
  it('hides nothing without filters or with filters the task meets', () => {
    expect(hidden({})).toBe(false)
    expect(hidden({ design_store: 'S1', work_type: 'design', category: 'CAT-MUG', mine: 1, priority: 1 }, { priority: 2 })).toBe(false)
    expect(hidden({ q: 'mug-', theme: 'DOGS', from: '2026-12-01', to: TODAY, legacy: 0 })).toBe(false)
    expect(hidden({ status: 'todo' }, {}, true)).toBe(false)
  })

  it('hides a task another store, kind of work or design type holds', () => {
    expect(hidden({ design_store: 'S2' })).toBe(true)
    expect(hidden({ work_type: 'video' })).toBe(true)
    expect(hidden({ category: 'CAT-TEE' })).toBe(true)
  })

  it('hides a task of another designer, or with none when a designer is asked for, and one with a designer when none is', () => {
    expect(hidden({ designer: 'a@example.test' })).toBe(true)
    expect(hidden({ designer: 'a@example.test' }, { designer: 'b@example.test' })).toBe(true)
    expect(hidden({ designer: 'a@example.test' }, { designer: 'a@example.test' })).toBe(false)
    expect(hidden({ unassigned: 1 })).toBe(false)
    expect(hidden({ unassigned: 1 }, { designer: 'a@example.test' })).toBe(true)
    // The queue is the tasks given to the person: a task given to someone else is surely out of it; one with no designer named may be given to them by the server.
    expect(hidden({ assigned: 'me', open: 1 })).toBe(false)
    expect(hidden({ assigned: 'me', open: 1 }, { designer: 'a@example.test' })).toBe(true)
    expect(hidden({ assigned: 'me', open: 1 }, { designer: 'me@example.test' })).toBe(false)
  })

  it('hides a task from a screen of another work type, and from every range of approval days, which a new task is not in', () => {
    expect(hidden({ scope: 'templates' })).toBe(false)
    expect(hidden({ scope: 'internal' })).toBe(false)
    expect(hidden({ scope: 'video' })).toBe(true)
    expect(hidden({ scope: 'video' }, { work_type: 'video' })).toBe(false)
    expect(hidden({ scope: 'templates' }, { work_type: 'video' })).toBe(true)
    // Nobody makes an order task here.
    expect(hidden({ scope: 'order' })).toBe(true)
    // The store the task is made in: the company's own is not on the templates screen, nor another on the internal one; an unknown store hides nothing for sure.
    expect(hidden({ scope: 'templates' }, {}, false, 'MUG-ABC70', 1)).toBe(true)
    expect(hidden({ scope: 'templates' }, {}, false, 'MUG-ABC70', 0)).toBe(false)
    expect(hidden({ scope: 'internal' }, {}, false, 'MUG-ABC70', 0)).toBe(true)
    expect(hidden({ scope: 'internal' }, {}, false, 'MUG-ABC70', 1)).toBe(false)
    expect(hidden({ scope: 'internal' })).toBe(false)
    expect(hidden({ done_from: '2026-12-01' })).toBe(true)
    expect(hidden({ done_to: TODAY })).toBe(true)
  })

  it('hides a task from a view that keeps only the tasks with a picture, which a new one has not', () => {
    expect(hidden({ cover: 1 })).toBe(true)
    expect(hidden({})).toBe(false)
  })

  it('hides a task a status other than the new one asks for, in the list only', () => {
    expect(hidden({ status: 'submitted' }, {}, true)).toBe(true)
    expect(hidden({ status: 'submitted' }, {}, false)).toBe(false)
  })

  it('hides a task below the priority asked for, one without the deadline of a day filter and a Lark-only view', () => {
    expect(hidden({ priority: 1 })).toBe(true)
    expect(hidden({ priority: 2 }, { priority: 1 })).toBe(true)
    expect(hidden({ due: 'week' })).toBe(true)
    expect(hidden({ due: 'week' }, { deadline: '2026-12-14 17:00:00' })).toBe(false)
    expect(hidden({ legacy: 1 })).toBe(true)
  })

  it('hides a task whose SKU or theme the search does not contain, and a day out of the range it was asked for', () => {
    expect(hidden({ q: 'TEE' })).toBe(true)
    expect(hidden({ theme: 'bird' })).toBe(true)
    expect(hidden({ theme: 'bird' }, { theme: undefined })).toBe(true)
    expect(hidden({ from: '2026-12-14' })).toBe(true)
    expect(hidden({ to: '2026-12-12' })).toBe(true)
  })

  it('reads the theme and the SKU as the server does: without case, marks or the spacing of words', () => {
    const cat = { theme: 'M\u00e8o con \u0110en' } // "Mèo con Đen"
    expect(hidden({ theme: 'meo' }, cat)).toBe(false)
    expect(hidden({ theme: 'M\u00c8O' }, cat)).toBe(false)
    expect(hidden({ theme: 'den' }, cat)).toBe(false)
    expect(hidden({ theme: 'm\u00e8o con' }, { theme: 'meo con' })).toBe(false)
    expect(hidden({ theme: 'me\u0300o' }, cat)).toBe(false) // typed with a combining mark (NFD)
    expect(hidden({ theme: 'm\u00e8o' }, { theme: 'Me\u0300o con' })).toBe(false) // saved as NFD, typed as NFC
    expect(hidden({ theme: '  meo   con ' }, { theme: 'M\u00e8o  con' })).toBe(false)
    expect(hidden({ theme: '\uff2d\u00e8o' }, cat)).toBe(false) // full-width M
    expect(hidden({ theme: 'me\u00ado' }, { theme: 'meo' })).toBe(false) // a soft hyphen
    expect(hidden({ theme: 'ch\u00f3' }, cat)).toBe(true)
    expect(hidden({ q: '\u00e8o' }, {}, false, 'EO-123')).toBe(false)
    expect(hidden({ q: 'mug' }, {}, false, 'MUG-ABC70')).toBe(false)
    expect(hidden({ q: 'tee' }, {}, false, 'MUG-ABC70')).toBe(true)
  })

  it('leaves what it cannot tell to the screen: the product of a design task and the free filter', () => {
    expect(hidden({ product: 'TEE' })).toBe(false)
    expect(hidden({ product: 'TEE' }, { work_type: 'video', product: 'TEE' })).toBe(false)
    expect(hidden({ product: 'TEE' }, { work_type: 'video', product: 'MUG' })).toBe(true)
    expect(hidden({ cond: { match: 'all', rows: [] } })).toBe(false)
  })
})
