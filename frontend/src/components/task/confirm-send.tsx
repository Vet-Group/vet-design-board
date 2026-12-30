import { FileText, TriangleAlert } from 'lucide-react'
import { Button, CHECKER, cn, Dialog, DialogBody, DialogContent, DialogFooter } from '@vet/ui'
import type { DesignOrderSheet } from '../../types/design-board'
import { FactList } from '../fact-list'
import { BriefLine } from './brief'
import type { FreshFile } from './fresh-files'

/** Where the file of an order goes when it is not a link: into the order, or to Fulfillment first. */
const goesTo = (waits: boolean | undefined) =>
  waits ? 'File sẽ chờ Fulfillment so với chữ của khách rồi duyệt.' : 'File vào thẳng đơn và đi in, không ai duyệt lại.'

/**
 * Asked before a print file goes into the order, where nobody looks at it again but for a Customize item: the file beside what the customer wrote,
 * and where it goes. With `link` the file itself is on the NAS and only its picture is here.
 */
export function ConfirmSend({ order, entry, soft, link, mockup, category, note, action, onBack, onSend }: {
  order: DesignOrderSheet | null
  entry: FreshFile
  /** What was read from the file says it prints soft. */
  soft: boolean
  link?: string
  /** The picture of the work on the product that goes with it. */
  mockup?: FreshFile
  category: string | null
  note: string
  /** The words of the button that asked. */
  action: string
  onBack: () => void
  onSend: () => void
}) {
  const lines = (order?.brief ?? []).filter((line) => !line.hidden)
  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onBack())}>
      <DialogContent title={`${action}?`} size="wide">
        <DialogBody>
          <div className="grid gap-3.5">
            <p className="m-0 text-[14px] text-fg-2">{link ? 'Fulfillment lấy file từ link NAS rồi đi in, không ai duyệt lại.' : goesTo(order?.waits_for_approval)}</p>
            <div className="grid grid-cols-2 items-start gap-4 mobile:grid-cols-1">
              <Sent entry={entry} alt={link ? 'Ảnh xem trước sắp gửi' : 'Print file sắp gửi'} />
              {mockup ? <Sent entry={mockup} name="Mockup" alt="Mockup sắp gửi" /> : null}
              <div className={cn('grid min-w-0 content-start gap-3', mockup && 'col-span-2 mobile:col-span-1')}>
                {lines.length ? (
                  <div>
                    <h3 className="m-0 mb-1.5 text-[14px] font-semibold">Khách ghi</h3>
                    <ul className="m-0 list-none divide-y divide-divider p-0">
                      {lines.map((line) => (
                        <BriefLine key={line.name} name={line.name} value={line.value} />
                      ))}
                    </ul>
                  </div>
                ) : null}
                <FactList rows={[order?.order ? ['Đơn', order.order] : null, category ? ['Loại', category] : null, link ? ['Link NAS', <span className="[overflow-wrap:anywhere]">{link}</span>] : null, note ? ['Ghi chú', <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{note}</span>] : null]} />
              </div>
            </div>
            {mockup ? <p className="m-0 text-[14px] text-fg-2">Fulfillment thấy mockup trên dòng đơn. Mockup không phải Print file.</p> : null}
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

/** A file that is about to go, large enough to look over. */
function Sent({ entry, name, alt }: { entry: FreshFile; name?: string; alt: string }) {
  const drawn = entry.file.type.startsWith('image/')
  return (
    <div className="grid min-w-0 gap-1.5">
      <span className={cn('relative grid h-[300px] place-items-center overflow-hidden rounded-[10px] border border-line mobile:h-[220px]', drawn ? CHECKER : 'bg-app')}>
        {drawn ? <img src={entry.url} alt={alt} decoding="async" className="absolute inset-0 size-full object-contain" /> : <FileText className="size-10 text-icon" strokeWidth={1.5} aria-hidden />}
      </span>
      <span className="truncate text-[13px] text-muted" title={entry.file.name}>
        {name ? `${name}: ` : ''}
        {entry.file.name}
      </span>
    </div>
  )
}
