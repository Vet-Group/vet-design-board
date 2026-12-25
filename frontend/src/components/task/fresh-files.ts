import { useEffect, useRef, useState } from 'react'
import { readFileFacts, sizeText, type FileFacts } from '../../lib/file-facts'
import type { Picture } from '../design-round-images'
import { usePickedImages, type PickedImages } from '../design-task-dialogs'

/** A picked file that was not sent yet. */
export interface FreshFile {
  file: File
  /** Its address in this page, until the file is taken out. */
  url: string
  /** Null while it is being read. */
  facts: FileFacts | null
}

const UNREADABLE: FileFacts = { kind: 'other', width: null, height: null, dpi: null, hasAlpha: false }

/** The files picked on the task page: what `usePickedImages` keeps, with an address to show each at and what each says of itself. */
export function useFreshFiles(): PickedImages & { fresh: readonly FreshFile[] } {
  const images = usePickedImages()
  const [urls, setUrls] = useState<ReadonlyMap<File, string>>(new Map())
  const [facts, setFacts] = useState<ReadonlyMap<File, FileFacts>>(new Map())
  const made = useRef(new Map<File, string>())
  useEffect(() => {
    const all = made.current
    return () => {
      all.forEach((url) => URL.revokeObjectURL(url))
      all.clear()
    }
  }, [])
  const setFiles = (files: File[]) => {
    for (const [file, url] of made.current) {
      if (files.includes(file)) continue
      URL.revokeObjectURL(url)
      made.current.delete(file)
    }
    for (const file of files) {
      if (made.current.has(file)) continue
      made.current.set(file, URL.createObjectURL(file))
      const keep = (read: FileFacts) => setFacts((now) => new Map(now).set(file, read))
      readFileFacts(file).then(keep, () => keep(UNREADABLE))
    }
    setUrls(new Map(made.current))
    images.setFiles(files)
  }
  return { ...images, setFiles, fresh: images.files.map((file) => ({ file, url: urls.get(file) ?? '', facts: facts.get(file) ?? null })) }
}

/** The picked files as the frame of the work shows them. */
export const freshPictures = (files: readonly FreshFile[]): Picture[] =>
  files.map(({ file, url, facts }, index) => ({
    url,
    label: files.length > 1 ? `File mới · ảnh ${index + 1}` : 'File mới',
    name: file.name,
    ...(facts?.width && facts.height ? { size: sizeText(facts.width, facts.height) } : {}),
  }))
