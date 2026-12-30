import { useRef } from 'react'
import { Shirt } from 'lucide-react'
import { MAX_MOCKUP_BYTES } from '../../lib/design-board-api'
import { MAX_IMAGES, PREVIEW_TYPES } from '../design-task-dialogs'
import type { useFreshFiles } from './fresh-files'
import { FileRows, PickRow, useFilePicker, useFocusKept } from './upload-zone'

/** The most mockups of a round: one of an order's, else all but the one file a result has at the least. */
const MOST = { order: 1, other: MAX_IMAGES - 1 }

/** How many mockups a round still takes beside `files` files of its result. */
const mockupRoom = (order: boolean, files: number): number => (order ? MOST.order : Math.max(0, Math.min(MOST.other, MAX_IMAGES - files)))

/**
 * The pictures of the work on the product, beside the result and never in its place: nobody has to send one, nothing is
 * measured on them, and a file dropped here is no print file.
 */
export function MockupField({
  order,
  mockups,
  files,
  busy,
  failed,
}: {
  order: boolean
  mockups: ReturnType<typeof useFreshFiles>
  /** How many files the result has now: the two are the files of one round. */
  files: number
  busy: boolean
  failed: boolean
}) {
  const picker = useFilePicker({ files: mockups.files, onChange: mockups.setFiles, max: mockupRoom(order, files), one: order, heaviest: MAX_MOCKUP_BYTES, types: PREVIEW_TYPES, busy, quiet: true })
  const field = useRef<HTMLDivElement>(null)
  useFocusKept(mockups.files.length, () => field.current?.querySelector<HTMLElement>('input[type="file"]'))
  return (
    <div ref={field} className="min-w-0">
      <h3 className="m-0 mb-2 text-[14px] font-semibold">
        {order ? 'Mockup' : 'Mockup và ảnh khác'} <span className="font-normal text-muted">không bắt buộc</span>
      </h3>
      <FileRows
        picker={picker}
        name="mockup"
        files={mockups.fresh}
        progress={mockups.progress}
        failed={failed}
        more="Thêm ảnh nữa"
        empty={
          <PickRow picker={picker} name="mockup" icon={Shirt}>
            <span className="min-w-0">
              <span className="block font-medium">Chọn mockup</span>
              <span className="block text-[13px] text-muted">PNG, JPG hoặc WebP, tối đa 40 MB</span>
            </span>
          </PickRow>
        }
      />
    </div>
  )
}
