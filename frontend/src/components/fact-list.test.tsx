// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { FactList } from './fact-list'

afterEach(cleanup)

it('puts each value beside its label and leaves out a null row', () => {
  const { container } = render(<FactList rows={[['Store', 'Store Mẫu A'], null, ['Hạn', <b key="due">21/12 17:00</b>]]} />)
  expect(screen.getByText('Store').parentElement?.textContent).toBe('StoreStore Mẫu A')
  expect(screen.getByText('21/12 17:00').tagName).toBe('B')
  expect(container.querySelectorAll('[data-tone]')).toHaveLength(2)
})
