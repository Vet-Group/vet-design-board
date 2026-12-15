import { useMutation, useQuery, type Mutation, type Query } from '@vet/ui'
import type { DesignRequestReason, DesignRequestStatus, DesignRequestWork } from '../types/design-request'

/** Server methods of `vet_design/design_request.py` in erp (GET for `work`, POST for `claim`). */
export const DESIGN_REQUEST_METHOD = {
  work: 'vet_erp.vet_design.design_request.work',
  claim: 'vet_erp.vet_design.design_request.claim',
} as const

/**
 * The link of a request: the Workspace shell shows the request's sheet over any screen of an app's space that has this
 * parameter, and reads `work` again when the sheet changes something (the read below shares its key with the shell's).
 */
export const DESIGN_REQUEST_PARAM = 'design_request'

/** `REASON_LABEL` and `STATUS_LABEL` of `frontend/src/lib/design-request-api.ts` in erp. */
export const REASON_LABEL: Record<DesignRequestReason, string> = {
  'Missing file': 'Thiếu file',
  'Wrong file': 'File sai',
  'Needs changes': 'Cần chỉnh',
}

export const STATUS_LABEL: Record<DesignRequestStatus, string> = {
  Open: 'Chờ nhận',
  Claimed: 'Đang vẽ',
  Submitted: 'Đã nộp, chờ kiểm',
  Accepted: 'Đã nhận file',
  Returned: 'Bị trả lại',
  Cancelled: 'Đã huỷ',
}

export const useDesignRequestWork = (): Query<DesignRequestWork> => useQuery(DESIGN_REQUEST_METHOD.work, undefined)

export const useClaimDesignRequest = (): Mutation<{ request: string }, { name: string; status: DesignRequestStatus }> =>
  useMutation(DESIGN_REQUEST_METHOD.claim)
