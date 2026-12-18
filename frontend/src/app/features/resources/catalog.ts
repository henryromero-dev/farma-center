import { column, crud, field, lookups, reference, required } from './common';

const simple = (id: string, endpoint: string) =>
  crud({ id, endpoint, permission: 'catalog', search: true, columns: [column('name')], fields: [required('name')] });

export const categories = crud({
  id: 'categories',
  endpoint: '/categories',
  permission: 'catalog',
  search: true,
  columns: [column('name'), column('categories.name', 'text', 'parent')],
  fields: [required('name'), reference('parent_id', lookups.category, { required: false })],
});

export const laboratories = simple('laboratories', '/laboratories');
export const ingredients = simple('ingredients', '/active-ingredients');

export const taxes = crud({
  id: 'taxes',
  endpoint: '/taxes',
  permission: 'catalog',
  search: true,
  columns: [column('name'), column('rate', 'number')],
  fields: [required('name'), required('rate', 'decimal')],
});

export const products = crud({
  id: 'products',
  endpoint: '/products',
  permission: 'catalog',
  search: true,
  columns: [
    column('sku'), column('name'), column('categories.name', 'text', 'category'),
    column('laboratories.name', 'text', 'laboratory'), column('dispense_type', 'enum'), column('is_active', 'boolean'),
  ],
  fields: [
    required('sku'),
    required('name'),
    required('base_unit'),
    required('dispense_type', 'select', { options: ['otc', 'prescription', 'controlled'] }),
    reference('category_id', lookups.category, { required: false }),
    reference('laboratory_id', lookups.laboratory, { required: false }),
    reference('tax_id', lookups.tax, { required: false }),
    field('pharmaceutical_form'),
    field('concentration'),
    field('health_registration'),
    field('description', 'textarea'),
    field('requires_lot', 'boolean'),
    field('requires_cold_chain', 'boolean'),
    field('is_active', 'boolean'),
  ],
});

export const presentations = crud({
  id: 'presentations',
  endpoint: '/product-presentations',
  permission: 'catalog',
  search: true,
  columns: [
    column('products.name', 'text', 'product'), column('name'), column('units_per_presentation', 'number'),
    column('barcode'), column('sale_price', 'money'),
  ],
  fields: [
    reference('product_id', lookups.product),
    required('name'),
    required('units_per_presentation', 'decimal'),
    field('barcode'),
    required('sale_price', 'decimal'),
    field('is_default', 'boolean'),
  ],
});

export const productIngredients = crud({
  id: 'product_ingredients',
  endpoint: '/product-ingredients',
  permission: 'catalog',
  columns: [column('products.name', 'text', 'product'), column('active_ingredients.name', 'text', 'active_ingredient'), column('strength')],
  fields: [reference('product_id', lookups.product), reference('active_ingredient_id', lookups.ingredient), field('strength')],
});

export const branchProducts = crud({
  id: 'branch_products',
  endpoint: '/branch-products',
  permission: 'inventory',
  global: false,
  branchScoped: true,
  columns: [column('products.name', 'text', 'product'), column('min_stock', 'number'), column('max_stock', 'number'), column('shelf_location')],
  fields: [reference('product_id', lookups.product), field('min_stock', 'decimal'), field('max_stock', 'decimal'), field('shelf_location')],
});

export const branchPrices = crud({
  id: 'branch_prices',
  endpoint: '/branch-prices',
  permission: 'catalog',
  global: false,
  branchScoped: true,
  columns: [
    column('product_presentations.products.name', 'text', 'product'),
    column('product_presentations.name', 'text', 'presentation'),
    column('sale_price', 'money'),
  ],
  fields: [reference('presentation_id', lookups.presentation), required('sale_price', 'decimal')],
});
