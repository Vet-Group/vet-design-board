import { Skeleton } from '@vet/ui'

/** The table before its first rows: a heading and lines as high as the rows, so nothing moves when they come. */
export function ListSkeleton() {
  return (
    <div role="status" aria-label="Đang tải" className="overflow-hidden rounded-card border border-line bg-surface">
      <div className="h-[35px] border-b border-line bg-selected mobile:hidden" />
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="flex h-[53px] items-center gap-3 border-b border-divider px-3.5 last:border-b-0 mobile:h-[127px]">
          <Skeleton className="size-10 shrink-0 mobile:size-13" />
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="ml-auto h-4 w-1/4" />
        </div>
      ))}
    </div>
  )
}
