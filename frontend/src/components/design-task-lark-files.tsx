import { FieldRow } from '@/components/field-row'
import { Thumb } from '@/components/line-files'
import type { DesignTaskLarkFiles } from '@/types/design-board'

/** What a browser shows as a picture; anything else (a video, a TIFF or PSD original, a ZIP) opens as a link. */
export const PICTURE = /\.(png|jpe?g|gif|webp)$/i

/** The files copied from Lark onto a legacy task, one row per Lark column; nothing when none were copied. */
export function LarkFilesBlock({ groups }: { groups: DesignTaskLarkFiles[] }) {
  if (!groups.length) return null
  return (
    <section aria-label="Tệp từ Lark" className="flex flex-col gap-1">
      <h3 className="m-0 text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">Tệp từ Lark</h3>
      {groups.map((group) => {
        const pictures = group.files.filter((file) => PICTURE.test(file.name))
        const others = group.files.filter((file) => !PICTURE.test(file.name))
        return (
          <FieldRow key={group.field} label={group.label}>
            <div className="flex flex-col gap-2">
              {pictures.length ? (
                <div className="flex flex-wrap gap-2">
                  {pictures.map((file, index) => (
                    <Thumb key={file.url + index} small label={`${group.label} ${index + 1}`} url={file.url} missing="" />
                  ))}
                </div>
              ) : null}
              {others.map((file, index) => (
                <a key={file.url + index} href={file.url} target="_blank" rel="noreferrer noopener" className="underline [overflow-wrap:anywhere]">
                  {file.name}
                </a>
              ))}
            </div>
          </FieldRow>
        )
      })}
    </section>
  )
}
