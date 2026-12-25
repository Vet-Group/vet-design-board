import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, cn, Dialog, DialogBody, DialogContent, DialogFooter, Field, formatNumber, Select, Textarea } from '@vet/ui'
import { TaskPicture } from '../../components/task-cell'
import { DESIGN_BOARD_METHOD, DESIGN_PRIORITIES, DESIGN_PRIORITY_LABEL, designTaskPath, skuLabel } from '../../lib/design-board-api'
import { dueNote, shortDue } from '../../lib/due'
import { holdStep, MAX_MEMBERS, type LateMember } from '../../lib/late-send'
import { taskTitle } from '../../lib/task-look'
import type { DesignPriority, DesignTaskRow } from '../../types/design-board'
import { LOAD_COLUMNS, loadText, movableOf, receiversOf, type PersonLoad } from './team-load'

/** The longest comment the server takes. */
const MAX_NOTE = 2000

/** One giving, whole: what the person saw of the task goes with it, so a task that moved on since is refused. */
const memberOf = (task: DesignTaskRow, designer: string, more: { priority?: DesignPriority; note?: string } = {}): LateMember => ({
  task: task.name,
  name: skuLabel(task.sku),
  method: DESIGN_BOARD_METHOD.assign,
  args: { task: task.name, designer, seen_status: task.status, seen_round: task.rounds_count, ...more },
})

const SQUARE = { late: 'bg-danger-strong', today: 'bg-ink', rest: 'bg-line-strong' } as const
type Square = keyof typeof SQUARE
/** The most squares a person has; the words beside them say how many tasks there are. */
const SQUARES = 12

function Squares({ load }: { load: PersonLoad }) {
  const all = LOAD_COLUMNS.filter((column) => column !== 'waiting').flatMap((column) => load.held[column].map((): Square => (column === 'late' || column === 'today' ? column : 'rest')))
  return (
    <span aria-hidden className="flex shrink-0 gap-0.5">
      {all.slice(0, SQUARES).map((square, index) => (
        <i key={index} className={cn('h-4 w-2.5 rounded-[2px]', SQUARE[square])} />
      ))}
    </span>
  )
}

/** Who may take a task, each with what they hold. `lightest`: name the one with the least, once every task is read. */
function People({ team, value, holder, lightest, onChange }: { team: readonly PersonLoad[]; value: string; holder: string | null; lightest: boolean; onChange: (designer: string) => void }) {
  const name = useId()
  const best = lightest ? team.find((load) => load.designer !== holder) : undefined
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1.5 p-0 text-[13px] font-semibold">Giao cho</legend>
      <div className="grid gap-1.5">
        {team.map((load) => {
          const holds = load.designer === holder
          return (
            <label
              key={load.designer}
              className={cn(
                'grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 rounded-control border border-line bg-surface px-3 py-2 transition-colors has-[:checked]:border-ink has-[:checked]:bg-selected has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
                holds ? 'opacity-60' : 'cursor-pointer hover:border-line-control',
              )}
            >
              <input type="radio" name={name} value={load.designer} checked={value === load.designer} disabled={holds} onChange={() => onChange(load.designer)} className="size-4 accent-ink" />
              <span className="min-w-0">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-semibold [overflow-wrap:anywhere]">{load.name}</span>
                  {holds ? <span className="text-[13px] text-muted">đang giữ</span> : load === best ? <span className="text-[13px] font-semibold text-success">nhẹ nhất lúc này</span> : null}
                </span>
                <span className="block text-[13px] text-muted">{loadText(load)}</span>
              </span>
              <Squares load={load} />
            </label>
          )
        })}
      </div>
      <p aria-hidden className="m-0 mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
        {([['late', 'trễ'], ['today', 'hôm nay'], ['rest', 'về sau']] as const).map(([square, words]) => (
          <span key={square} className="flex items-center gap-1.5">
            <i className={cn('h-3 w-2.5 rounded-[2px]', SQUARE[square])} />
            {words}
          </span>
        ))}
      </p>
    </fieldset>
  )
}

interface Common {
  matrix: readonly PersonLoad[]
  /** Every task is read, so what a person holds is all of it. */
  complete: boolean
  onClose: () => void
}

/**
 * Gives one task, with its priority and a note in the same call. It closes at once: the giving waits to be taken back
 * (`lib/late-send`), and undoing it sends nothing.
 */
