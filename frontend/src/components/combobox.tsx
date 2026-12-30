import { Check, ChevronDown, Search } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { cn, controlClass, Popover, PopoverContent, PopoverTrigger } from '@vet/ui'

/** One choice of a `Combobox`: the value it gives, the line people read, and what helps to tell it from the others. */
export interface ComboOption {
  value: string
  label: string
  /** A quieter line after the label; it is searched too. */
  detail?: string
  /** A dot, an avatar or an icon before the label. */
  leading?: ReactNode
  /** The heading it is listed under; options of one heading are listed together, in the order the headings first appear. */
  group?: string
}

/** Lower case without accents, and `đ` as `d`, so "dong" finds "Đồng" and "ao" finds "Áo". One character in, one out. */
const fold = (text: string): string => Array.from(text, (char) => char.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/giu, 'd').toLowerCase()).join('')

/** The options whose label or detail holds every word of `query`, accents and case ignored, each heading's options together. */
export function filterOptions(options: ComboOption[], query: string): ComboOption[] {
  const words = fold(query).split(/\s+/u).filter(Boolean)
  const found = options.filter((option) => {
    const text = fold(`${option.label} ${option.detail ?? ''}`)
    return words.every((word) => text.includes(word))
  })
  return [...new Set(found.map((option) => option.group ?? ''))].flatMap((group) => found.filter((option) => (option.group ?? '') === group))
}

/** `text` with the part that `query` matched marked; the text itself when the match does not run on whole characters. */
function Marked({ text, query }: { text: string; query: string }) {
  const word = fold(query.trim().split(/\s+/u)[0] ?? '')
  const folded = fold(text)
  const at = word ? folded.indexOf(word) : -1
  if (at < 0 || folded.length !== text.length) return <>{text}</>
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-[3px] bg-accent-soft text-inherit">{text.slice(at, at + word.length)}</mark>
      {text.slice(at + word.length)}
    </>
  )
}

