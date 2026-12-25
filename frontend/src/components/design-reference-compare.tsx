import { type Picture } from './design-round-images'
import { PICTURE } from './design-task-lark-files'
import type { DesignTaskSheet } from '../types/design-board'

/** The Lark columns that hold what the designer works from; never "Ảnh khách" (`lark_customer_photo`). */
const LARK_REFERENCES = ['lark_reference', 'lark_original']
const CUSTOMER_PHOTO = 'lark_customer_photo'
// A Lark copy is named by the digest of its bytes plus its Lark extension, so the same photo may be ".jpg" in one column
// and ".jpeg" in another: files are matched without the extension, as the server does for covers (`task_cover.py`).
const stem = (url: string): string => url.replace(/\.[^./]+$/, '')

/**
 * The images a result is compared with: those of the brief, then the Lark reference and original images of a legacy
 * task, named as the sheet names them. A file that is also the customer's photo is never one of them.
 */
export function referencePictures({ reference_files, lark_files }: Pick<DesignTaskSheet, 'reference_files' | 'lark_files'>): Picture[] {
  const customer = new Set(lark_files.filter((group) => group.field === CUSTOMER_PHOTO).flatMap((group) => group.files.map((file) => stem(file.url))))
  // Numbered by name, so the Lark "Ảnh tham khảo" go on after those of the brief.
  const counts = new Map<string, number>()
  const named = (url: string, name: string): Picture => {
    const n = (counts.get(name) ?? 0) + 1
    counts.set(name, n)
    return { url, label: `${name} ${n}` }
  }
  const lark = lark_files.filter((group) => LARK_REFERENCES.includes(group.field)).flatMap((group) => group.files.filter((file) => PICTURE.test(file.name)).map((file) => ({ url: file.url, name: group.label })))
  return [...reference_files.map((url) => ({ url, name: 'Ảnh tham khảo' })), ...lark].filter((entry) => !customer.has(stem(entry.url))).map((entry) => named(entry.url, entry.name))
}
