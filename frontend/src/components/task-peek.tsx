import { ExternalLink } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button, Dialog, DialogBody, DialogContent, DialogFooter, ZoomThumb } from '@vet/ui'
import { designTaskPath, useDesignTask } from '../lib/design-board-api'
import { BRIEF_PICTURE_LABEL, briefPicture, taskTitle } from '../lib/task-look'
import type { DesignStoreOption, DesignTaskRow } from '../types/design-board'
import { FactList } from './fact-list'
import { Due, KindTag, StatusTag } from './task-tags'

/**
 * "Xem nhanh": the picture and the main facts of a row, in a popup in the middle. A task of the board goes on to its page; a
 * row taken over from Lark is only read, here and on Lark (its link is on the task, so that is read for it).
 */
export function TaskPeek({ task, stores, state, onClose }: { task: DesignTaskRow | null; stores: readonly DesignStoreOption[]; state?: unknown; onClose: () => void }) {
  const lark = useDesignTask(task?.is_legacy ? task.name : null)
  const link = task?.is_legacy ? lark.data?.task.legacy_url : null
  return (
    <Dialog open={task !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {task ? (
        <DialogContent title={taskTitle(task)} description={task.name}>
          <DialogBody>
            <ZoomThumb
              url={task.cover_full ?? task.cover}
              preview={task.cover ?? undefined}
              alt={briefPicture(task) ? `${BRIEF_PICTURE_LABEL} của ${taskTitle(task)}` : `Ảnh ${taskTitle(task)}`}
              title={briefPicture(task) ? BRIEF_PICTURE_LABEL : taskTitle(task)}
              missing="Chưa có ảnh"
              className="h-[220px] w-full mobile:h-[180px]"
            />
            <FactList
              rows={[
                briefPicture(task) ? ['Ảnh', 'Tham khảo, không phải thiết kế'] : null,
                task.is_legacy ? ['Nguồn', 'Lịch sử Lark, chỉ xem'] : null,
                ['Trạng thái', <StatusTag key="status" task={task} />],
                ['Loại', <KindTag key="kind" task={task} stores={stores} />],
                ['Store', stores.find((store) => store.name === task.design_store)?.label || task.design_store || '—'],
                ['SKU', task.sku ? <span key="sku" className="font-mono text-[12.5px]">{task.sku}</span> : '—'],
                ['Designer', task.designer_name || task.designer || 'Chưa giao'],
                ['Hạn', <Due key="due" task={task} className="flex flex-wrap items-baseline gap-x-2" />],
              ]}
            />
          </DialogBody>
          <DialogFooter>
            <Button size="touch" onClick={onClose}>
              Đóng
            </Button>
            {task.is_legacy ? (
              link ? (
                <Button size="touch" variant="primary" asChild>
                  <a href={link} target="_blank" rel="noreferrer noopener">
                    Mở trên Lark
                    <ExternalLink className="size-4" aria-hidden />
                  </a>
                </Button>
              ) : null
            ) : (
              <Button size="touch" variant="primary" asChild>
                <Link to={designTaskPath(task.name)} state={state}>
                  Mở trang task
                </Link>
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
