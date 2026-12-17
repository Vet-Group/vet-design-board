/** What the design catalog reads and sends (`vet_design_board/screens/design_catalog.py`). */

export interface DesignSupplierRef {
  supplier: string
  ref: string
}

/** One design category, with its suppliers' codes. */
export interface DesignCategoryRow {
  name: string
  category_name: string
  design_kind: string | null
  product: string | null
  /** Fulfillment has set its code under the new codes (`set_product_code`). */
  product_confirmed: 0 | 1
  group_name: string | null
  difficulty: string | null
  points: number
  avg_time: string | null
  rules: string | null
  /** The URL of its picture. */
  image: string | null
  active: 0 | 1
  supplier_refs: DesignSupplierRef[]
}

export interface DesignProductRow {
  /** The product code, which starts a SKU. */
  name: string
  label: string | null
  for_video: 0 | 1
  active: 0 | 1
  /** The Fulfillment product line the code belongs to; none for video and mockup codes. */
  product_line: string | null
}

export interface DesignProductLine {
  name: string
  title: string
}

export interface DesignCatalogOptions {
  products: DesignProductRow[]
  /** The group names categories use. */
  groups: string[]
  /** The product lines to pick from; empty for who may not change the products. */
  lines: DesignProductLine[]
  /** What the person may change: the categories and their points (Creative Lead), the product codes (Fulfillment). */
  can: { categories: boolean; products: boolean }
}

/**
 * Before a change of a category: the open tasks that will copy new points at approval, the approved ones a revision
 * needs the category in use and with the same product for, and the changes of the points before.
 */
export interface DesignPointsImpact {
  waiting: number
  done: number
  history: { at: string; by: string; old: number; new: number }[]
}

/** The filters of the category list; a key left out is no filter (`design_catalog.FILTERS`). */
export interface DesignCategoryFilters {
  product?: string
  product_confirmed?: 0 | 1
  group_name?: string
  active?: 0 | 1
}

/** The fields `save_category` takes; only those given change. */
export interface DesignCategoryValues {
  category_name?: string
  design_kind?: string
  product?: string
  group_name?: string
  difficulty?: string
  points?: number
  avg_time?: string
  rules?: string
  /** Empty removes the picture. */
  image?: string
  active?: 0 | 1
  supplier_refs?: DesignSupplierRef[]
}

export interface DesignProductValues {
  product_code?: string
  label?: string
  for_video?: 0 | 1
  active?: 0 | 1
  product_line?: string
}

/** What `set_product_code` did: the code the categories took, whether it was made, and the codes no category uses now. */
export interface DesignProductCodeResult {
  product: string
  created: boolean
  moved: number
  turned_off: string[]
}

/** One design store, with the channel store whose orders it takes (`design_catalog.stores`). */
export interface DesignStoreRow {
  name: string
  store_code: string
  label: string
  /** `legacy`: its tasks are still on Lark; `live`: opened on the ERP; `closed`: takes no new task. */
  status: 'legacy' | 'live' | 'closed'
  partner: 0 | 1
  internal: 0 | 1
  channel_store: string | null
}

export interface DesignChannelStore {
  name: string
  display_name: string | null
}

/** The stores the person reads, and the channel stores a Creative Lead may link one to (empty for the others). */
export interface DesignStoreList {
  rows: DesignStoreRow[]
  channel_stores: DesignChannelStore[]
  /** Only a person with every store unlinks a design store. */
  can_unlink: boolean
}
