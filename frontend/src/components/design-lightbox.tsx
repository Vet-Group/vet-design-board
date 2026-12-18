import { useEffect, useRef, useState } from 'react'
import Lightbox, { type GenericSlide, type Slide } from 'yet-another-react-lightbox'
import Captions from 'yet-another-react-lightbox/plugins/captions'
import Thumbnails from 'yet-another-react-lightbox/plugins/thumbnails'
import Video from 'yet-another-react-lightbox/plugins/video'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import 'yet-another-react-lightbox/styles.css'
import 'yet-another-react-lightbox/plugins/captions.css'
import 'yet-another-react-lightbox/plugins/thumbnails.css'
import { videoType, type PicturePin, type Review } from './design-round-images'
import { Button } from '@vet/ui'

/** A picture with pins: its own slide type, so the pins are drawn on it and move with it as it zooms. */
interface PinnedSlide extends GenericSlide {
  type: 'pinned'
  src: string
  alt: string
  pins: PicturePin[]
  preview?: string
}

declare module 'yet-another-react-lightbox' {
  interface SlideTypes {
    pinned: PinnedSlide
  }
  /** A small WebP of the picture, for its thumbnail in the strip. */
  interface SlideImage {
    preview?: string
  }
}

/** The words of the lightbox, as the app's own large view says them (`image-zoom.tsx`). */
const LABELS = {
  Previous: 'Ảnh trước',
  Next: 'Ảnh sau',
  Close: 'Đóng',
  Lightbox: 'Xem ảnh lớn',
  'Photo gallery': 'Ảnh',
  Carousel: 'Dãy ảnh',
  Slide: 'Ảnh',
  '{index} of {total}': 'Ảnh {index} / {total}',
  'Zoom in': 'Phóng to',
  'Zoom out': 'Thu nhỏ',
  Thumbnails: 'Các ảnh của lần này',
  Caption: 'Chú thích',
}

const none = () => null

/** A picture of the strip: its small copy, or the picture itself when the copy does not load. */
function StripThumb({ src, preview }: { src: string; preview?: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <img
      src={preview && !failed ? preview : src}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      className="size-full object-cover"
      onError={() => setFailed(true)}
    />
  )
}
/** A key typed into a field is text there, not a decision. */
const typedIn = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
/** How far a picture with pins zooms: its pins keep their size on screen, and a small picture stays sharp enough. */
const PINNED_MAX_ZOOM = 3

/**
 * The pictures of one round (or of the brief) large, from `index`: zoom with the buttons, the wheel or a double click,
 * and the arrow keys, the side buttons or the strip of thumbnails move between them; Escape closes it. Each says its
 * name at the top; a video of the round plays in place. A picture with pins shows them numbered, read only. With a
 * `review`, the toolbar (and the keys A and R) offers the decisions on the round. Loaded only when a picture is pressed.
 */
export default function DesignLightbox({
  pictures,
  index,
  onClose,
  review,
}: {
  pictures: { url: string; preview?: string; label: string; pins?: PicturePin[] }[]
  index: number
  onClose: () => void
  review?: Review
}) {
  // Fixed while it is open: new slides send the lightbox back to `index` and drop the zoom on every render of the sheet.
  const [slides] = useState<Slide[]>(() =>
    pictures.map((picture): Slide => {
      const video = videoType(picture.url)
      if (video) return { type: 'video', title: picture.label, sources: [{ src: picture.url, type: video }] }
      const { preview } = picture
      if (picture.pins?.length) return { type: 'pinned', src: picture.url, alt: picture.label, title: picture.label, pins: picture.pins, preview }
      return { src: picture.url, alt: picture.label, title: picture.label, preview }
    }),
  )
  const single = slides.length < 2
  // The lightbox closes before a decision runs, so its result shows on the sheet or the board under it.
  const decide = (run?: () => void) => {
    if (!run) return
    onClose()
    run()
  }
  const latest = useRef({ review, decide })
  useEffect(() => {
    latest.current = { review, decide }
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.repeat || typedIn(event.target)) return
      const { review: offered, decide: run } = latest.current
      const action = { a: offered?.onApprove, r: offered?.onReturn }[event.key.toLowerCase()]
      if (!action) return
      event.preventDefault()
      run(action)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const decisions = [
    review?.onReturn ? (
      <Button key="return" size="sm" aria-keyshortcuts="R" className="my-2 mr-2 mobile:h-11" onClick={() => decide(review.onReturn)}>
        Trả sửa
      </Button>
    ) : null,
    review?.onApprove ? (
      <Button key="approve" size="sm" variant="primary" aria-keyshortcuts="A" className="my-2 mr-2 mobile:h-11" onClick={() => decide(review.onApprove)}>
        Duyệt
      </Button>
    ) : null,
  ].filter(Boolean)
  return (
    <Lightbox
      open
      close={onClose}
      index={index}
      slides={slides}
      // The strip of thumbnails only when there is more than one file to move between.
      plugins={single ? [Zoom, Video, Captions] : [Zoom, Video, Thumbnails, Captions]}
      video={{ controls: true, playsInline: true, preload: 'metadata' }}
      thumbnails={{ border: 1, borderRadius: 6, padding: 0, gap: 8, width: 96, height: 64, imageFit: 'cover', vignette: false }}
      // `maxZoom` holds for the custom slide types only; an image slide's comes from its own size.
      zoom={{ scrollToZoom: true, supports: ['pinned'], maxZoom: PINNED_MAX_ZOOM }}
      labels={LABELS}
      // A click on the dark space around the picture closes it, as Escape and the close button do.
      controller={{ closeOnBackdropClick: true }}
      toolbar={{ buttons: [...decisions, 'close'] }}
      carousel={{ finite: true, imageProps: { referrerPolicy: 'no-referrer' } }}
      render={{
        ...(single ? { buttonPrev: none, buttonNext: none } : {}),
        // A video keeps the default play icon; a picture, pinned or not, is its own thumbnail.
        thumbnail: ({ slide }) =>
          slide.type === 'video' ? undefined : <StripThumb src={slide.src} preview={slide.preview} />,
        slide: ({ slide, rect, offset, zoom }) =>
          slide.type === 'pinned' ? (
            <div className="relative inline-block">
              <img
                src={slide.src}
                alt={slide.alt}
                referrerPolicy="no-referrer"
                draggable={false}
                style={{ display: 'block', maxWidth: rect.width, maxHeight: rect.height }}
              />
              {slide.pins.map((pin) => (
                <span
                  key={pin.n}
                  // The slide is scaled by the zoom (on the current slide only): the pin is scaled back, so it stays 24px.
                  style={{
                    left: `${pin.x * 100}%`,
                    top: `${pin.y * 100}%`,
                    transform: `translate(-50%, -50%) scale(${offset === 0 ? 1 / (zoom ?? 1) : 1})`,
                  }}
                  className="pointer-events-none absolute flex size-6 items-center justify-center rounded-full border-2 border-surface bg-accent text-[12px] font-semibold text-on-accent shadow"
                >
                  <span aria-hidden>{pin.n}</span>
                  <span className="sr-only">{`Ghim ${pin.n}: ${pin.note}`}</span>
                </span>
              ))}
            </div>
          ) : undefined,
      }}
      // The sheet under it is a modal that turns pointer events off everywhere outside itself.
      styles={{ root: { pointerEvents: 'auto' } }}
    />
  )
}
