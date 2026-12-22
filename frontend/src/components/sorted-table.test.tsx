// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { SortedTable } from './sorted-table'

afterEach(cleanup)

const frame = (sort: string) => (render(<SortedTable columns={['task', 'status', 'due']} sort={sort}>x</SortedTable>).container.firstElementChild as HTMLElement).className

it('tints the cells of the sorted column, whichever way it is sorted', () => {
  expect(frame('due asc')).toContain('[&_td:nth-child(3)]:bg-')
  expect(frame('status desc')).toContain('[&_td:nth-child(2)]:bg-')
  expect(frame('status desc')).not.toContain('nth-child(3)')
})

it('tints no cell for a sort that is no column of the table', () => {
  expect(frame('')).not.toContain('nth-child')
  expect(frame('name asc')).not.toContain('nth-child')
})
