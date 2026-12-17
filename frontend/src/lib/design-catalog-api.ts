import { useMutation, useQuery, type Mutation, type Query, type Paged } from '@vet/ui'
import type { DesignCatalogOptions, DesignCategoryFilters, DesignCategoryRow, DesignPointsImpact, DesignProductCodeResult, DesignStoreList } from '../types/design-catalog'

const SCREEN = 'vet_design_board.screens.design_catalog'

/** Server methods of the design catalog: its reads, the writes of a Creative Lead, and those of Fulfillment on the product codes. */
export const DESIGN_CATALOG_METHOD = {
  options: `${SCREEN}.options`,
  categories: `${SCREEN}.categories`,
  saveCategory: `${SCREEN}.save_category`,
  saveProduct: `${SCREEN}.save_product`,
  setProductCode: `${SCREEN}.set_product_code`,
  pointsImpact: `${SCREEN}.points_impact`,
  stores: `${SCREEN}.stores`,
  setStoreChannel: `${SCREEN}.set_store_channel`,
} as const

export const DESIGN_CATALOG_PATH = '/design/catalog'

/** Rows a page of the category list holds (the server's default page). */
export const CATEGORY_PAGE = 50

export const useDesignCatalogOptions = (): Query<DesignCatalogOptions> => useQuery(DESIGN_CATALOG_METHOD.options, undefined)

export const useCategoryPage = (filters: DesignCategoryFilters, q: string, page: number, sort: string): Query<Paged<DesignCategoryRow>> =>
  useQuery(
    DESIGN_CATALOG_METHOD.categories,
    { filters: JSON.stringify(filters), q, page, page_size: CATEGORY_PAGE, order_by: sort },
    true,
    { keepPrevious: true },
  )

/** What a new value of `category`'s points reaches; asks nothing while `category` is null. */
export const usePointsImpact = (category: string | null): Query<DesignPointsImpact> =>
  useQuery(DESIGN_CATALOG_METHOD.pointsImpact, category ? { category } : undefined, category !== null)

/** `values` is the JSON of the fields that change; `image_file` the File name of a new picture the person uploaded. */
export const useSaveCategory = (): Mutation<{ values: string; name?: string; image_file?: string }, { name: string }> =>
  useMutation(DESIGN_CATALOG_METHOD.saveCategory)

export const useSaveProduct = (): Mutation<{ values: string; name?: string }, { name: string }> => useMutation(DESIGN_CATALOG_METHOD.saveProduct)

/** `categories` is the JSON of the category names; a code that does not exist yet is made with `label` and `product_line`. */
export const useSetProductCode = (): Mutation<{ categories: string; product_code: string; label?: string; product_line?: string }, DesignProductCodeResult> =>
  useMutation(DESIGN_CATALOG_METHOD.setProductCode)

/** The design stores with their channel stores; asks nothing while `enabled` is false (the tab is not open). */
export const useDesignStores = (enabled: boolean): Query<DesignStoreList> => useQuery(DESIGN_CATALOG_METHOD.stores, undefined, enabled)

/** Link the store `store` to `channel_store`, or unlink it when `channel_store` is left out or empty. */
export const useSetStoreChannel = (): Mutation<{ store: string; channel_store?: string }, { name: string; channel_store: string | null }> =>
  useMutation(DESIGN_CATALOG_METHOD.setStoreChannel)
