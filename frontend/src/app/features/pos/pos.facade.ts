import { computed, inject, Injectable, signal } from '@angular/core';
import { ApiService, type Row } from '../../core/api/api.service';
import { AuthStore } from '../../core/auth/auth.store';
import { cartTotals, fromCents, type LineInput } from './money';

export interface ProductResult {
  presentation_id: string;
  presentation: string;
  product_id: string;
  name: string;
  sku: string;
  barcode: string | null;
  units_per_presentation: string;
  dispense_type: 'otc' | 'prescription' | 'controlled';
  price: string;
  tax_rate: string;
  available: string;
  next_expiry: string | null;
}

export interface CartLine extends LineInput {
  product: ProductResult;
  prescriptionItemId: string;
}

export interface Option {
  id: string;
  label: string;
}

export interface Payment {
  method: string;
  amount: string;
}

/** State of one sale being rung up. */
@Injectable()
export class PosFacade {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthStore);
  private request = 0;

  readonly results = signal<ProductResult[]>([]);
  readonly lines = signal<CartLine[]>([]);
  readonly customers = signal<Option[]>([]);
  readonly customerId = signal('');
  readonly prescriptionItems = signal<(Option & { productId: string })[]>([]);
  readonly session = signal<Row | null>(null);

  readonly totals = computed(() => cartTotals(this.lines()));
  readonly total = computed(() => fromCents(this.totals().total));
  readonly needsPrescription = computed(() => this.lines().some((l) => l.product.dispense_type !== 'otc'));
  /** Why the sale cannot be charged yet; null when it can. */
  readonly blocker = computed(() => {
    const lines = this.lines();
    if (!lines.length) return { key: 'blocked_empty', name: '' };
    const quantity = lines.find((l) => !(Number(l.quantity) > 0));
    if (quantity) return { key: 'blocked_quantity', name: quantity.product.name };
    const prescription = lines.find((l) => l.product.dispense_type !== 'otc' && !l.prescriptionItemId);
    if (!prescription) return null;
    return { key: this.customerId() ? 'blocked_prescription' : 'blocked_customer', name: prescription.product.name };
  });
  readonly ready = computed(() => !this.blocker());
  async start() {
    this.clear();
    const branch_id = this.auth.branchId();
    const sessions = await this.api.get<{ data: Row[] }>('/cash-sessions', { branch_id, limit: 100 });
    this.session.set(sessions.data.find((s) => s['status'] === 'open') ?? null);
    const customers = await this.api.all('/customers');
    this.customers.set(customers.map((c) => ({ id: c.id, label: String(c['full_name']) })));
  }

  clear() {
    this.lines.set([]);
    this.results.set([]);
    this.customerId.set('');
    this.prescriptionItems.set([]);
  }

  async search(term: string): Promise<ProductResult[]> {
    const request = ++this.request;
    const results = term.trim()
      ? await this.api.get<ProductResult[]>('/pos/products', { branch_id: this.auth.branchId(), q: term.trim() })
      : [];
    if (request === this.request) this.results.set(results);
    return results;
  }

  add(product: ProductResult) {
    const found = this.lines().find((l) => l.product.presentation_id === product.presentation_id);
    if (found) {
      this.update(product.presentation_id, { quantity: String(Number(found.quantity) + 1) });
    } else {
      const line = { product, quantity: '1', price: product.price, taxRate: product.tax_rate, discount: '0', prescriptionItemId: '' };
      this.lines.update((lines) => [...lines, line]);
    }
    this.results.set([]);
  }

  update(presentationId: string, changes: Partial<Pick<CartLine, 'quantity' | 'discount' | 'prescriptionItemId'>>) {
    this.lines.update((lines) =>
      lines.map((line) => (line.product.presentation_id === presentationId ? { ...line, ...changes } : line)),
    );
  }

  remove(presentationId: string) {
    this.lines.update((lines) => lines.filter((l) => l.product.presentation_id !== presentationId));
  }

  async selectCustomer(id: string) {
    this.customerId.set(id);
    this.prescriptionItems.set([]);
    if (!id || !this.auth.can('prescriptions:read')) return;
    const list = await this.api.all('/prescriptions', { customer_id: id });
    const details = await Promise.all(list.map((p) => this.api.get<Row>(`/prescriptions/${p.id}`)));
    if (this.customerId() !== id) return;
    this.prescriptionItems.set(
      details.flatMap((prescription) =>
        (prescription['prescription_items'] as Row[]).map((item) => ({
          id: item.id,
          productId: String(item['product_id']),
          label: `${prescription['doctor_name']} · ${String(prescription['issued_at']).slice(0, 10)} · ${item['quantity_dispensed']}/${item['quantity_prescribed']}`,
        })),
      ),
    );
  }

  charge(payments: Payment[]) {
    return this.api.post('/sales', {
      branch_id: this.auth.branchId(),
      customer_id: this.customerId() || null,
      cash_session_id: this.session()?.id ?? null,
      items: this.lines().map((line) => ({
        presentation_id: line.product.presentation_id,
        quantity: line.quantity,
        ...(Number(line.discount) > 0 && { discount: line.discount }),
        prescription_item_id: line.prescriptionItemId || null,
      })),
      payments,
    });
  }
}
