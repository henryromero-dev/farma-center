import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { ApiService, type Row } from '../../core/api/api.service';
import { AuthStore } from '../../core/auth/auth.store';
import { NotifyService } from '../../core/notify/notify.service';
import { formatMoney } from '../../shared/format';
import { read } from '../../shared/values';
import { cartTotals, fromCents } from '../pos/money';

interface Offer {
  id: string;
  name: string;
  presentation: string;
  category: string;
  price: string;
  taxRate: string;
  /** Prescription items are sold at the counter, where the prescription is checked. */
  counterOnly: boolean;
}

interface CartLine {
  offer: Offer;
  quantity: number;
}

@Component({
  selector: 'app-shop-page',
  imports: [MatIcon],
  templateUrl: './shop.page.html',
  styleUrl: './shop.page.scss',
})
export class ShopPage {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly notify = inject(NotifyService);
  private readonly transloco = inject(TranslocoService);
  protected readonly auth = inject(AuthStore);

  readonly active = input(false);

  private readonly offers = signal<Offer[]>([]);
  protected readonly lines = signal<CartLine[]>([]);
  protected readonly term = signal('');
  protected readonly category = signal('');
  protected readonly placing = signal(false);

  protected readonly t = (key: string, params?: object) => this.transloco.translate(key, params);
  protected readonly money = (value: string | bigint) => formatMoney(typeof value === 'bigint' ? fromCents(value) : value);

  protected readonly categories = computed(() => [...new Set(this.offers().map((o) => o.category).filter(Boolean))].sort());
  protected readonly shelf = computed(() => {
    const term = this.term().toLowerCase();
    const category = this.category();
    return this.offers().filter((o) => o.name.toLowerCase().includes(term) && (!category || o.category === category));
  });
  protected readonly totals = computed(() =>
    cartTotals(this.lines().map((l) => ({ price: l.offer.price, quantity: String(l.quantity), discount: '0', taxRate: l.offer.taxRate }))),
  );

  constructor() {
    effect(() => {
      if (this.auth.branchId()) untracked(() => void this.load());
    });
  }

  protected add(offer: Offer, delta = 1) {
    this.lines.update((lines) => {
      const found = lines.find((l) => l.offer.id === offer.id);
      if (!found) return [...lines, { offer, quantity: 1 }];
      return lines
        .map((l) => (l === found ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0);
    });
  }

  protected async place() {
    if (!this.lines().length || this.placing()) return;
    this.placing.set(true);
    try {
      await this.api.post('/orders', {
        branch_id: this.auth.branchId(),
        items: this.lines().map((l) => ({ presentation_id: l.offer.id, quantity: l.quantity })),
      });
      this.lines.set([]);
      this.notify.success(this.t('messages.order_placed'));
      await this.router.navigate(['/', 'my_orders']);
    } catch {
      // The interceptor already explained why; the cart is kept.
    } finally {
      this.placing.set(false);
    }
  }

  private async load() {
    const branch_id = this.auth.branchId();
    this.lines.set([]);
    const [products, presentations, taxes, prices] = await Promise.all([
      this.api.all('/products'),
      this.api.all('/product-presentations'),
      this.api.all('/taxes'),
      this.api.all('/branch-prices', { branch_id }),
    ]);
    if (branch_id !== this.auth.branchId()) return;
    const byId = new Map<string, Row>(products.map((p) => [p.id, p]));
    const rates = new Map(taxes.map((t) => [t.id, String(t['rate'])]));
    const overrides = new Map(prices.map((p) => [String(p['presentation_id']), String(p['sale_price'])]));
    this.offers.set(
      presentations.flatMap((presentation) => {
        const product = byId.get(String(presentation['product_id']));
        if (!product || product['is_active'] === false) return [];
        return [
          {
            id: presentation.id,
            name: String(product['name']),
            presentation: String(presentation['name']),
            category: String(read(product, 'categories.name') ?? ''),
            price: overrides.get(presentation.id) ?? String(presentation['sale_price']),
            taxRate: rates.get(String(product['tax_id'])) ?? '0',
            counterOnly: product['dispense_type'] !== 'otc',
          },
        ];
      }),
    );
  }
}
