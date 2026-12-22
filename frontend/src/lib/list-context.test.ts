import { describe, expect, it } from 'vitest'
import { besideTask, mayStep, readListContext, taskPagePath, type ListContext } from './list-context'

const context: ListContext = { from: 'queue', back: '/design/queue?tab=active&page=2', names: ['A', 'B', 'C'], params: { open: 1 }, order: 'due asc', start: 50, total: 60 }

describe('readListContext', () => {
  it('gives back what a list sent', () => {
    expect(readListContext(context)).toEqual(context)
    expect(readListContext({ from: 'board', back: '/design/board?view=grid', names: ['A'] })).toEqual({ from: 'board', back: '/design/board?view=grid', names: ['A'] })
  })

  it.each([
    ['nothing', null],
    ['a text', 'queue'],
    ['a list it does not know', { ...context, from: 'mail' }],
    ['a way back out of the space', { ...context, back: 'https://example.test/' }],
    ['names that are not texts', { ...context, names: [1] }],
    ['no names', { ...context, names: undefined }],
  ])('is none for %s', (_what, state) => {
    expect(readListContext(state)).toBeNull()
  })
})

it('puts the name of a task in its address safely', () => {
  expect(taskPagePath('a/b?c')).toBe('/design/task/a%2Fb%3Fc')
})

describe('mayStep', () => {
  it('goes on past the page of a list that can be read again', () => {
    expect([mayStep(context, 'A', -1), mayStep(context, 'C', 1)]).toEqual([true, true])
    expect(mayStep({ ...context, start: 0 }, 'A', -1)).toBe(false)
    expect(mayStep({ ...context, total: 53 }, 'C', 1)).toBe(false)
  })

  it('stops at the ends of a list that cannot', () => {
    const board: ListContext = { from: 'board', back: '/design/board', names: ['A', 'B'] }
    expect([mayStep(board, 'A', -1), mayStep(board, 'A', 1), mayStep(board, 'B', 1), mayStep(board, 'X', 1)]).toEqual([false, true, false, false])
  })
})

describe('besideTask', () => {
  const old = ['A', 'B', 'C', 'D']
  it('goes by the name of the task while it is there', () => {
    expect(besideTask(['X', 'A', 'B', 'C'], old, 'B', 1)).toBe('C')
    expect(besideTask(['X', 'A', 'B', 'C'], old, 'A', -1)).toBe('X')
    expect(besideTask(['A', 'B'], old, 'B', 1)).toBeNull()
  })

  it('skips nobody when the task has left the list', () => {
    expect(besideTask(['A', 'B', 'C', 'E'], old, 'D', 1)).toBe('E')
    expect(besideTask(['B', 'C', 'D'], old, 'A', 1)).toBe('B')
    expect(besideTask(['A', 'C', 'D'], old, 'B', -1)).toBe('A')
    expect(besideTask(['X', 'B', 'C'], old, 'A', -1)).toBe('X')
  })

  it('cannot tell when nothing of the page is left', () => {
    expect(besideTask(['X', 'Y'], old, 'B', 1)).toBeUndefined()
    expect(besideTask(['X', 'Y'], old, 'Z', 1)).toBeUndefined()
  })
})
