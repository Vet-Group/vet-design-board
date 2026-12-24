import { FileText, TriangleAlert } from 'lucide-react'
import { Button, CHECKER, cn, Dialog, DialogBody, DialogContent, DialogFooter } from '@vet/ui'
import type { DesignOrderSheet } from '../../types/design-board'
import { FactList } from '../fact-list'
import { BriefLine } from './brief'
import type { FreshFile } from './fresh-files'

/**
 * Asked before a print file goes into the order, where nobody looks at it again: the file beside what the customer wrote,
 * and where it goes. With `link` the file itself is on the NAS and only its picture is here.
 */
export function ConfirmSend({ order, entry, soft, link, category, note, action, onBack, onSend }: {
  order: DesignOrderSheet | null
  entry: FreshFile
  /** What was read from the file says it prints soft. */
  soft: boolean
  link?: string
  category: string | null
  note: string
  /** The words of the button that asked. */
  action: string
  onBack: () => void
  onSend: () => void
}) {
  const lines = (order?.brief ?? []).filter((line) => !line.hidden)
  const drawn = entry.file.type.startsWith('image/')
  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onBack())}>
      <DialogContent title={`${action}?`} size="wide">
        <DialogBody>
          <div className="grid gap-3.5">
            <p className="m-0 text-[14px] text-fg-2">{link ? 'Fulfillment lấy file từ link NAS rồi đi in, không ai duyệt lại.' : 'File vào thẳng đơn và đi in, không ai duyệt lại.'}</p>
            <div className="grid grid-cols-2 items-start gap-4 mobile:grid-cols-1">
              <div className="grid min-w-0 gap-1.5">
                <span className={cn('relative grid h-[300px] place-items-center overflow-hidden rounded-[10px] border border-line mobile:h-[220px]', drawn ? CHECKER : 'bg-app')}>
                  {drawn ? <img src={entry.url} alt={link ? 'Ảnh xem trước sắp gửi' : 'Print file sắp gửi'} decoding="async" className="absolute inset-0 size-full object-contain" /> : <FileText className="size-10 text-icon" strokeWidth={1.5} aria-hidden />}
                </span>
                <span className="truncate text-[13px] text-muted" title={entry.file.name}>
                  {entry.file.name}
                </span>
              </div>
              <div className="grid min-w-0 content-start gap-3">
                {lines.length ? (
                  <div>
                    <h3 className="m-0 mb-1.5 text-[14px] font-semibold">Khách ghi</h3>
                    <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[15px] leading-6">
                      {lines.map((line) => (
                        <BriefLine key={line.name} name={line.name} value={line.value} />
                      ))}
                    </ul>
                  </div>
                ) : null}
                <FactList rows={[order?.order ? ['Đơn', order.order] : null, category ? ['Loại', category] : null, link ? ['Link NAS', <span className="[overflow-wrap:anywhere]">{link}</span>] : null, note ? ['Ghi chú', <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{note}</span>] : null]} />
              </div>
            </div>
            {lines.length ? <p className="m-0 text-[14px] font-medium">Soát lại đúng từng chữ khách ghi.</p> : null}
            {soft ? (
              <p className="m-0 flex items-start gap-2 rounded-control bg-warn-bg px-3 py-2 text-[13.5px] text-warn">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                File nhỏ hơn cỡ in, có thể bị mờ.
              </p>
            ) : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button size="touch" onClick={onBack}>
            Xem lại
          </Button>
          <Button size="touch" variant="primary" onClick={onSend}>
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
