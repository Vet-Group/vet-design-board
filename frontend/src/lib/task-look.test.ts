import { describe, expect, it } from 'vitest'
import { card, options } from '../test-support/design-board-fixtures'
import { kindOf, taskTitle, WORK_STATUS, workStatusOf } from './task-look'

const stores = [...options().stores, { name: 'VET', internal: 1 as const }]

describe('workStatusOf', () => {
  it('reads an order task done with a fix asked of it as one sent back', () => {
    expect(workStatusOf(card({ work_type: 'order', status: 'done', fix_requested: 1 }))).toBe('returned')
    expect(workStatusOf(card({ work_type: 'order', status: 'done', fix_requested: 0 }))).toBe('done')
    expect(workStatusOf(card({ status: 'submitted' }))).toBe('submitted')
  })

  it('gives every status words and a tone of its own', () => {
    const looks = Object.values(WORK_STATUS)
    expect(new Set(looks.map((look) => look.label)).size).toBe(looks.length)
    expect(new Set(looks.map((look) => look.tone)).size).toBe(looks.length)
  })
})

describe('kindOf', () => {
  it('tells a design for a store of the company from one for a selling store', () => {
    expect(kindOf(card({ design_store: 'VET' }), stores)).toBe('internal')
    expect(kindOf(card({ design_store: 'E2EDS' }), stores)).toBe('templates')
    expect(kindOf(card({ design_store: 'UNKNOWN' }), stores)).toBe('templates')
  })

  it('names an order task and a video by their work, in any store', () => {
    expect(kindOf(card({ work_type: 'order', design_store: 'VET' }), stores)).toBe('order')
    expect(kindOf(card({ work_type: 'video', design_store: 'VET' }), stores)).toBe('video')
  })
})

describe('taskTitle', () => {
  it('is the theme, else the category, else the SKU', () => {
    expect(taskTitle(card({ theme: 'Mèo Noel' }))).toBe('Mèo Noel')
    expect(taskTitle(card({ theme: ' ' }))).toBe('Mug wrap')
    expect(taskTitle(card({ theme: null, category_name: null }))).toBe('MUG-ABC61')
    expect(taskTitle(card({ theme: null, category_name: null, sku: null }))).toBe('Chưa có SKU')
  })
})
