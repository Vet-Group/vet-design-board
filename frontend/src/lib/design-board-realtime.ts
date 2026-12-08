import { DEBOUNCE_MS, OPEN_RECORD_GAP_MS, useAnnouncement, useAnnouncementBridge, useLimitedRead } from '@/lib/realtime'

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

/** Calls `onChange` shortly after a design task moved anywhere: the board and the sheet read again, a burst once. */
export function useDesignTaskChanged(onChange: () => void): void {
  useAnnouncement(DESIGN_TASK, useLimitedRead(onChange, DEBOUNCE_MS, OPEN_RECORD_GAP_MS))
}
