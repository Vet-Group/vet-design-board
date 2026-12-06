import { useState } from 'react'
import Lightbox, { type GenericSlide, type Slide } from 'yet-another-react-lightbox'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import 'yet-another-react-lightbox/styles.css'
import type { PicturePin } from '@/components/design-round-images'

/** A picture with pins: its own slide type, so the pins are drawn on it and zoom with it. */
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
      zoom={{ scrollToZoom: true, supports: ['pinned'] }}
      labels={LABELS}
      carousel={{ finite: true, imageProps: { referrerPolicy: 'no-referrer' } }}
      render={{
        ...(single ? { buttonPrev: none, buttonNext: none } : {}),
        slide: ({ slide, rect }) =>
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
                  style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
                  className="pointer-events-none absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-surface bg-accent text-[12px] font-semibold text-on-accent shadow"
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
