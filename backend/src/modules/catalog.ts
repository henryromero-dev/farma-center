import { BadRequestException, ConflictException, Module } from '@nestjs/common';
import { z } from 'zod';
import { crudController } from '../common/crud.js';
import { db, must } from '../common/db.js';
import { date, id, money, quantity, text } from '../common/http.js';
import { nameOnly, presentationInfo } from '../common/includes.js';

const named = (path: string, model: string) =>
  crudController({ path, model, permission: 'catalog', shape: { name: text }, search: ['name'] });

const inUse = async (model: string, where: object, message: string) => {
  if (await (db() as any)[model].count({ where: { ...where, deleted_at: null } })) {
    throw new ConflictException(message);
  }
};

const Categories = crudController({
  path: 'categories',
  model: 'categories',
  permission: 'catalog',
  shape: { name: text, parent_id: id.nullish() },
  search: ['name'],
  filters: ['parent_id'],
  include: { categories: nameOnly },
  refs: { parent_id: 'categories' },
  beforeUpdate: async (data, row) => {
    for (let parent = data.parent_id; parent; parent = (await must('categories', parent, true)).parent_id) {
      if (parent === row.id) throw new BadRequestException('A category cannot be its own ancestor');
    }
  },
  beforeDelete: (row) => inUse('categories', { parent_id: row.id }, 'It has subcategories'),
});

const Taxes = crudController({
  path: 'taxes',
  model: 'taxes',
  permission: 'catalog',
  shape: { name: text, rate: money.refine((v) => v.lte(1), 'The rate goes from 0 to 1') },
  search: ['name'],
  beforeDelete: (row) => inUse('products', { tax_id: row.id }, 'The tax is in use'),
});

const Products = crudController({
  path: 'products',
  model: 'products',
  permission: 'catalog',
  shape: {
    category_id: id.nullish(),
    laboratory_id: id.nullish(),
    tax_id: id.nullish(),
    sku: text,
    name: text,
    description: z.string().max(5000).nullish(),
    pharmaceutical_form: text.nullish(),
    concentration: text.nullish(),
    health_registration: text.nullish(),
    base_unit: text,
    dispense_type: z.enum(['otc', 'prescription', 'controlled']),
    requires_lot: z.boolean().optional(),
    requires_cold_chain: z.boolean().optional(),
    is_active: z.boolean().optional(),
  },
  search: ['name', 'sku'],
  filters: ['category_id', 'laboratory_id'],
  include: { categories: nameOnly, laboratories: nameOnly, taxes: nameOnly },
  refs: { category_id: 'categories', laboratory_id: 'laboratories', tax_id: 'taxes' },
  beforeUpdate: async (data, row) => {
    const changesUnits =
      (data.requires_lot !== undefined && data.requires_lot !== row.requires_lot) ||
      (data.base_unit !== undefined && data.base_unit !== row.base_unit);
    if (changesUnits && (await db().stock_movements.count({ where: { product_id: row.id } }))) {
      throw new ConflictException('Base unit and lot tracking cannot change once there are movements');
    }
  },
  beforeDelete: async (row) => {
    if (await db().stock.count({ where: { product_id: row.id, quantity: { gt: 0 } } })) {
      throw new ConflictException('The product still has stock');
    }
  },
});

const ProductIngredients = crudController({
  path: 'product-ingredients',
  model: 'product_ingredients',
  permission: 'catalog',
  shape: { product_id: id, active_ingredient_id: id, strength: text.nullish() },
  filters: ['product_id', 'active_ingredient_id'],
  include: { products: nameOnly, active_ingredients: nameOnly },
  refs: { product_id: 'products', active_ingredient_id: 'active_ingredients' },
});

const Presentations = crudController({
  path: 'product-presentations',
  model: 'product_presentations',
  permission: 'catalog',
  shape: {
    product_id: id,
    name: text,
    units_per_presentation: quantity,
    barcode: text.nullish(),
    sale_price: money,
    is_default: z.boolean().optional(),
  },
  search: ['name', 'barcode'],
  filters: ['product_id'],
  include: { products: nameOnly },
  refs: { product_id: 'products' },
  beforeUpdate: async (data, row) => {
    const changes =
      (data.product_id && data.product_id !== row.product_id) ||
      (data.units_per_presentation && !data.units_per_presentation.equals(row.units_per_presentation));
    const used = () =>
      Promise.resolve()
        .then(async () => (await db().sale_items.count({ where: { presentation_id: row.id } })) ||
          (await db().purchase_order_items.count({ where: { presentation_id: row.id } })) ||
          (await db().goods_receipt_items.count({ where: { presentation_id: row.id } })));
    if (changes && (await used())) {
      throw new ConflictException('The presentation already has operations: create a new one');
    }
  },
});

const BranchProducts = crudController({
  path: 'branch-products',
  model: 'branch_products',
  permission: 'inventory',
  branchScoped: true,
  shape: {
    branch_id: id,
    product_id: id,
    min_stock: money.optional(),
    max_stock: money.nullish(),
    shelf_location: text.nullish(),
  },
  filters: ['branch_id', 'product_id'],
  include: { branches: nameOnly, products: nameOnly },
  refs: { branch_id: 'branches', product_id: 'products' },
});

const BranchPrices = crudController({
  path: 'branch-prices',
  model: 'branch_prices',
  permission: 'catalog',
  branchScoped: true,
  shape: { branch_id: id, presentation_id: id, sale_price: money },
  filters: ['branch_id', 'presentation_id'],
  include: { branches: nameOnly, product_presentations: presentationInfo },
  refs: { branch_id: 'branches', presentation_id: 'product_presentations' },
});

const Suppliers = crudController({
  path: 'suppliers',
  model: 'suppliers',
  permission: 'purchases',
  shape: {
    name: text,
    tax_id: text.nullish(),
    contact_name: text.nullish(),
    email: z.email().nullish(),
    phone: text.nullish(),
    address: text.nullish(),
    payment_terms_days: z.number().int().min(0).max(365).optional(),
    is_active: z.boolean().optional(),
  },
  search: ['name', 'tax_id'],
});

const Customers = crudController({
  path: 'customers',
  model: 'customers',
  permission: 'customers',
  shape: {
    full_name: text,
    document_type: text.nullish(),
    document_number: text.nullish(),
    tax_id: text.nullish(),
    email: z.email().nullish(),
    phone: text.nullish(),
    address: text.nullish(),
    birth_date: date.nullish(),
    credit_limit: money.optional(),
  },
  search: ['full_name', 'document_number', 'phone'],
});

@Module({
  controllers: [
    Categories,
    named('laboratories', 'laboratories'),
    named('active-ingredients', 'active_ingredients'),
    Taxes,
    Products,
    ProductIngredients,
    Presentations,
    BranchProducts,
    BranchPrices,
    Suppliers,
    Customers,
  ],
})
export class CatalogModule {}
