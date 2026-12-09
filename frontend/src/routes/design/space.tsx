import { Outlet } from 'react-router-dom'
import { DesignTaskBridge } from '../../lib/design-board-realtime'

/** The frame of every screen of the space: the one listener of design task moves, while the person is in the space. */
export function DesignSpace() {
  return (
    <>
      <DesignTaskBridge />
      <Outlet />
    </>
  )
}
