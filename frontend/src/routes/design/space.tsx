import { Outlet } from 'react-router-dom'
import { DesignTaskBridge } from '../../lib/design-board-realtime'
import { LateSendNotice } from '../../lib/late-send'

/**
 * The frame of every screen of the space: the one listener of design task moves, and the notice of a
 * move that is sent late, while the person is in the space.
 */
export function DesignSpace() {
  return (
    <>
      <DesignTaskBridge />
      <Outlet />
      <LateSendNotice />
    </>
  )
}
