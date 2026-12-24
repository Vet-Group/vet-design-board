import { useContext, useEffect, useRef } from 'react'
import { FrappeContext, type FrappeConfig } from 'frappe-react-sdk'
import { DEBOUNCE_MS, OPEN_RECORD_GAP_MS, useAnnouncement, useAnnouncementBridge, useLimitedRead } from '@vet/ui'
import { useLateAnswered } from './late-send'

/**
 * Sent to the whole site after a design task moved (vet_design_board/design_task_notice.py), with the task's name only. Each
 * open board and sheet reads again through the API, which shows a person only the tasks of their stores.
 */
export const DESIGN_TASK = 'vet_design_task'

/** The one SDK listener of `DESIGN_TASK`; the design space renders it once, inside the socket's provider. */
export function DesignTaskBridge(): null {
  useAnnouncementBridge(DESIGN_TASK)
  const socket = (useContext(FrappeContext) as FrappeConfig | null)?.socket
  useEffect(() => {
    // Beside the SDK's listener, which hands the event on: the moved task's name, for each board listening
    // (`useDesignTaskMoves`). The board reads after a pause, so the name is noted before it is asked for.
    const note = (data?: { task?: unknown }) => {
      const task = data?.task
      if (typeof task === 'string') unread.forEach((names) => names.add(task))
    }
    // A socket that dropped and came back missed what was announced meanwhile: each board reads everything.
    const missed = () => unread.forEach((names) => names.add(MISSED))
    socket?.on(DESIGN_TASK, note)
    socket?.io.on('reconnect', missed)
    return () => {
      socket?.off(DESIGN_TASK, note)
      socket?.io.off('reconnect', missed)
    }
  }, [socket])
  return null
}

/** For each board listening, the tasks it heard move and has not read yet; `MISSED` once some went unheard. */
const unread = new Set<Set<string>>()
// No task is named with an empty string.
const MISSED = ''

/**
 * Calls `onChange` shortly after a design task moved anywhere, a burst once and at most once per `gapMs`: the sheet of
 * one task every 10 s (a light read whose change its person waits for); the board, a heavy read every open tab repeats
 * at each move anywhere, passes `SCREEN_GAP_MS` (30 s). A person's own moves show at once without it,
 * one sent late (`late-send`) as soon as it is answered.
 */
export function useDesignTaskChanged(onChange: () => void, gapMs: number = OPEN_RECORD_GAP_MS): void {
  useAnnouncement(DESIGN_TASK, useLimitedRead(onChange, DEBOUNCE_MS, gapMs))
  useLateAnswered(() => onChange())
}

/**
 * Like `useDesignTaskChanged`, with the names of the tasks that moved since the last call: the board reads only their
 * cards. Null when it heard of a change without a name, or the socket came back after missing some: read everything.
 */
export function useDesignTaskMoves(onMoves: (names: string[] | null) => void, gapMs: number = OPEN_RECORD_GAP_MS): void {
  const names = useRef(new Set<string>())
  useEffect(() => {
    const mine = names.current
    unread.add(mine)
    return () => {
      unread.delete(mine)
    }
  }, [])
  const read = () => {
    const heard = [...names.current]
    names.current.clear()
    onMoves(heard.length && !heard.includes(MISSED) ? heard : null)
  }
  useAnnouncement(DESIGN_TASK, useLimitedRead(read, DEBOUNCE_MS, gapMs))
  useLateAnswered(onMoves)
}
