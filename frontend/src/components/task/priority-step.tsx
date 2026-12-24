import { useState } from 'react'
import { Button } from '@vet/ui'
import { DESIGN_PRIORITY_LABEL, skuLabel, useSetDesignPriority } from '../../lib/design-board-api'
import type { DesignTaskFields } from '../../types/design-board'
import { PickerField } from '../combobox'
import { BackWord, Step, useStepRun, type StepDone } from '../design-task-dialogs'
import { PrioritySegments } from '../priority-segments'

/** "Ưu tiên": another level for the task, one press on it and one to save. */
export function PriorityStep({ task, onBack, onDone }: { task: DesignTaskFields; onBack: () => void; onDone: StepDone }) {
  const [priority, setPriority] = useState(task.priority)
  const save = useSetDesignPriority()
  const step = useStepRun(onDone)
  return (
    <Step
      title="Đổi mức ưu tiên"
      error={step.error}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            <BackWord />
          </Button>
          <Button
            variant="primary"
            disabled={priority === task.priority || step.busy}
            onClick={() =>
              void step.run(async () => {
                await save.run({ task: task.name, priority })
                return `Đã đổi mức ưu tiên ${skuLabel(task.sku)}: ${DESIGN_PRIORITY_LABEL[priority]}`
              })
            }
          >
            {step.busy ? 'Đang lưu…' : 'Lưu'}
          </Button>
        </>
      }
    >
      <PickerField label="Mức ưu tiên" group>
        {(aria) => <PrioritySegments labelledBy={aria['aria-labelledby']} value={priority} onChange={setPriority} />}
      </PickerField>
    </Step>
  )
}
