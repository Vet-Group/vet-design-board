import { describe, expect, it } from 'vitest'
import { historyNote } from './design-board-api'

const nameOf = (user: string) => ({ 'a@vet.test': 'Designer A', 'b@vet.test': 'Designer B' })[user] ?? user

describe('historyNote', () => {
  it('names the fields of a move by their labels and its values by their words', () => {
    expect(historyNote('prioritized', 'priority: 0 → 1', nameOf)).toBe('Mức ưu tiên: Bình thường → Cao')
    expect(historyNote('updated', 'quantity: 1 → 2, reference_links', nameOf)).toBe('Số lượng: 1 → 2, Link tham khảo')
    expect(historyNote('updated', 'theme, request_text, reference_files +2', nameOf)).toBe('Chủ đề, Yêu cầu thiết kế, Ảnh tham khảo +2')
    expect(historyNote('updated', 'quantity: None → 3', nameOf)).toBe('Số lượng: — → 3')
    expect(historyNote('annotated', 'creative_ratio:  → redesign_70', nameOf)).toBe('Mức sáng tạo: — → Redesign trên 70%')
    expect(historyNote('annotated', 'has_sales:  → 1', nameOf)).toBe('Có Sales: Không → Có')
    expect(historyNote('annotated', 'has_sales: 1 → 0', nameOf)).toBe('Có Sales: Có → Không')
  })

  it('names the designers of an assignment, and says "Chưa giao" for none', () => {
    expect(historyNote('assigned', 'designer:  → a@vet.test', nameOf)).toBe('Designer: Chưa giao → Designer A')
    expect(historyNote('assigned', 'designer: a@vet.test → b@vet.test', nameOf)).toBe('Designer: Designer A → Designer B')
    expect(historyNote('claimed', 'designer:  → a@vet.test', nameOf)).toBe('Designer: Chưa giao → Designer A')
  })

  it('leaves out the category ids a category change writes', () => {
    expect(historyNote('updated', 'category: 3k53falk6r → 3kb7prs5ic, quantity: 1 → 2', nameOf)).toBe('Loại thiết kế, Số lượng: 1 → 2')
    expect(historyNote('category_changed', '3k53falk6r → 3kb7prs5ic', nameOf)).toBeNull()
  })

  it('shows a person\'s text and a note it cannot read as written', () => {
    expect(historyNote('paused', 'priority: chờ khách', nameOf)).toBe('priority: chờ khách')
    expect(historyNote('updated', 'something_new: 1 → 2', nameOf)).toBe('something_new: 1 → 2')
    expect(historyNote('updated', null, nameOf)).toBeNull()
  })

  it('names the Lark columns an import brought over, never by their keys', () => {
    expect(historyNote('imported', 'request_text', nameOf)).toBe('Yêu cầu thiết kế')
    expect(historyNote('imported', 'deadline, has_sales, request_text', nameOf)).toBe('Hạn, Có Sales, Yêu cầu thiết kế')
    expect(historyNote('imported', 'designer, legacy_data, legacy_designer_code, sku: A-1 → A-2', nameOf)).toBe('Designer, SKU: A-1 → A-2')
    expect(historyNote('imported', 'legacy_data, legacy_designer_code', nameOf)).toBeNull()
  })
})

describe('the category of an order task in its history', () => {
  it('is named on a claim or a hand-in, and only titled on another move', () => {
    const nameOf = (user: string) => user
    expect(historyNote('claimed', 'category:  → Đổi tên', nameOf)).toBe('Loại thiết kế: — → Đổi tên')
    expect(historyNote('file_waits', 'category: Đổi tên → Ghép ảnh', nameOf)).toBe('Loại thiết kế: Đổi tên → Ghép ảnh')
    expect(historyNote('file_linked', 'category: Đổi tên → Ghép ảnh', nameOf)).toBe('Loại thiết kế: Đổi tên → Ghép ảnh')
    expect(historyNote('updated', 'category: CAT-1 → CAT-2', nameOf)).toBe('Loại thiết kế')
  })
})
