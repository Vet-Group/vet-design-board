import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/** Opens the combobox `name` inside `root` (the whole screen when it is null) and takes the option whose text starts with `option` (a string is read as plain text). */
export async function choose(root: HTMLElement | null, name: string, option: string | RegExp): Promise<void> {
  await userEvent.click((root ? within(root) : screen).getByRole('combobox', { name }))
  const list = await screen.findByRole('listbox')
  const wanted = typeof option === 'string' ? new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) : option
  await userEvent.click(within(list).getByRole('option', { name: wanted }))
}

/** The names of the options the combobox `name` lists when it opens; it is closed again. */
export async function listed(root: HTMLElement | null, name: string): Promise<string[]> {
  await userEvent.click((root ? within(root) : screen).getByRole('combobox', { name }))
  const list = await screen.findByRole('listbox')
  const names = within(list).getAllByRole('option').map((option) => option.textContent ?? '')
  await userEvent.keyboard('{Escape}')
  return names
}
