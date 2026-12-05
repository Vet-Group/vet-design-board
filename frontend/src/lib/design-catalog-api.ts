import { useMutation, useQuery, type Mutation, type Query } from './frappe'
import type { Paged } from '@/types/catalog'
import type { DesignCatalogOptions, DesignCategoryFilters, DesignCategoryRow, DesignPointsImpact } from '@/types/design-catalog'

const SCREEN = 'vet_erp.vet_workspace.screens.design_catalog'

/** Server methods of the design catalog: its reads, and the writes of a Creative Lead. */
export const DESIGN_CATALOG_METHOD = {
  options: `${SCREEN}.options`,
  categories: `${SCREEN}.categories`,
  saveCategory: `${SCREEN}.save_category`,
  saveProduct: `${SCREEN}.save_product`,
  pointsImpact: `${SCREEN}.points_impact`,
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
