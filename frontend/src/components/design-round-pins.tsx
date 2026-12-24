import { useEffect, useRef, useState } from 'react'
import type { UiError } from '@vet/ui'
import { useAddDesignPin, useRemoveDesignPin } from '../lib/design-board-api'
import type { DesignPin, DesignTaskRound } from '../types/design-board'
import { roundPictures } from './design-round-images'
import { PICTURE } from './design-task-lark-files'

/** The most the server takes for the note of a pin (`design_pins.MAX_NOTE`). */
export const MAX_NOTE = 500

/** A pin placed and not saved: the server takes one with its words only. */
export interface PinDraft {
  url: string
  x: number
  y: number
  /** Its words come next; before that the arrow keys move it. */
  writing: boolean
}

/** The pins of the version that waits for the reader's decision, and what the reader does with them. */
export interface Pinning {
  /** Those of the server, with what was just saved or removed. */
  pins: readonly DesignPin[]
  draft: PinDraft | null
  words: string
  write: (words: string) => void
  /** Puts the new pin there. One with its words written is saved first. */
  place: (draft: PinDraft) => void
  /** Moves the new pin by a part of the picture. */
  shift: (x: number, y: number) => void
  /** Goes on to the words of the new pin. */
  open: () => void
  drop: () => void
  /** Other words for a pin of the reader's own; false when they were not taken. */
  reword: (pin: DesignPin, words: string) => Promise<boolean>
  remove: (pin: DesignPin) => void
  /** Saves what is written, after all that is on its way: the pins there are then, or null when some could not be saved. */
  finish: () => Promise<readonly DesignPin[] | null>
  busy: boolean
  /** Why the new pin was not saved. */
  refused: string | null
}

/** A place on the picture from 0 to 1, to the 4 places the server keeps (repeated arrow steps add float noise). */
const clamp = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000

const NEEDS_WORDS = 'Ghi chỗ này cần sửa gì, hoặc bấm Xoá.'

/**
 * Pins are saved one at a time as they are written (`design_pins`), apart from the decision. What the server took shows at
 * once; the next read of the task brings the same pins, by name.
 */
