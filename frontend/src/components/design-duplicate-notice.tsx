import { Link } from 'react-router-dom'
import { Box } from '@/components/ui/notice'
import { DESIGN_DUPLICATE_DAYS, DESIGN_STATUS_LABEL, designTaskPath, useDesignDuplicates } from '@/lib/design-board-api'
import { formatDate } from '@/lib/format'
import { useDebounced } from '@/lib/use-debounced'

/**
 * Under "Tạo task": the recent tasks of the same store and category (and theme, once one is typed) that may be the same
 * work. It only warns, the brief can still be created. Its region stays in the page so a screen reader announces the
 * list when it arrives; nothing shows while it loads or when the read fails. Mount it once a store and a category are
 * chosen, with a key of both: another choice must not show the old answer.
 */
export function DuplicateNotice({ store, category, theme, onOpenTask }: { store: string; category: string; theme: string; onOpenTask: (task: string) => void }) {
  const typed = useDebounced(theme.trim())
  const found = useDesignDuplicates(store, category, typed)
  const rows = found.data ?? []
  return (
    <div role="status" aria-live="polite" className="empty:hidden">
      {rows.length ? (
        <Box tone="warn" className="flex flex-col gap-1.5">
          <p className="m-0 font-semibold">Có thể đã có task này</p>
          <p className="m-0">
            Cùng store và loại thiết kế{typed ? ', chủ đề gần giống' : ''} trong {DESIGN_DUPLICATE_DAYS} ngày qua. Bạn vẫn tạo được task.
          </p>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {rows.map((row) => (
              <li key={row.name} className="[overflow-wrap:anywhere]">
                <Link
                  to={designTaskPath(row.name)}
                  className="font-mono font-semibold underline"
                  onClick={(event) => {
                    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
                    event.preventDefault()
                    onOpenTask(row.name)
                  }}
                >
                  {row.sku}
                </Link>{' '}
                <span>{[row.theme || 'Chưa có chủ đề', DESIGN_STATUS_LABEL[row.status], row.designer_name, formatDate(row.creation)].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        </Box>
      ) : null}
    </div>
  )
}
