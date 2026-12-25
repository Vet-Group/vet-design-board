import type { MoveRunner, UndoMove } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignTaskSheet as SheetData } from '../../types/design-board'
import { CategoryStep, ReasonStep, ReviseStep } from '../design-task-decide-dialogs'
import { AnnotateStep, AssignStep, EditBriefStep, EditResultStep, OrderClaimStep, type TaskPrefill } from '../design-task-dialogs'
import { RecallStep } from '../design-task-recall'
import { WithdrawStep } from '../design-task-withdraw'
import type { Step } from './actions'
import { PriorityStep } from './priority-step'

/** The step of a move: what it asks before it is made. */
export function StepView({
  step,
  data,
  options,
  move,
  dropped,
  onBack,
  onDone,
  onCreateFrom,
}: {
  step: Step
  data: SheetData
  options: DesignBoardOptions
  move: MoveRunner
  dropped: File[] | null
  onBack: () => void
  onDone: (message: string, undo?: UndoMove) => void
  onCreateFrom: (prefill: TaskPrefill) => void
}) {
  const { task } = data
  const round = data.rounds.at(-1)
  switch (step) {
    case 'claim':
      return <OrderClaimStep begins={task.designer !== null} task={task} options={options} move={move} onBack={onBack} onDone={onDone} />
    case 'edit':
      return round ? <EditResultStep task={task} round={round} dropped={dropped ?? undefined} move={move} onBack={onBack} onDone={onDone} /> : null
    case 'recall':
      return round ? <RecallStep task={task} round={round} move={move} onBack={onBack} onDone={onDone} /> : null
    case 'assign':
      return <AssignStep task={task} options={options} onBack={onBack} onDone={onDone} />
    case 'update':
      return <EditBriefStep task={task} options={options} onBack={onBack} onDone={onDone} />
    case 'priority':
      return <PriorityStep task={task} onBack={onBack} onDone={onDone} />
    case 'annotate':
      return <AnnotateStep task={task} onBack={onBack} onDone={onDone} />
    case 'revise':
      return <ReviseStep task={task} options={options} onBack={onBack} onDone={onDone} />
    case 'category':
      return <CategoryStep task={task} options={options} onBack={onBack} onDone={onDone} />
    case 'withdraw':
      return <WithdrawStep task={task} move={move} onBack={onBack} onDone={onDone} />
    default:
      return <ReasonStep action={step} task={task} move={move} onBack={onBack} onDone={onDone} onReplace={onCreateFrom} />
  }
}
