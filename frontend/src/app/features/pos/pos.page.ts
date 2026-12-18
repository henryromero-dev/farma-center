import { Component, effect, ElementRef, inject, input, signal, untracked, viewChild } from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatOption, MatSelect } from '@angular/material/select';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { ApiService, type Row } from '../../core/api/api.service';
import { AuthStore } from '../../core/auth/auth.store';
import { NotifyService } from '../../core/notify/notify.service';
import { Dialogs } from '../../shared/dialogs';
import { formatMoney } from '../../shared/format';
import { cashSessions, saleDetail } from '../resources/sales';
import { fromCents, lineTotals } from './money';
import { PayDialog } from './pay-dialog';
import { PosFacade, type CartLine, type Payment, type ProductResult } from './pos.facade';

@Component({
  selector: 'app-pos-page',
  imports: [MatIconButton, MatIcon, MatFormField, MatLabel, MatSelect, MatOption],
  providers: [PosFacade],
  templateUrl: './pos.page.html',
  styleUrl: './pos.page.scss',
  host: { '(document:keydown.f9)': 'onCharge($event)' },
})
export class PosPage {
  protected readonly pos = inject(PosFacade);
  protected readonly auth = inject(AuthStore);
  private readonly api = inject(ApiService);
  private readonly dialog = inject(MatDialog);
  private readonly dialogs = inject(Dialogs);
  private readonly notify = inject(NotifyService);
  private readonly transloco = inject(TranslocoService);

  readonly active = input(false);

  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox');
  protected readonly highlighted = signal(0);
  protected readonly sellers = signal<string[]>([]);
  protected readonly charging = signal(false);
  protected readonly t = (key: string, params?: object) => this.transloco.translate(key, params);
  protected readonly money = (value: string | bigint) =>
    formatMoney(typeof value === 'bigint' ? fromCents(value) : value, this.auth.currency());
  protected readonly lineTotal = (line: CartLine) => this.money(lineTotals(line).total);
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    // A cart belongs to a branch: changing it starts over.
    effect(() => {
      if (this.auth.branchId()) {
        untracked(() => {
          void this.pos.start();
          void this.loadSellers();
        });
      }
    });
    effect(() => {
      if (this.active()) this.searchBox()?.nativeElement.focus();
    });
  }

  protected step(line: CartLine, delta: number) {
    const quantity = Math.max(1, Math.floor(Number(line.quantity) || 0) + delta);
    this.pos.update(line.product.presentation_id, { quantity: String(quantity) });
  }

  protected lookUp(name: string) {
    const box = this.searchBox()!.nativeElement;
    box.value = name;
    box.focus();
    void this.pos.search(name);
  }

  private async loadSellers() {
    if (!this.auth.can('sales:read')) return;
    const summary = await this.api.get<{ top_products: { name: string }[] }>('/reports/summary', { branch_id: this.auth.branchId() });
    this.sellers.set((summary.top_products ?? []).slice(0, 6).map((p) => p.name));
  }

  protected type(term: string) {
    clearTimeout(this.timer);
    this.highlighted.set(0);
    this.timer = setTimeout(() => void this.pos.search(term), 200);
  }

  /** Scanners type the code and press Enter before the debounce fires. */
  protected async enter() {
    clearTimeout(this.timer);
    const box = this.searchBox()!.nativeElement;
    const term = box.value.trim();
    if (!term) return;
    const results = await this.pos.search(term);
    const chosen = results.find((r) => r.barcode === term) ?? results[this.highlighted()];
    if (chosen) this.choose(chosen);
  }

  protected move(event: Event, step: number) {
    event.preventDefault();
    const count = this.pos.results().length;
    if (count) this.highlighted.update((i) => (i + step + count) % count);
  }

  protected choose(product: ProductResult) {
    if (Number(product.available) <= 0) return;
    this.pos.add(product);
    const box = this.searchBox()!.nativeElement;
    box.value = '';
    box.focus();
  }

  protected prescriptionsFor(line: CartLine) {
    return this.pos.prescriptionItems().filter((i) => i.productId === line.product.product_id);
  }

  protected async openRegister() {
    const action = cashSessions.actions![0];
    const context = { api: this.api, branchId: this.auth.branchId()! };
    const spec = await action.form!(context, { id: '' });
    const done = await this.dialogs.form({
      ...spec,
      title: this.t(`actions.${action.id}`),
      submit: (values) => action.run!(context, values, { id: '' }),
    });
    if (!done) return;
    this.notify.success(this.t('done.open_register'));
    await this.pos.start();
  }

  protected onCharge(event: Event) {
    if (!this.active()) return;
    event.preventDefault();
    void this.charge();
  }

  protected async charge() {
    if (!this.pos.ready() || this.charging() || this.dialog.openDialogs.length) return;
    this.charging.set(true);
    try {
      const ref = this.dialog.open(PayDialog, { data: { total: this.pos.total() }, width: '480px' });
      const payments = await firstValueFrom<Payment[] | undefined>(ref.afterClosed());
      if (!payments) return;
      const sale = await this.pos.charge(payments);
      this.notify.success(this.t('messages.sale_completed'));
      await this.pos.start();
      const context = { api: this.api, branchId: this.auth.branchId()! };
      this.dialogs.detail(this.t('messages.sale_completed'), await saleDetail(context, sale as Row));
    } catch {
      // The interceptor already explained why; the cart is kept.
    } finally {
      this.charging.set(false);
    }
  }
}
