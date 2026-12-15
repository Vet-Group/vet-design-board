/**
 * The design requests of Fulfillment ("Giao thiết kế"), as `vet_erp.vet_design.design_request.work` lists them. Only the
 * fields this app shows; the whole card is `DesignRequestCard` in `frontend/src/types/design-request.ts` of erp.
 */

/** The states of `vet_design/design_request.py`; Open, Claimed, Submitted and Returned are open. */
export type DesignRequestStatus = 'Open' | 'Claimed' | 'Submitted' | 'Accepted' | 'Returned' | 'Cancelled'

export type DesignRequestReason = 'Missing file' | 'Wrong file' | 'Needs changes'

export interface DesignRequestCard {
  name: string
  design: string
  placement: string
  reason: DesignRequestReason
  status: DesignRequestStatus
  sku: string | null
  variant: string | null
  store: string | null
  picture: { url: string } | null
  designer: string | null
  requested_at: string | null
}

/** `to_design`: the requests to draw (the person's own first, then the open ones); `mine`: those the person asked for. */
export interface DesignRequestWork {
  to_design: DesignRequestCard[]
  mine: DesignRequestCard[]
}
