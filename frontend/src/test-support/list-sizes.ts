/**
 * jsdom lays nothing out, and the grid draws only the rows in its window, which it reads from the size of its box
 * (`clientHeight`) and of each line (`offsetHeight`), as TanStack Virtual does. A test that looks at the rows of the
 * grid calls this first: the window is `VIEWPORT` high and each line `ROW` high. It returns what puts the sizes back.
 */
export const VIEWPORT = 600
export const ROW = 40

export function mockListSizes(): () => void {
  const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
  const clientHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => ROW })
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get: () => VIEWPORT })
  return () => {
    if (offsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight)
    if (clientHeight) Object.defineProperty(Element.prototype, 'clientHeight', clientHeight)
  }
}
