import type { Type } from '@angular/core';
import type { Resource } from '../../shared/model';

export const MENUS = [
  { id: 'orders', key: 'o' },
  { id: 'sales', key: 's' },
  { id: 'inventory', key: 'i' },
  { id: 'purchasing', key: 'p' },
  { id: 'catalog', key: 'c' },
  { id: 'admin', key: 'a' },
] as const;
export type MenuId = (typeof MENUS)[number]['id'];

export interface Loaded {
  component: Type<unknown>;
  inputs?: Record<string, unknown>;
}

export interface Screen {
  id: string;
  icon: string;
  menu?: MenuId;
  permission?: string;
  global?: boolean;
  /** Belongs to the customer area; staff screens are hidden from customers and vice versa. */
  customer?: boolean;
  load: () => Promise<Loaded>;
}

/** A screen generated from a declarative list definition. */
const list = <M>(
  id: string,
  icon: string,
  menu: MenuId,
  permission: string,
  definition: () => Promise<M>,
  pick: (module: M) => Resource,
): Screen => ({
  id,
  icon,
  menu,
  permission,
  load: async () => {
    const [page, module] = await Promise.all([import('../../shared/resource.page'), definition()]);
    return { component: page.ResourcePage, inputs: { resource: pick(module) } };
  },
});

const catalog = () => import('../../features/resources/catalog');
const inventory = () => import('../../features/resources/inventory');
const purchasing = () => import('../../features/resources/purchasing');
const sales = () => import('../../features/resources/sales');
const admin = () => import('../../features/resources/admin');

export const SCREENS: Screen[] = [
  {
    id: 'shop',
    icon: 'storefront',
    menu: 'orders',
    permission: 'orders:write',
    customer: true,
    load: async () => ({ component: (await import('../../features/orders/shop.page')).ShopPage }),
  },
  {
    id: 'my_orders',
    icon: 'local_mall',
    menu: 'orders',
    permission: 'orders:read',
    customer: true,
    load: async () => ({ component: (await import('../../features/orders/my-orders.page')).MyOrdersPage }),
  },
  {
    id: 'home',
    icon: 'dashboard',
    permission: 'sales:read',
    load: async () => ({ component: (await import('../../features/dashboard/dashboard.page')).DashboardPage }),
  },
  {
    id: 'pos',
    icon: 'point_of_sale',
    menu: 'sales',
    permission: 'sales:write',
    load: async () => ({ component: (await import('../../features/pos/pos.page')).PosPage }),
  },
  list('sales', 'receipt', 'sales', 'sales:read', sales, (m) => m.sales),
  list('order_requests', 'pending_actions', 'sales', 'sales:read', sales, (m) => m.orderRequests),
  list('cash_sessions', 'savings', 'sales', 'cash:read', sales, (m) => m.cashSessions),
  list('invoices', 'receipt_long', 'sales', 'invoices:read', sales, (m) => m.invoices),
  list('customers', 'group', 'sales', 'customers:read', sales, (m) => m.customers),
  list('prescriptions', 'medication', 'sales', 'prescriptions:read', sales, (m) => m.prescriptions),

  list('stock', 'inventory_2', 'inventory', 'inventory:read', inventory, (m) => m.stock),
  {
    id: 'alerts',
    icon: 'warning',
    menu: 'inventory',
    permission: 'inventory:read',
    load: async () => ({ component: (await import('../../features/dashboard/alerts.page')).AlertsPage }),
  },
  list('movements', 'history', 'inventory', 'inventory:read', inventory, (m) => m.movements),
  list('lots', 'event', 'inventory', 'inventory:read', inventory, (m) => m.lots),
  list('transfers', 'swap_horiz', 'inventory', 'inventory:read', inventory, (m) => m.transfers),
  list('branch_products', 'view_module', 'inventory', 'inventory:read', catalog, (m) => m.branchProducts),

  list('purchase_orders', 'shopping_cart', 'purchasing', 'purchases:read', purchasing, (m) => m.purchaseOrders),
  {
    id: 'new_purchase_order',
    icon: 'add_shopping_cart',
    menu: 'purchasing',
    permission: 'purchases:write',
    load: async () => ({ component: (await import('../../features/purchasing/order-new.page')).OrderNewPage }),
  },
  list('receipts', 'move_to_inbox', 'purchasing', 'purchases:read', purchasing, (m) => m.receipts),
  list('suppliers', 'local_shipping', 'purchasing', 'purchases:read', purchasing, (m) => m.suppliers),

  list('products', 'medication_liquid', 'catalog', 'catalog:read', catalog, (m) => m.products),
  list('presentations', 'inventory', 'catalog', 'catalog:read', catalog, (m) => m.presentations),
  list('categories', 'category', 'catalog', 'catalog:read', catalog, (m) => m.categories),
  list('laboratories', 'science', 'catalog', 'catalog:read', catalog, (m) => m.laboratories),
  list('ingredients', 'biotech', 'catalog', 'catalog:read', catalog, (m) => m.ingredients),
  list('product_ingredients', 'link', 'catalog', 'catalog:read', catalog, (m) => m.productIngredients),
  list('taxes', 'percent', 'catalog', 'catalog:read', catalog, (m) => m.taxes),
  list('branch_prices', 'sell', 'catalog', 'catalog:read', catalog, (m) => m.branchPrices),

  list('branches', 'store', 'admin', 'branches:read', admin, (m) => m.branches),
  list('registers', 'point_of_sale', 'admin', 'branches:read', admin, (m) => m.registers),
  list('users', 'person', 'admin', 'users:read', admin, (m) => m.users),
  list('roles', 'badge', 'admin', 'users:read', admin, (m) => m.roles),
  list('audit', 'policy', 'admin', 'audit:read', admin, (m) => m.audit),
  {
    id: 'settings',
    icon: 'settings',
    menu: 'admin',
    load: async () => ({ component: (await import('../../features/settings/settings.page')).SettingsPage }),
  },
];

export const screenById = (id: string) => SCREENS.find((s) => s.id === id);
