import { Images, List, Table2 } from 'lucide-react'
import { Segmented } from './segmented'

export type Look = 'list' | 'gallery' | 'grid'

/** How the Board shows its tasks. `grid`: the grid of the Creative Lead, only for who may open it. */
export function LookSwitch({ value, mayGrid, onChange }: { value: Look; mayGrid: boolean; onChange: (look: Look) => void }) {
  return (
    <Segmented<Look>
      strong
      label="Cách xem"
      value={value}
      onChange={onChange}
      options={[
        { key: 'list', label: 'Danh sách', icon: List },
        { key: 'gallery', label: 'Ảnh', icon: Images },
        ...(mayGrid ? [{ key: 'grid' as const, label: 'Lưới', icon: Table2 }] : []),
      ]}
    />
  )
}
