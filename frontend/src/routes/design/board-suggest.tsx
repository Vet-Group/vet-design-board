import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { cn, Input } from '@vet/ui'

/**
 * A search box of the board that lists, under it, what its text finds while it has the focus (the server's
 * `suggest`, read once the text reached the address). Typing filters the board as before; a row picked with the mouse,
 * a tap or the arrow keys and Enter does what `onPick` says. Escape closes the list, and the next key opens it again.
 */
export function SuggestSearch<T>({
  value,
  onSearch,
  label,
  placeholder,
  rows,
  rowKey,
  renderRow,
  onPick,
  onFocusChange,
  keys,
  className,
}: {
  value: string
  onSearch: (text: string) => void
  /** Accessible name, e.g. "Tìm chủ đề". */
  label: string
  placeholder: string
  /** What the text in the address finds; the list stays shut while the box holds newer text. */
  rows: T[]
  rowKey: (row: T) => string
  renderRow: (row: T) => ReactNode
  onPick: (row: T) => void
  /** Told when the box gains or loses the focus: the rows are asked for only while it has it. */
  onFocusChange?: (focused: boolean) => void
  /** The key of the board that focuses the box, for `aria-keyshortcuts`. */
  keys?: string
  className?: string
}) {
  const [text, setText] = useState(value)
  const [seen, setSeen] = useState(value)
  const [focused, setFocused] = useState(false)
  const [shut, setShut] = useState(false)
  // No row is chosen until an arrow key chooses one: Enter alone keeps the search as typed.
  const [active, setActive] = useState(-1)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const listId = useId()
  // The address changed from outside (back button, a shared link, a pick): follow it. Typing does not trigger this.
  if (value !== seen) {
    setSeen(value)
    setText(value)
    setActive(-1)
  }
  // The address holds the trimmed text, so a trailing space still shows the rows of the text before it.
  const open = focused && !shut && text.trim() !== '' && text.trim() === value && rows.length > 0
  const current = Math.min(active, rows.length - 1)
  const change = (next: string) => {
    setText(next)
    setShut(false)
    setActive(-1)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      onSearch(next)
    }, 350)
  }
  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  // The box can go while a search waits: with its page (the address already names the next page: drop the search, or
  // it lands there), or with the phone's filter sheet closed by Escape or a tap outside (same page: send it).
  const latest = useRef({ onSearch, text })
  useEffect(() => {
    latest.current = { onSearch, text }
  })
  useEffect(() => {
    const page = window.location.pathname
    return () => {
      if (!timer.current) return
      clearTimeout(timer.current)
      if (window.location.pathname === page) latest.current.onSearch(latest.current.text)
    }
  }, [])
  // Leaving the box sends what was typed at once, so a tap elsewhere right after typing does not lose it.
  const flush = () => {
    if (!timer.current) return
    stop()
    onSearch(text)
  }
  const pick = (row: T) => {
    // A search still waiting to reach the address would replace the pick.
    stop()
    setShut(true)
    onPick(row)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      setShut(true)
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && rows.length > 0) {
      event.preventDefault()
      setShut(false)
      if (open) setActive((now) => (now < 0 ? (event.key === 'ArrowDown' ? 0 : rows.length - 1) : (now + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length))
    } else if (event.key === 'Enter' && open && current >= 0) {
      event.preventDefault()
      const row = rows[current]
      if (row !== undefined) pick(row)
    }
  }
  const optionId = (index: number) => `${listId}-${index}`
  return (
    <div className={cn('relative min-w-[220px] flex-1 mobile:min-w-0', className)}>
      <Input
        type="search"
        role="combobox"
        aria-label={label}
        aria-keyshortcuts={keys}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && current >= 0 ? optionId(current) : undefined}
        value={text}
        maxLength={80}
        placeholder={placeholder}
        className="px-3"
        onChange={(event) => change(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => {
          setFocused(true)
          onFocusChange?.(true)
        }}
        onBlur={() => {
          flush()
          setFocused(false)
          onFocusChange?.(false)
        }}
      />
      {/* Rendered only while open: the keys of the board keep quiet while any list box is on the page. */}
      {open ? (
        <ul id={listId} role="listbox" aria-label={label} className="animate-fade-in absolute inset-x-0 top-full z-40 mt-1 max-h-[320px] min-w-[280px] overflow-y-auto rounded-card border border-line bg-surface p-1 text-fg shadow-pop">
          {rows.map((row, index) => (
            <li
              key={rowKey(row)}
              id={optionId(index)}
              role="option"
              aria-selected={index === current}
              // Keeps the focus in the box, so its blur does not shut the list before the click lands.
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => pick(row)}
              className={cn('flex min-h-9 cursor-pointer items-center gap-2 rounded-control px-2.5 py-1.5 text-[13px] mobile:min-h-11', index === current && 'bg-selected')}
            >
              {renderRow(row)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
