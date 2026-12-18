import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslocoService } from '@jsverse/transloco';
import { ApiService, type Row } from '../../core/api/api.service';
import { formatMoney } from '../../shared/format';
import { read } from '../../shared/values';

const STEPS = ['requested', 'in_review', 'approved', 'ready', 'completed'];

interface Order {
  id: string;
  number: string;
  date: string;
  branch: string;
  status: string;
  total: string;
  reached: number;
  items: string[];
}

@Component({
  selector: 'app-my-orders-page',
  imports: [MatIcon],
  template: `
    <section class="orders">
      <h1 class="orders__title">{{ t('screens.my_orders') }}</h1>

      <ul class="orders__list">
        @for (order of orders(); track order.id) {
          <li class="order">
            <header class="order__header">
              <span class="order__number">{{ order.number }}</span>
              <span class="order__meta">{{ order.date }} · {{ order.branch }}</span>
              <strong class="order__total">{{ money(order.total) }}</strong>
            </header>
            <p class="order__items">{{ order.items.join(', ') }}</p>
            @if (order.status === 'cancelled') {
              <p class="order__cancelled">{{ t('enums.cancelled') }}</p>
            } @else {
              <ol class="track">
                @for (step of steps; track step; let index = $index) {
                  <li class="track__step" [class.track__step--done]="index <= order.reached" [attr.aria-current]="index === order.reached ? 'step' : null">
                    <span class="track__dot">
                      @if (index <= order.reached) {
                        <mat-icon class="track__check">check</mat-icon>
                      }
                    </span>
                    {{ t('enums.' + step) }}
                  </li>
                }
              </ol>
            }
          </li>
        } @empty {
          <li class="orders__empty">{{ t('messages.no_orders') }}</li>
        }
      </ul>
    </section>
  `,
  styleUrl: './my-orders.page.scss',
})
export class MyOrdersPage {
  private readonly api = inject(ApiService);
  private readonly transloco = inject(TranslocoService);

  readonly active = input(false);
  protected readonly orders = signal<Order[]>([]);
  protected readonly steps = STEPS;
  protected readonly t = (key: string) => this.transloco.translate(key);
  protected readonly money = (value: string) => formatMoney(value);

  constructor() {
    effect(() => {
      if (this.active()) untracked(() => void this.load());
    });
  }

  private async load() {
    const page = await this.api.get<{ data: Row[] }>('/orders', { limit: 50 });
    this.orders.set(
      page.data.map((order) => ({
        id: order.id,
        number: String(order['number']),
        date: String(order['created_at']).slice(0, 10),
        branch: String(read(order, 'branches.name')),
        status: String(order['order_status']),
        total: String(order['total']),
        reached: STEPS.indexOf(String(order['order_status'])),
        items: ((order['sale_items'] as Row[]) ?? []).map(
          (item) => `${Number(item['quantity'])} × ${read(item, 'product_presentations.products.name')}`,
        ),
      })),
    );
  }
}
