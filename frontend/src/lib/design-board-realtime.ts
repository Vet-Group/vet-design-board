import { DEBOUNCE_MS, OPEN_RECORD_GAP_MS, useAnnouncement, useAnnouncementBridge, useLimitedRead } from '@vet/ui'

/**
 * Sent to the whole site after a design task moved (vet_design_board/design_task_notice.py), with the task's name only. Each
 * open board and sheet reads again through the API, which shows a person only the tasks of their stores.
 */
export const DESIGN_TASK = 'vet_design_task'

/** The one SDK listener of `DESIGN_TASK`; the design space renders it once, inside the socket's provider. */
export function DesignTaskBridge(): null {
  useAnnouncementBridge(DESIGN_TASK)
  return null
}

/**
 * Calls `onChange` shortly after a design task moved anywhere, a burst once and at most once per `gapMs`: the sheet of
 * one task every 10 s (a light read whose change its person waits for); the board, a heavy read every open tab repeats
 * at each move anywhere, passes `SCREEN_GAP_MS` (30 s). A person's own moves show at once without it.
 */
export function useDesignTaskChanged(onChange: () => void, gapMs: number = OPEN_RECORD_GAP_MS): void {
  useAnnouncement(DESIGN_TASK, useLimitedRead(onChange, DEBOUNCE_MS, gapMs))
}
