import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { ApiService } from '../../core/api/api.service';
import { AuthStore } from '../../core/auth/auth.store';
import { DataTable } from '../../shared/data-table';
import type { Column, Values } from '../../shared/model';

interface Alerts {
  low_stock: Values[];
  expiring: Values[];
}

@Component({
  selector: 'app-alerts-page',
  imports: [DataTable],
  template: `
    <section class="page">
      <header class="page__header">
        <h1 class="page__title">{{ t('screens.alerts') }}</h1>
      </header>
      <div class="panel">
        <h2 class="panel__header">{{ t('fields.low_stock') }}</h2>
        <app-data-table [columns]="lowColumns" [rows]="alerts().low_stock" />
      </div>
      <div class="panel">
        <h2 class="panel__header">{{ t('fields.expiring') }}</h2>
        <app-data-table [columns]="expiringColumns" [rows]="alerts().expiring" />
      </div>
    </section>
  `,
})
export class AlertsPage {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthStore);
  private readonly transloco = inject(TranslocoService);

  readonly active = input(false);
  protected readonly alerts = signal<Alerts>({ low_stock: [], expiring: [] });
  protected readonly t = (key: string) => this.transloco.translate(key);

  protected readonly lowColumns: Column[] = [
    { key: 'product.name', label: 'product' }, { key: 'quantity', type: 'number' }, { key: 'min_stock', type: 'number' },
  ];
  protected readonly expiringColumns: Column[] = [
    { key: 'products.name', label: 'product' }, { key: 'product_lots.lot_number' },
    { key: 'product_lots.expiry_date', type: 'date' }, { key: 'quantity', type: 'number' },
    { key: 'expired', type: 'boolean' },
  ];

  constructor() {
    effect(() => {
      const branch_id = this.auth.branchId();
      if (this.active()) untracked(async () => this.alerts.set(await this.api.get<Alerts>('/stock/alerts', { branch_id })));
    });
  }
}
