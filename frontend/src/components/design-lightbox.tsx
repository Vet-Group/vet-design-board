import { useState } from 'react'
import Lightbox from 'yet-another-react-lightbox'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import 'yet-another-react-lightbox/styles.css'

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
 * and the arrow keys or the side buttons move between them; Escape closes it. Loaded only when a picture is pressed.
 */
export default function DesignLightbox({ pictures, index, onClose }: { pictures: { url: string; label: string }[]; index: number; onClose: () => void }) {
  // Fixed while it is open: new slides send the lightbox back to `index` and drop the zoom on every render of the sheet.
  const [slides] = useState(() => pictures.map((picture) => ({ src: picture.url, alt: picture.label })))
  const single = slides.length < 2
  return (
    <Lightbox
      open
      close={onClose}
      index={index}
      slides={slides}
      plugins={[Zoom]}
      zoom={{ scrollToZoom: true }}
      labels={LABELS}
      carousel={{ finite: true, imageProps: { referrerPolicy: 'no-referrer' } }}
      render={single ? { buttonPrev: none, buttonNext: none } : undefined}
      // The sheet under it is a modal that turns pointer events off everywhere outside itself.
      styles={{ root: { pointerEvents: 'auto' } }}
    />
  )
}
