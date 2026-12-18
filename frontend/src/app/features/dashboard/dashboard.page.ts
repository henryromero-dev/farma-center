import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { ApiService, type Row } from '../../core/api/api.service';
import { AuthStore } from '../../core/auth/auth.store';
import { screenById } from '../../core/workspace/screens';
import { formatMoney } from '../../shared/format';
import { read } from '../../shared/values';
import { calendarWeeks, change, expiryBuckets, fillDays, heat, previousPeriod, share, type Lot } from './dashboard.data';

interface Summary {
  from: string;
  to: string;
  sales_count: number;
  sales_total: string;
  refunds_total: string;
  by_day: { day: string; sales: number; total: string }[];
  by_method: { method: string; total: string }[];
  top_products: { name: string; units: string; total: string }[];
}

interface Alerts {
  low_stock: Row[];
  expiring: Row[];
}

const QUICK = ['pos', 'receipts', 'stock', 'transfers'];
/** 2024-01-01 was a Monday. */
const WEEKDAYS = Array.from({ length: 7 }, (_, i) =>
  new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, i + 1))),
);

@Component({
  selector: 'app-dashboard-page',
  imports: [MatIcon, MatTooltip],
  templateUrl: './dashboard.page.html',
  styleUrl: './dashboard.page.scss',
})
export class DashboardPage {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  protected readonly auth = inject(AuthStore);

  readonly active = input(false);
  private readonly summary = signal<Summary | null>(null);
  private readonly previous = signal<Summary | null>(null);
  private readonly alerts = signal<Alerts | null>(null);

  protected readonly weekdays = WEEKDAYS;
  protected readonly t = (key: string, params?: object) => this.transloco.translate(key, params);
  protected readonly money = (value: string | number) => formatMoney(value);
  protected readonly compact = (value: number) =>
    new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  protected readonly date = (value: string) =>
    new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(value.slice(0, 10)));

  protected readonly greeting = computed(() => {
    const hour = new Date().getHours();
    const key = hour < 12 ? 'good_morning' : hour < 19 ? 'good_afternoon' : 'good_evening';
    return this.t(`messages.${key}`, { name: this.auth.profile()?.full_name.split(' ')[0] });
  });

  private readonly days = computed(() => {
    const data = this.summary();
    return data ? fillDays(data.from, data.to, data.by_day) : [];
  });
  private readonly bestTotal = computed(() => Math.max(0, ...this.days().map((d) => d.total)));
  protected readonly bars = computed(() => this.days().map((d) => ({ ...d, height: share(d.total, this.bestTotal()) })));
  protected readonly weeks = computed(() =>
    calendarWeeks(this.days()).map((week) => week.map((d) => d && { ...d, level: heat(d.total, this.bestTotal()) })),
  );
  protected readonly bestDay = computed(() => this.days().find((d) => d.total > 0 && d.total === this.bestTotal()));

  protected readonly hero = computed(() => {
    const now = this.summary();
    const before = this.previous();
    const total = (s: Summary | null) => Number(s?.sales_total ?? 0);
    const count = (s: Summary | null) => s?.sales_count ?? 0;
    const ticket = (s: Summary | null) => (count(s) ? total(s) / count(s) : 0);
    return {
      total: this.money(total(now)),
      change: change(total(now), total(before)),
      facts: [
        { label: 'sales_count', value: String(count(now)), change: change(count(now), count(before)) },
        { label: 'average_ticket', value: this.money(ticket(now)), change: change(ticket(now), ticket(before)) },
        { label: 'refunds_total', value: this.money(now?.refunds_total ?? 0), change: null },
      ],
    };
  });

  private readonly lots = computed<Lot[]>(() =>
    (this.alerts()?.expiring ?? []).map((row) => ({
      name: String(read(row, 'products.name')),
      lot: String(read(row, 'product_lots.lot_number')),
      expiry: String(read(row, 'product_lots.expiry_date')),
      quantity: Number(row['quantity']),
    })),
  );
  protected readonly buckets = computed(() => expiryBuckets(this.lots(), this.summary()?.to ?? new Date().toISOString()));
  protected readonly urgent = computed(() => [...this.lots()].sort((a, b) => a.expiry.localeCompare(b.expiry)).slice(0, 3));

  protected readonly shelves = computed(() =>
    (this.alerts()?.low_stock ?? []).slice(0, 5).map((row) => ({
      name: String(read(row, 'product.name')),
      quantity: Number(row['quantity']),
      minimum: Number(row['min_stock']),
      level: share(Number(row['quantity']), Number(row['min_stock'])),
    })),
  );

  protected readonly products = computed(() => {
    const rows = this.summary()?.top_products ?? [];
    const max = Math.max(0, ...rows.map((r) => Number(r.total)));
    return rows.slice(0, 5).map((r) => ({ ...r, percent: share(Number(r.total), max) }));
  });

  protected readonly methods = computed(() => {
    const rows = this.summary()?.by_method ?? [];
    const total = rows.reduce((sum, r) => sum + Number(r.total), 0);
    return rows
      .map((r) => ({ method: r.method, value: Number(r.total), percent: share(Number(r.total), total) }))
      .sort((a, b) => b.value - a.value);
  });

  protected readonly quick = computed(() => {
    this.auth.branchId();
    return QUICK.map((id) => screenById(id)!).filter((s) => !s.permission || this.auth.can(s.permission));
  });

  constructor() {
    effect(() => {
      this.auth.branchId();
      if (this.active()) untracked(() => void this.load());
    });
  }

  protected open(id: string) {
    void this.router.navigate(['/', id]);
  }

  private async load() {
    const branch_id = this.auth.branchId();
    const [summary, alerts] = await Promise.all([
      this.api.get<Summary>('/reports/summary', { branch_id }),
      this.auth.can('inventory:read') ? this.api.get<Alerts>('/stock/alerts', { branch_id }) : null,
    ]);
    const range = previousPeriod(summary.from, summary.to);
    const previous = await this.api.get<Summary>('/reports/summary', { branch_id, ...range });
    // The branch may have changed while waiting.
    if (branch_id !== this.auth.branchId()) return;
    this.summary.set(summary);
    this.alerts.set(alerts);
    this.previous.set(previous);
  }
}
