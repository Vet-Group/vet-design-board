import { useState } from 'react'
import { BackWord, Step, useRequiredReason, useStepRun, type StepDone } from './design-task-dialogs'
import { ReasonField, Button, Box } from '@vet/ui'
import { type MoveRunner, skuLabel, useWithdrawDesignTask } from '../lib/design-board-api'
import type { DesignTaskFields } from '../types/design-board'

/**
 * "Huỷ task" for the requester who may not void it, before any round was handed in (the server calls it a withdrawal;
 * whoever may void gets the void step instead, with its offer of a new task). It asks for a reason and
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
  const required = useRequiredReason(reason)
  const withdraw = useWithdrawDesignTask()
  const step = useStepRun(onDone)
  return (
    <Step
      title="Huỷ task"
      error={step.error}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            <BackWord closes="Đóng" />
          </Button>
          <Button
            variant="danger"
            disabled={step.busy}
            onClick={(event) =>
              required.ready(event) &&
              void step.run(async () => {
                await move(task.name, 'void', () => withdraw.run({ task: task.name, seen_status: task.status, reason: reason.trim() }))
                return `Đã huỷ task ${skuLabel(task.sku)}`
              })
            }
          >
            {step.busy ? 'Đang ghi…' : 'Huỷ task'}
          </Button>
        </>
      }
    >
      <Box tone="warn">
        Task sẽ bị huỷ và không mở lại được. Designer đã được giao sẽ nhận thông báo.
      </Box>
      <ReasonField value={reason} onChange={setReason} label="Lý do" error={required.error} />
    </Step>
  )
}
