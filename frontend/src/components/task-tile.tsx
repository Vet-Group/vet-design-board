import { useState, type ReactNode } from 'react'
import { ImageOff } from 'lucide-react'
import { cn, Skeleton } from '@vet/ui'
import { taskTitle } from '../lib/task-look'
import type { DesignTaskCard } from '../types/design-board'

const GRID = 'm-0 grid list-none grid-cols-[repeat(auto-fill,minmax(178px,1fr))] gap-x-3.5 gap-y-5 p-0 mobile:grid-cols-2 mobile:gap-x-2.5'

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
      {Array.from({ length: 12 }, (_, index) => (
        <div key={index} className="grid content-start gap-2">
          <Skeleton className={cn('w-full rounded-card', frameOf(tall))} />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="mb-5 h-4 w-1/2" />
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
  const frame = cn('relative grid w-full place-items-center overflow-hidden rounded-card border border-line bg-surface p-0 text-faint transition-colors group-hover:border-line-control', frameOf(tall))
  const picture = <TilePicture task={task} />
  return (
    <li className="group relative flex min-w-0 flex-col">
      {onPicture ? (
        <button type="button" aria-label={`Xem nhanh ${taskTitle(task)}`} title="Xem nhanh" onClick={onPicture} className={cn(frame, 'z-[1] cursor-zoom-in')}>
          {picture}
        </button>
      ) : (
        <div className={frame}>{picture}</div>
      )}
      <div className="mt-2 flex grow flex-col gap-0.5">
        <div className="line-clamp-2 text-[14px] font-semibold leading-snug [overflow-wrap:anywhere] group-hover:underline">{title}</div>
        <div className="truncate text-[13px] text-muted">{sub}</div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] has-[button]:grow has-[button]:content-between">{foot}</div>
      </div>
    </li>
  )
}
