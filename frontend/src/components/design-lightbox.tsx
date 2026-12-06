import { useState } from 'react'
import Lightbox, { type GenericSlide, type Slide } from 'yet-another-react-lightbox'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import 'yet-another-react-lightbox/styles.css'
import type { PicturePin } from '@/components/design-round-images'

/** A picture with pins: its own slide type, so the pins are drawn on it and move with it as it zooms. */
interface PinnedSlide extends GenericSlide {
  type: 'pinned'
  src: string
  alt: string
  pins: PicturePin[]
}

declare module 'yet-another-react-lightbox' {
  interface SlideTypes {
    pinned: PinnedSlide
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
}

const none = () => null
/** How far a picture with pins zooms: its pins keep their size on screen, and a small picture stays sharp enough. */
const PINNED_MAX_ZOOM = 3

/**
 * The pictures of one round (or of the brief) large, from `index`: zoom with the buttons, the wheel or a double click,
 * and the arrow keys or the side buttons move between them; Escape closes it. A picture with pins shows them numbered,
 * read only. Loaded only when a picture is pressed.
 */
export default function DesignLightbox({
  pictures,
  index,
  onClose,
}: {
  pictures: { url: string; label: string; pins?: PicturePin[] }[]
  index: number
  onClose: () => void
}) {
  // Fixed while it is open: new slides send the lightbox back to `index` and drop the zoom on every render of the sheet.
  const [slides] = useState<Slide[]>(() =>
    pictures.map((picture) =>
      picture.pins?.length ? { type: 'pinned', src: picture.url, alt: picture.label, pins: picture.pins } : { src: picture.url, alt: picture.label },
    ),
  )
  const single = slides.length < 2
  return (
    <Lightbox
      open
      close={onClose}
      index={index}
      slides={slides}
      plugins={[Zoom]}
      // `maxZoom` holds for the custom slide types only; an image slide's comes from its own size.
      zoom={{ scrollToZoom: true, supports: ['pinned'], maxZoom: PINNED_MAX_ZOOM }}
      labels={LABELS}
      carousel={{ finite: true, imageProps: { referrerPolicy: 'no-referrer' } }}
      render={{
        ...(single ? { buttonPrev: none, buttonNext: none } : {}),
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
