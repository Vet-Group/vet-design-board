import type { ReactNode } from 'react'
import { ImageOff } from 'lucide-react'
import { Link } from 'react-router-dom'
import { cn } from '@vet/ui'
import { taskTitle } from '../lib/task-look'
import type { DesignStoreOption, DesignTaskCard } from '../types/design-board'
import { Due, KindTag, LarkTag, StatusTag } from './task-tags'

type Stores = readonly Pick<DesignStoreOption, 'name' | 'label' | 'internal'>[]

/** The picture of a task, or a grey frame of the same size, so a row keeps its height. */
export function TaskPicture({ task, className }: { task: Pick<DesignTaskCard, 'cover' | 'theme' | 'category_name' | 'sku'>; className?: string }) {
  const frame = cn('size-10 shrink-0 rounded-[6px] bg-app', className)
  return task.cover ? (
    <img src={task.cover} alt={`Ảnh ${taskTitle(task)}`} loading="lazy" referrerPolicy="no-referrer" className={cn('block object-cover', frame)} />
  ) : (
    <span aria-hidden className={cn('grid place-items-center text-faint', frame)}>
      <ImageOff className="size-4" />
    </span>
  )
}

/** ", đơn VO-…" after a quiet line, for an order task whose order the person may know. */
function OrderNumber({ order }: { order?: string | null }) {
  return order ? (
    <>
      , đơn <span className="font-mono text-[12.5px]">{order}</span>
    </>
  ) : null
}

/** The quiet line under a title: the code of the task and its store. */
export function TaskSub({ task, stores }: { task: DesignTaskCard; stores: Stores }) {
  return (
    <>
      <span className="font-mono text-[12.5px]">{task.name}</span>, {stores.find((store) => store.name === task.design_store)?.label || task.design_store}
      <OrderNumber order={task.order} />
    </>
  )
}

/** The quiet line where the store has a place of its own: the code of the task and its SKU. */
export function TaskCodes({ task }: { task: Pick<DesignTaskCard, 'name' | 'sku' | 'order'> }) {
  return (
    <>
      <span className="font-mono text-[12.5px]">
        {task.name}
        {task.sku ? `, ${task.sku}` : ''}
      </span>
      <OrderNumber order={task.order} />
    </>
  )
}

/**
 * Picture, title, one quiet line. The title is a real link, so it opens in a new tab; the row opens the same page. `state` goes
 * with it in the router. No `href`: the row alone opens it. `picture` and `sub` take the place of the plain ones.
 */
export function TaskCell({ task, stores, href, state, picture, sub }: { task: DesignTaskCard; stores: Stores; href: string | null; state?: unknown; picture?: ReactNode; sub?: ReactNode }) {
  const title = taskTitle(task)
  return (
    <div className="flex min-w-0 items-center gap-3">
      {picture ?? <TaskPicture task={task} />}
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          {href === null ? (
            <span title={title} className="truncate font-semibold">
              {title}
            </span>
          ) : (
            <Link to={href} state={state} title={title} className="truncate font-semibold text-fg hover:text-fg">
              {title}
            </Link>
          )}
          {task.is_legacy ? <LarkTag /> : null}
        </div>
        <div className="truncate text-[12.5px] text-muted">{sub ?? <TaskSub task={task} stores={stores} />}</div>
      </div>
    </div>
  )
}

/** What a card of a phone shows of a task. `title` takes the place of the plain name, e.g. a link; `sub` that of the quiet line. */
export function CardBody({ task, stores, title, sub }: { task: DesignTaskCard; stores: Stores; title?: ReactNode; sub?: ReactNode }) {
  return (
    <div className="grid gap-2.5">
      <div className="flex min-w-0 items-center gap-3">
        <TaskPicture task={task} className="size-13" />
        <div className="min-w-0">
          <div className="font-semibold leading-snug [overflow-wrap:anywhere]">
            {title ?? taskTitle(task)} {task.is_legacy ? <LarkTag /> : null}
          </div>
          <div className="text-[12.5px] text-muted [overflow-wrap:anywhere]">{sub ?? <TaskSub task={task} stores={stores} />}</div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="flex flex-wrap gap-1.5">
          <StatusTag task={task} />
          <KindTag task={task} stores={stores} />
        </span>
        <Due task={task} className="text-right" />
      </div>
    </div>
  )
}

/**
 * The tasks as cards of a phone, each with the button `action` gives it. A card of `DataTable` is itself one link, so it cannot
 * hold a button: here the link of the title covers the card, and the button lies above it.
 */
export function TaskCards<T extends DesignTaskCard>({
  label,
  rows,
  stores,
  hrefOf,
  state,
  action,
  empty,
}: {
  label: string
  rows: readonly T[]
  stores: Stores
  hrefOf: (task: T) => string
  /** What each link carries in the router's `state`. */
  state?: unknown
  action?: (task: T) => ReactNode
  empty: ReactNode
}) {
  return (
    <section aria-label={label} className="min-w-0 rounded-card border border-line bg-surface">
      {rows.length ? (
        <ul className="m-0 list-none divide-y divide-divider p-0">
          {rows.map((task) => {
            const button = action?.(task)
            return (
              <li key={task.name} className="relative grid gap-2.5 px-3.5 py-3">
                <CardBody
                  task={task}
                  stores={stores}
                  title={
                    <Link to={hrefOf(task)} state={state} className="text-fg after:absolute after:inset-0 hover:text-fg">
                      {taskTitle(task)}
                    </Link>
                  }
                />
                {button ? <div className="relative z-[1] grid">{button}</div> : null}
              </li>
            )
          })}
        </ul>
      ) : (
        empty
      )}
    </section>
  )
}