export function GiveDialog({ task, state, matrix, complete, onClose }: Common & { task: DesignTaskRow; state: unknown }) {
  const team = receiversOf(matrix)
  const [designer, setDesigner] = useState('')
  const [priority, setPriority] = useState<DesignPriority>(task.priority)
  const [note, setNote] = useState('')
  const chosen = team.find((load) => load.designer === designer)
  const give = () => {
    if (!chosen) return
    holdStep({
      kind: 'assign',
      members: [memberOf(task, designer, { ...(priority !== task.priority && { priority }), ...(note.trim() && { note: note.trim() }) })],
      to: chosen.name,
    })
    onClose()
  }
  const about = [task.deadline ? `Hạn ${shortDue(task.deadline)}` : 'Chưa có hạn', ...(task.designer ? [`${task.designer_name || task.designer} đang giữ`] : [])]
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent title={`${task.designer ? 'Đổi người làm' : 'Giao'}: ${taskTitle(task)}`} description={`${about.join('. ')}.`}>
        <DialogBody className="grid gap-4">
          <People team={team} value={designer} holder={task.designer} lightest={complete} onChange={setDesigner} />
          {/* The priority of a done task, given on for a fix, is settled. */}
          {task.status === 'done' ? null : (
            <Field label="Ưu tiên">
              <Select value={String(priority)} onChange={(event) => setPriority(Number(event.target.value) as DesignPriority)}>
                {DESIGN_PRIORITIES.map((level) => (
                  <option key={level} value={level}>
                    {DESIGN_PRIORITY_LABEL[level]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Ghi chú" hint="Hiện thành bình luận của task.">
            <Textarea rows={2} maxLength={MAX_NOTE} value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button size="touch" asChild>
            <Link to={designTaskPath(task.name)} state={state}>
              Mở task
            </Link>
          </Button>
          <Button size="touch" variant="primary" disabled={!chosen} onClick={give}>
            Giao
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Moves some of a person's tasks to another in one step; each is its own call, and one refused says nothing of the rest. */
export function MoveDialog({ load, matrix, complete, now, onClose }: Common & { load: PersonLoad; now: Date }) {
  const tasks = movableOf(load)
  const team = receiversOf(matrix).filter((one) => one.designer !== load.designer)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [designer, setDesigner] = useState('')
  const chosen = team.find((one) => one.designer === designer)
  // A task that left the list while the popup was open is not moved.
  const moving = tasks.filter((task) => picked.has(task.name))
  const tooMany = moving.length > MAX_MEMBERS
  const all = tasks.length > 0 && moving.length === tasks.length
  const toggle = (name: string) => setPicked((was) => (was.has(name) ? new Set([...was].filter((one) => one !== name)) : new Set([...was, name])))
  const move = () => {
    if (!chosen) return
    holdStep({ kind: 'move', members: moving.map((task) => memberOf(task, designer)), to: chosen.name })
    onClose()
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent title={`${load.gone ? 'Giao lại việc' : 'Chuyển bớt việc'} của ${load.name}`} description={`${loadText(load)}.`}>
        <DialogBody className="grid gap-4">
          <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className="sr-only">Việc cần chuyển</legend>
            <label className="flex min-h-9 cursor-pointer items-center gap-3 border-b border-divider pb-1.5 text-[13px] text-muted mobile:min-h-11">
              <input type="checkbox" className="size-4 accent-ink" checked={all} onChange={() => setPicked(all ? new Set() : new Set(tasks.map((task) => task.name)))} />
              Chọn cả {formatNumber(tasks.length)} việc
            </label>
            <ul role="list" className="m-0 list-none divide-y divide-divider p-0">
              {tasks.map((task) => {
                const late = load.held.late.includes(task)
                return (
                  <li key={task.name}>
                    <label className="flex cursor-pointer items-center gap-3 py-2 hover:bg-app">
                      <input type="checkbox" className="size-4 shrink-0 accent-ink" checked={picked.has(task.name)} onChange={() => toggle(task.name)} />
                      <TaskPicture task={task} className="size-11" />
                      <span className="min-w-0">
                        <span className="block font-semibold [overflow-wrap:anywhere]">{taskTitle(task)}</span>
                        <span className={cn('block text-[13px] tabular-nums', late ? 'font-semibold text-danger-strong' : task.due_soon ? 'font-semibold text-warn' : 'text-muted')}>
                          {task.status === 'paused' ? 'Đã tạm ngưng' : task.deadline ? `${shortDue(task.deadline, now)}, ${dueNote(task.deadline, now)}` : 'Chưa có hạn'}
                        </span>
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </fieldset>
          <People team={team} value={designer} holder={null} lightest={complete} onChange={setDesigner} />
        </DialogBody>
        <DialogFooter>
          {tooMany ? (
            <p role="alert" className="m-0 mr-auto text-[13px] text-danger-strong">
              Chuyển tối đa {MAX_MEMBERS} việc một lần.
            </p>
          ) : null}
          <Button size="touch" onClick={onClose}>
            Huỷ
          </Button>
          <Button size="touch" variant="primary" disabled={!chosen || !moving.length || tooMany} onClick={move}>
            {moving.length ? `Chuyển ${formatNumber(moving.length)} việc` : 'Chuyển việc'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
