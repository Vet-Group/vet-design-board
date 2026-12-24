import { describe, expect, it } from 'vitest'
import { referencePictures } from './design-reference-compare'

const LARK = [
  { field: 'lark_reference', label: 'Ảnh tham khảo', files: [{ url: 'https://files.test/lark-ref.jpg', name: 'lark-ref.jpg' }, { url: 'https://files.test/customer.jpg', name: 'customer.jpg' }] },
  { field: 'lark_original', label: 'Mẫu gốc', files: [{ url: 'https://files.test/original.png', name: 'original.png' }, { url: 'https://files.test/original.psd', name: 'original.psd' }] },
  { field: 'lark_customer_photo', label: 'Ảnh khách', files: [{ url: 'https://files.test/customer.jpeg', name: 'customer.jpeg' }] },
  { field: 'lark_result', label: 'Ảnh kết quả', files: [{ url: 'https://files.test/old-result.png', name: 'old-result.png' }] },
]

describe('referencePictures', () => {
  it('takes the brief images, then the Lark reference and original pictures, never the customer photo or its copy', () => {
    expect(referencePictures({ reference_files: ['https://files.test/brief.png'], lark_files: LARK })).toEqual([
      { url: 'https://files.test/brief.png', label: 'Ảnh tham khảo 1' },
      { url: 'https://files.test/lark-ref.jpg', label: 'Ảnh tham khảo 2' },
      { url: 'https://files.test/original.png', label: 'Mẫu gốc 1' },
    ])
  })
})
