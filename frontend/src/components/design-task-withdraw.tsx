import { useState } from 'react'
import { Step, useStepRun, type StepDone } from '@/components/design-task-dialogs'
import { ReasonField } from '@/components/reason-dialog'
import { Button } from '@/components/ui/button'
import { Box } from '@/components/ui/notice'
import { type MoveRunner, skuLabel, useWithdrawDesignTask } from '@/lib/design-board-api'
import type { DesignTaskFields } from '@/types/design-board'

/**
 * "Rút yêu cầu": the person who asked for a task takes it back before any round was handed in. It asks for a reason and
 * says what follows before the person confirms; the reason stays in the field when the server refuses, so it is not typed
 * again. The reason field takes the focus when the step opens, and "Quay lại" gives it back to the button that opened it.
 */
export function WithdrawStep({
  task,
  move,
  onBack,
  onDone,
}: {
  task: DesignTaskFields
  move: MoveRunner
  onBack: () => void
  onDone: StepDone
}) {
  const [reason, setReason] = useState('')
  const withdraw = useWithdrawDesignTask()
  const step = useStepRun(onDone)
  return (
    <Step
      title="Rút yêu cầu"
      error={step.error}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            Quay lại
          </Button>
          <Button
            variant="danger"
            disabled={reason.trim() === '' || step.busy}
            onClick={() =>
              void step.run(async () => {
                await move(task.name, 'void', () => withdraw.run({ task: task.name, seen_status: task.status, reason: reason.trim() }))
                return `Đã rút yêu cầu ${skuLabel(task.sku)}`
              })
            }
          >
            {step.busy ? 'Đang ghi…' : 'Rút yêu cầu'}
          </Button>
        </>
      }
    >
      <Box tone="warn">
        Task sẽ bị huỷ số và không mở lại được. Designer đã được giao sẽ nhận thông báo. Chỉ rút được khi chưa có bài nộp nào.
      </Box>
      <ReasonField value={reason} onChange={setReason} label="Lý do" />
    </Step>
  )
}
