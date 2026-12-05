/** What the design catalog reads and sends (`vet_workspace/screens/design_catalog.py`). */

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
}

export interface DesignCatalogOptions {
  products: DesignProductRow[]
  /** The group names categories use. */
  groups: string[]
}

/** The filters of the category list; a key left out is no filter (`design_catalog.FILTERS`). */
export interface DesignCategoryFilters {
  product?: string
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
}