/** A field label with its help or error, for a control that is not an input (a `Field` only names its own inputs). */
export function PickerField({
  label,
  hint,
  error,
  className,
  group = false,
  children,
}: {
  label: ReactNode
  hint?: ReactNode
  error?: ReactNode
  className?: string
  /** The control is a group (radio buttons): the label is a plain line the group is named by, not a `label` of one control. */
  group?: boolean
  children: (aria: { id: string; 'aria-labelledby': string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode
}) {
  const id = useId()
  const note = error || hint ? `${id}-note` : undefined
  return (
    <div className={cn('flex min-w-0 flex-col gap-1 text-[13px]', className)}>
      {group ? (
        <span id={`${id}-label`} className="font-medium">
          {label}
        </span>
      ) : (
        <label id={`${id}-label`} htmlFor={id} className="font-medium">
          {label}
        </label>
      )}
      {children({ id, 'aria-labelledby': `${id}-label`, 'aria-describedby': note, 'aria-invalid': error ? true : undefined })}
      {error ? (
        <span id={note} className="text-[12.5px] text-danger-strong">
          {error}
        </span>
      ) : null}
      {!error && hint ? (
        <span id={note} className="text-[12.5px] text-muted">
          {hint}
        </span>
      ) : null}
    </div>
  )
}

export interface ComboboxProps {
  options: ComboOption[]
  value: string
  onChange: (value: string) => void
  /** What the button says while nothing is chosen. */
  placeholder?: string
  /** What the list says when nothing matches what was typed. */
  emptyText?: string
  disabled?: boolean
  className?: string
  /** The classes of the box round the button, for its width in a row (the button fills it). */
  boxClassName?: string
  id?: string
  'aria-label'?: string
  'aria-labelledby'?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
  'aria-required'?: boolean
  /** Opens the list as it mounts, as an editor of a grid cell does. */
  defaultOpen?: boolean
  /** Told each time the list opens or closes. */
  onOpenChange?: (open: boolean) => void
}

/** A touch screen: opening the list must not raise the keyboard over it. */
const touchOnly = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches

/**
 * One choice out of many, found by typing: a button (the combobox) that opens a popover holding a search box and the
 * listbox under it. Type to narrow the list (accents and case do not matter), Arrow keys, Home and End move over it,
 * Enter takes the marked option, Escape closes. Typing on the closed button opens it with those letters. The list scrolls
 * inside the popover and keeps the marked option in view.
 */
export function Combobox({
  options,
  value,
  onChange,
  placeholder = 'Chọn',
  emptyText = 'Không có kết quả.',
  disabled = false,
  className,
  boxClassName,
  defaultOpen = false,
  onOpenChange,
  ...aria
}: ComboboxProps) {
  const [open, setOpenState] = useState(defaultOpen)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(() => (defaultOpen ? Math.max(0, filterOptions(options, '').findIndex((option) => option.value === value)) : 0))
  const list = useId()
  const input = useRef<HTMLInputElement>(null)
  const shown = useMemo(() => filterOptions(options, query), [options, query])
  const setOpen = (next: boolean) => {
    setOpenState(next)
    onOpenChange?.(next)
  }
  const selected = options.find((option) => option.value === value)
  const activeId = shown[active] ? `${list}-${active}` : undefined

  useEffect(() => {
    if (open && activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  }, [open, activeId])

  const show = (seed: string) => {
    setQuery(seed)
    setActive(Math.max(0, filterOptions(options, seed).findIndex((option) => option.value === value && !seed)))
    setOpen(true)
  }
  const take = (option: ComboOption) => {
    if (option.value !== value) onChange(option.value)
    setOpen(false)
  }
  const move = (to: number) => setActive(shown.length ? (to + shown.length) % shown.length : 0)

  const onButtonKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      // Open on a touch screen the search box was not focused: the arrow keys of a keyboard take the focus into the list.
      if (open) input.current?.focus()
      else show('')
    } else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      show(event.key)
    }
  }
  const onInputKey = (event: KeyboardEvent<HTMLInputElement>) => {
    // A key that picks a candidate of an input method (Vietnamese Telex, Chinese, Japanese) is not a command of the list.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    const key = event.key
    if (key === 'ArrowDown' || key === 'ArrowUp') move(active + (key === 'ArrowDown' ? 1 : -1))
    else if (key === 'Home') setActive(0)
    else if (key === 'End') setActive(Math.max(0, shown.length - 1))
    else if (key === 'Enter') {
      const option = shown[active]
      if (option) take(option)
    } else return
    event.preventDefault()
  }

  const sections: { heading: string; items: { option: ComboOption; index: number }[] }[] = []
  shown.forEach((option, index) => {
    const heading = option.group ?? ''
    if (sections.at(-1)?.heading !== heading) sections.push({ heading, items: [] })
    sections.at(-1)?.items.push({ option, index })
  })
  return (
    <Popover open={open} onOpenChange={(next) => (next ? show('') : setOpen(false))}>
      <div className={cn('relative min-w-0', boxClassName)}>
        <PopoverTrigger asChild>
          <button
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            aria-controls={open && shown.length ? list : undefined}
            aria-expanded={open}
            disabled={disabled}
            onKeyDown={onButtonKey}
            className={cn(controlClass, 'flex h-9 cursor-pointer items-center gap-2 text-left mobile:h-11', 'pr-8', className)}
            {...aria}
          >
            {selected ? (
              <>
                {selected.leading}
                <span className="min-w-0 truncate">{selected.label}</span>
                {selected.detail ? <span className="min-w-0 shrink-[2] truncate text-[12.5px] text-muted">{selected.detail}</span> : null}
              </>
            ) : (
              <span className="truncate text-muted">{placeholder}</span>
            )}
            <ChevronDown aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          </button>
        </PopoverTrigger>
      </div>
      <PopoverContent
        // The listbox is the popup of the combobox; the wrapper is not a dialog of its own.
        role="presentation"
        className="w-[var(--radix-popover-trigger-width)] min-w-[260px] overflow-hidden"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (!touchOnly()) input.current?.focus()
        }}
      >
        <div className="relative border-b border-divider p-1.5">
          <Search aria-hidden className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-expanded
            aria-autocomplete="list"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
            }}
            onKeyDown={onInputKey}
            aria-labelledby={aria['aria-labelledby']}
            aria-label={aria['aria-labelledby'] ? undefined : (aria['aria-label'] ?? 'Tìm')}
            aria-controls={shown.length ? list : undefined}
            aria-activedescendant={activeId}
            autoComplete="off"
            spellCheck={false}
            placeholder="Gõ để tìm"
            className="h-8 w-full rounded-control bg-app pl-8 pr-2 text-[13.5px] text-fg placeholder:text-muted focus-visible:outline-fg mobile:h-10 mobile:text-base"
          />
        </div>
        {shown.length ? (
          <div
            role="listbox"
            id={list}
            aria-label={aria['aria-label']}
            aria-labelledby={aria['aria-labelledby']}
            // A dialog behind the popover stops the wheel and the touch on anything outside it, which would freeze this list.
            onWheel={(event) => event.stopPropagation()}
            onTouchMove={(event) => event.stopPropagation()}
            className="max-h-[min(18rem,50dvh)] overflow-y-auto overscroll-contain p-1"
          >
            {sections.map(({ heading, items }) => (
              <div key={heading} role={heading ? 'group' : 'presentation'} aria-label={heading || undefined}>
                {heading ? (
                  <div aria-hidden className="px-2 pb-1 pt-2 text-[11.5px] font-semibold uppercase tracking-wide text-muted">
                    {heading}
                  </div>
                ) : null}
                {items.map(({ option, index }) => (
                  <div
                    key={option.value}
                    role="option"
                    id={`${list}-${index}`}
                    aria-selected={option.value === value}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseMove={() => (index === active ? undefined : setActive(index))}
                    onClick={() => take(option)}
                    className={cn(
                      'flex min-h-9 cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-[13.5px] mobile:min-h-11',
                      index === active && 'bg-selected',
                    )}
                  >
                    {option.leading}
                    <span className="min-w-0 flex-1">
                      <span className={cn('block [overflow-wrap:anywhere]', option.value === value && 'font-semibold')}>
                        <Marked text={option.label} query={query} />
                      </span>
                      {option.detail ? (
                        <span className="block text-[12.5px] text-muted [overflow-wrap:anywhere]">
                          <Marked text={option.detail} query={query} />
                        </span>
                      ) : null}
                    </span>
                    {option.value === value ? <Check aria-hidden className="size-4 shrink-0 text-fg" /> : null}
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <p role="status" className="m-0 px-3 py-4 text-center text-[13px] text-muted">
            {emptyText}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
