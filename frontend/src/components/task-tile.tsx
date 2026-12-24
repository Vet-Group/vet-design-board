import { useState, type ReactNode } from 'react'
import { ImageOff } from 'lucide-react'
import { cn, Skeleton } from '@vet/ui'
import { taskTitle } from '../lib/task-look'
import type { DesignTaskCard } from '../types/design-board'

const GRID = 'm-0 grid list-none grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3.5 p-0 mobile:grid-cols-2 mobile:gap-2.5'

/** Tasks by their pictures. `tall`: the frames of a video, 9:16; else a square, which holds a tall picture whole. */
export function TileGrid({ label, busy, children }: { label: string; busy?: boolean; children: ReactNode }) {
  return (
    <ul role="list" aria-label={label} aria-busy={busy || undefined} className={cn(GRID, 'transition-opacity duration-150', busy && 'opacity-60')}>
      {children}
    </ul>
  )
}

const frameOf = (tall: boolean) => (tall ? 'aspect-[9/16]' : 'aspect-square')

/** The grid before its first tiles, in frames of their size. */
export function TileSkeleton({ tall = false }: { tall?: boolean }) {
  return (
    <div role="status" aria-label="Đang tải ảnh" className={GRID}>
      {Array.from({ length: 10 }, (_, index) => (
        <div key={index} className="overflow-hidden rounded-card border border-line bg-surface">
          <Skeleton className={cn('w-full rounded-none', frameOf(tall))} />
          <div className="h-[98px] border-t border-divider" />
        </div>
      ))}
    </div>
  )
}

/** The picture of a task, whole, filling the frame it is put in (`relative`); an icon in its place when there is none or it fails to load. */
export function TilePicture({ task, className }: { task: Pick<DesignTaskCard, 'cover' | 'theme' | 'category_name' | 'sku'>; className?: string }) {
  // A cover that failed to load; another one of the same task may still show.
  const [failed, setFailed] = useState<string | null>(null)
  const shown = task.cover && failed !== task.cover ? task.cover : null
  return shown ? (
    <img src={shown} alt={`Ảnh ${taskTitle(task)}`} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(shown)} className={cn('absolute inset-0 size-full object-contain', className)} />
  ) : (
    <span className="grid justify-items-center gap-1.5 text-[12.5px] text-muted">
      <ImageOff className="size-5" aria-hidden />
      Chưa có ảnh
    </span>
  )
}

/** One task: the picture first, whole, then its name, a quiet line and what `foot` says. `onPicture` makes the picture a button of its own. */
export function TaskTile({
  task,
  tall = false,
  title,
  sub,
  foot,
  onPicture,
}: {
  task: Pick<DesignTaskCard, 'name' | 'cover' | 'theme' | 'category_name' | 'sku'>
  tall?: boolean
  /** The name as a link or a button; its area may cover the tile. */
  title: ReactNode
  sub: ReactNode
  foot: ReactNode
  onPicture?: () => void
}) {
  const frame = cn('grid w-full place-items-center bg-app text-faint', frameOf(tall))
  const picture = <TilePicture task={task} />
  return (
    <li className="relative flex min-w-0 flex-col overflow-hidden rounded-card border border-line bg-surface focus-within:border-line-strong hover:border-line-strong">
      {onPicture ? (
        <button type="button" aria-label={`Xem nhanh ${taskTitle(task)}`} title="Xem nhanh" onClick={onPicture} className={cn(frame, 'relative z-[1] cursor-zoom-in border-0 p-0')}>
          {picture}
        </button>
      ) : (
        <div className={cn(frame, 'relative')}>{picture}</div>
      )}
      <div className="grid flex-1 content-start gap-0.5 border-t border-divider p-3 mobile:p-2.5">
        <div className="line-clamp-2 font-semibold leading-snug [overflow-wrap:anywhere]">{title}</div>
        <div className="truncate text-[12.5px] text-muted">{sub}</div>
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[12.5px]">{foot}</div>
      </div>
    </li>
  )
}