export function usePinning({ task, round, onChanged, onRefused }: { task: string; round: DesignTaskRound | undefined; onChanged: () => void; onRefused: (words: string) => void }): Pinning {
  const add = useAddDesignPin()
  const take = useRemoveDesignPin()
  const [draft, setDraft] = useState<PinDraft | null>(null)
  const [words, setWords] = useState('')
  const [refused, setRefused] = useState<string | null>(null)
  const [local, setLocal] = useState<{ added: readonly DesignPin[]; gone: readonly string[] }>({ added: [], gone: [] })
  const [running, setRunning] = useState(0)
  const known = round?.pins ?? []
  const pins = [...known, ...local.added.filter((pin) => !known.some((entry) => entry.name === pin.name))].filter((pin) => !local.gone.includes(pin.name))
  // What the calls on their way work with: they outlast the render they were made in.
  const now = useRef({ pins, draft, words, round })
  useEffect(() => {
    now.current = { pins, draft, words, round }
  })
  const line = useRef<Promise<boolean>>(Promise.resolve(true))
  /** One call after another, so a pin is never taken away before it is there. */
  const queue = (work: () => Promise<boolean>): Promise<boolean> => {
    setRunning((count) => count + 1)
    const next = line.current.then(work).finally(() => setRunning((count) => count - 1))
    line.current = next
    return next
  }
  const save = async (spot: Omit<PinDraft, 'writing'>, note: string): Promise<void> => {
    const name = await add.run({ task, round_no: now.current.round!.round_no, file_url: spot.url, x: spot.x, y: spot.y, note })
    const pin: DesignPin = { name, file_url: spot.url, x: spot.x, y: spot.y, note, author: '', author_name: null, creation: '', mine: 1 }
    now.current.pins = [...now.current.pins, pin]
    setLocal((last) => ({ ...last, added: [...last.added, pin] }))
  }
  const erase = async (pin: DesignPin): Promise<void> => {
    await take.run({ task, pin: pin.name })
    now.current.pins = now.current.pins.filter((entry) => entry.name !== pin.name)
    setLocal((last) => ({ ...last, gone: [...last.gone, pin.name] }))
  }
  const saveDraft = () =>
    queue(async () => {
      const { draft: spot, words: written } = now.current
      if (!spot) return true
      const note = written.trim()
      if (!note) {
        setRefused(NEEDS_WORDS)
        return false
      }
      try {
        await save(spot, note)
      } catch (error) {
        setRefused((error as UiError).detail || (error as UiError).title)
        return false
      }
      now.current = { ...now.current, draft: null, words: '' }
      setDraft(null)
      setWords('')
      onChanged()
      return true
    })
  const drop = () => {
    now.current = { ...now.current, draft: null, words: '' }
    setDraft(null)
    setWords('')
    setRefused(null)
  }
  return {
    pins,
    draft,
    words,
    write: (written) => {
      now.current.words = written
      setWords(written)
      setRefused(null)
    },
    place: (spot) =>
      void (async () => {
        const next = { ...spot, x: clamp(spot.x), y: clamp(spot.y) }
        // With nothing written yet the click only says another place.
        if (now.current.draft && now.current.words.trim() && !(await saveDraft())) return
        setRefused(null)
        now.current.draft = next
        setDraft(next)
      })(),
    shift: (x, y) => setDraft((spot) => (spot ? { ...spot, x: clamp(spot.x + x), y: clamp(spot.y + y) } : spot)),
    open: () => setDraft((spot) => (spot ? { ...spot, writing: true } : spot)),
    drop,
    reword: (pin, written) =>
      queue(async () => {
        try {
          // The server keeps the words of a pin as they are: the new one stands before the old one goes.
          await save({ url: pin.file_url, x: pin.x, y: pin.y }, written.trim())
          await erase(pin)
        } catch (error) {
          onRefused((error as UiError).detail || (error as UiError).title)
          onChanged()
          return false
        }
        onChanged()
        return true
      }),
    remove: (pin) =>
      void queue(async () => {
        try {
          await erase(pin)
        } catch (error) {
          onRefused((error as UiError).detail || (error as UiError).title)
          return false
        }
        onChanged()
        return true
      }),
    finish: async () => {
      // What failed before the person came to this stands there already; what fails now stops it.
      const kept = running === 0 || (await line.current)
      return kept && (!now.current.draft || (await saveDraft())) ? now.current.pins : null
    },
    busy: running > 0,
    refused,
  }
}

/** The id of the line of a pin, which its number on the picture goes to. */
export const pinItemId = (round: DesignTaskRound, pin: DesignPin): string => `pin-${round.round_no}-${pin.name}`

/** The images of `round` that take pins, each with its number among the round's files (the number the large view shows). */
function pinnable(round: DesignTaskRound) {
  return roundPictures(round)
    .map((picture, index) => ({ ...picture, k: index + 1 }))
    .filter((picture) => PICTURE.test(picture.url))
}

/**
 * Where a pin of `round` is, for its line: "ảnh k" when the round has several images, "Ảnh đã gỡ" when the designer took
 * its image out of the round ("Sửa kết quả"; the pin stays), nothing for the one image of the round.
 */
export function pinPlace(round: DesignTaskRound): (pin: DesignPin) => string | null {
  const pictures = pinnable(round)
  return (pin) => {
    const k = pictures.find((picture) => picture.url === pin.file_url)?.k
    return k === undefined ? 'Ảnh đã gỡ' : pictures.length > 1 ? `ảnh ${k}` : null
  }
}

/** The latest round before round `before` that has pins: the one whose notes the next hand-in answers. */
export function pinnedRound(rounds: readonly DesignTaskRound[], before: number): DesignTaskRound | undefined {
  return rounds.filter((round) => round.round_no < before && round.pins?.length).at(-1)
}
