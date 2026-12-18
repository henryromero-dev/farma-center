import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { ApiService, type Row } from '../../core/api/api.service';
import { AuthStore } from '../../core/auth/auth.store';
import { NotifyService } from '../../core/notify/notify.service';
import { TabsStore } from '../../core/workspace/tabs.store';
import { formatMoney } from '../../shared/format';
import { fromCents, lineTotals } from '../pos/money';
import { buildCatalog, byUrgency, suggestedCost, type Item, type Presentation } from './order.data';

interface Line {
  item: Item;
  presentation: Presentation;
  quantity: number;
  cost: string;
}

const COST = /^\d+(\.\d{1,4})?$/;
const DELIVERIES = [
  { id: 'tomorrow', days: 1 },
  { id: 'in_3_days', days: 3 },
  { id: 'in_a_week', days: 7 },
  { id: 'in_2_weeks', days: 14 },
];

@Component({
  selector: 'app-order-new-page',
  imports: [MatButton, MatIconButton, MatIcon],
  templateUrl: './order-new.page.html',
  styleUrl: './order-new.page.scss',
})
export class OrderNewPage {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthStore);
  private readonly tabs = inject(TabsStore);
  private readonly router = inject(Router);
  private readonly notify = inject(NotifyService);
  private readonly transloco = inject(TranslocoService);

  readonly active = input(false);

  private readonly catalog = signal<Item[]>([]);
  protected readonly suppliers = signal<Row[]>([]);
  protected readonly supplierId = signal('');
  protected readonly expected = signal('');
  protected readonly lines = signal<Line[]>([]);
  protected readonly term = signal('');
  protected readonly onlyLow = signal(false);
  protected readonly saving = signal(false);
  protected readonly deliveries = DELIVERIES.map((d) => ({ ...d, date: this.inDays(d.days) }));

  protected readonly t = (key: string, params?: object) => this.transloco.translate(key, params);
  protected readonly money = (cents: bigint) => formatMoney(fromCents(cents));

  private readonly low = computed(() => this.catalog().filter((i) => i.suggested > 0));
  protected readonly lowCount = computed(() => this.low().length);
  protected readonly shelf = computed(() => {
    const term = this.term().toLowerCase();
    const picked = new Set(this.lines().map((l) => l.item.productId));
    return (this.onlyLow() ? this.low() : this.catalog())
      .filter((i) => i.name.toLowerCase().includes(term))
      .sort(byUrgency)
      .slice(0, 40)
      .map((item) => ({ item, picked: picked.has(item.productId), level: item.minimum ? Math.min(100, (item.stock / item.minimum) * 50) : 100 }));
  });

  protected readonly rows = computed(() =>
    this.lines().map((line) => ({ ...line, total: this.lineCents(line), valid: line.quantity > 0 && COST.test(line.cost) })),
  );
  protected readonly total = computed(() => this.rows().reduce((sum, r) => sum + r.total, 0n));
  protected readonly steps = computed(() => [
    { id: 'supplier', done: !!this.supplierId() },
    { id: 'items', done: this.rows().length > 0 && this.rows().every((r) => r.valid) },
    { id: 'expected_date', done: !!this.expected() },
  ]);
  protected readonly ready = computed(() => this.steps()[0].done && this.steps()[1].done && !this.saving());

  constructor() {
    // The order belongs to a branch: changing it starts over.
    effect(() => {
      if (this.auth.branchId()) untracked(() => void this.load());
    });
  }

  protected add(item: Item) {
    const current = this.lines().find((l) => l.item.productId === item.productId);
    if (current) return this.setQuantity(item.productId, current.quantity + 1);
    const presentation = item.preferred;
    this.lines.update((lines) => [
      ...lines,
      { item, presentation, quantity: item.suggested || 1, cost: suggestedCost(item, presentation) },
    ]);
  }

  protected addAllLow() {
    const picked = new Set(this.lines().map((l) => l.item.productId));
    this.low().filter((i) => !picked.has(i.productId)).forEach((i) => this.add(i));
  }

  protected setQuantity(productId: string, quantity: number) {
    this.change(productId, { quantity: Math.max(1, Math.floor(quantity) || 1) });
  }

  protected setCost(productId: string, cost: string) {
    this.change(productId, { cost: cost.trim() });
  }

  protected setPresentation(line: Line, id: string) {
    const presentation = line.item.presentations.find((p) => p.id === id)!;
    this.change(line.item.productId, { presentation, cost: suggestedCost(line.item, presentation) });
  }

  protected remove(productId: string) {
    this.lines.update((lines) => lines.filter((l) => l.item.productId !== productId));
  }

  protected async save(send: boolean) {
    if (!this.ready()) return;
    this.saving.set(true);
    try {
      const order = await this.api.post('/purchase-orders', {
        branch_id: this.auth.branchId(),
        supplier_id: this.supplierId(),
        ...(this.expected() && { expected_date: this.expected() }),
        items: this.lines().map((l) => ({ presentation_id: l.presentation.id, quantity: l.quantity, unit_cost: l.cost })),
      });
      // If sending fails the draft is already saved, so we still leave the screen.
      const sent = send && (await this.api.post(`/purchase-orders/${order.id}/send`).then(() => true, () => false));
      this.notify.success(this.t(sent ? 'done.send' : 'done.create'));
      this.tabs.close('new_purchase_order');
      await this.router.navigate(['/', 'purchase_orders']);
    } catch {
      // The interceptor already explained why; the order stays on screen.
    } finally {
      this.saving.set(false);
    }
  }

  private change(productId: string, changes: Partial<Line>) {
    this.lines.update((lines) => lines.map((l) => (l.item.productId === productId ? { ...l, ...changes } : l)));
  }

  private lineCents(line: Line) {
    if (!COST.test(line.cost)) return 0n;
    return lineTotals({ price: line.cost, quantity: String(line.quantity), discount: '0', taxRate: '0' }).total;
  }

  private inDays(days: number) {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return new Intl.DateTimeFormat('en-CA').format(date);
  }

  private async load() {
    const branch_id = this.auth.branchId();
    this.lines.set([]);
    const stockAllowed = this.auth.can('inventory:read');
    const [suppliers, presentations, stock, settings] = await Promise.all([
      this.api.all('/suppliers'),
      this.api.all('/product-presentations'),
      stockAllowed ? this.api.all('/stock', { branch_id }) : [],
      stockAllowed ? this.api.all('/branch-products', { branch_id }) : [],
    ]);
    if (branch_id !== this.auth.branchId()) return;
    this.suppliers.set(suppliers.filter((s) => s['is_active'] !== false));
    this.catalog.set(buildCatalog(presentations, stock, settings));
  }
}
