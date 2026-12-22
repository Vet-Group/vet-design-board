import { Box, Button } from '@vet/ui'
import { BackWord, Step, useStepRun, type StepDone } from './design-task-dialogs'
import { type MoveRunner, skuLabel, useRecallSubmission } from '../lib/design-board-api'
import type { DesignTaskFields, DesignTaskRound } from '../types/design-board'

/**
 * "Rút kết quả về làm" for the designer of the round waiting for a decision: it asks before the round is taken back,
 * since nobody can decide it once recalled; the task is in progress again and the next "Gửi kết quả" is a new round.
 * Bound to the round and the edit of it the designer saw.
 */
export function RecallStep({ task, round, move, onBack, onDone }: { task: DesignTaskFields; round: DesignTaskRound; move: MoveRunner; onBack: () => void; onDone: StepDone }) {
  const recall = useRecallSubmission()
  const step = useStepRun(onDone)
  return (
    <Step
      title="Rút kết quả về làm tiếp?"
      error={step.error}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            <BackWord />
          </Button>
          <Button
            variant="primary"
            disabled={step.busy}
            onClick={() =>
              void step.run(async () => {
                await move(task.name, 'in_progress', () => recall.run({ task: task.name, seen_round: round.round_no, seen_edits: round.edits }))
                return `Đã rút kết quả ${skuLabel(task.sku)} về làm`
              })
            }
          >
            {step.busy ? 'Đang ghi…' : 'Rút kết quả về làm'}
          </Button>
        </>
      }
    >
      <Box tone="warn">Người yêu cầu sẽ không duyệt được lần gửi này cho tới khi bạn gửi lại.</Box>
    </Step>
  )
}
