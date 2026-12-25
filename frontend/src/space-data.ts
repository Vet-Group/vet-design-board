import type { AppSpaceData, SpaceScreenData } from '@vet/ui'

/** A screen with a number beside it in the menu, which the whitelisted method `count` names answers. The type of @vet/ui has no `count` yet. */
type CountedScreen = SpaceScreenData & { count?: { method: string } }
type CountedSpace = Omit<AppSpaceData, 'app' | 'sub'> & { sub: CountedScreen[] }

/**
 * The data of the design board's space (ADR-14), written by `npm run build` to `vet_design_board/public/workspace/space.json`
 * and read by `vet_erp.vet_workspace.app_spaces`, which adds `app`. The sidebar shows a screen to a person who has any of its
 * `features`; the server decides again on every request. The screens are the routes of `space.tsx`, and `palette.method`
 * answers the rows of Ctrl+K (`screens/design_board.py`).
 *
 * This file has no import but types: Node runs it as it is (`scripts/emit-space.mjs`).
 */
export const SPACE = {
  id: 'design',
  label: 'Thiết kế',
  icon: 'palette',
  order: 10,
  sub: [
    // First, so that "Thiết kế" opens on it for who works on tasks: the shell opens the first screen a person may see.
    { id: 'design-queue', label: 'Việc thiết kế', path: '/design/queue', features: ['design.task.work'], count: { method: 'vet_design_board.screens.design_queue.menu_count' } },
    { id: 'design-requests', label: 'Yêu cầu thiết kế', path: '/design/requests', features: ['design.task.work'], count: { method: 'vet_design_board.screens.design_queue.claimable_count' } },
    { id: 'design-board', label: 'Bảng thiết kế', path: '/design/board', features: ['design.board.read'] },
    { id: 'design-library', label: 'Thư viện thiết kế', path: '/design/library', features: ['design.board.read'] },
    { id: 'design-points', label: 'Điểm thiết kế', path: '/design/points', features: ['design.points.read', 'design.task.work'] },
    { id: 'design-team', label: 'Tải việc của nhóm', path: '/design/team', features: ['design.points.manage'] },
    { id: 'design-overview', label: 'Tổng quan thiết kế', path: '/design/overview', features: ['design.board.read', 'design.points.read'] },
    { id: 'design-catalog', label: 'Danh mục thiết kế', path: '/design/catalog', features: ['design.catalog.manage', 'design.product.manage'] },
  ],
  palette: { method: 'vet_design_board.screens.design_board.palette', group: 'Thiết kế' },
} satisfies CountedSpace
