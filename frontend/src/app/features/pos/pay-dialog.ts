import { Component, computed, inject, signal } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogActions, MatDialogClose, MatDialogContent, MatDialogRef, MatDialogTitle } from '@angular/material/dialog';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatOption, MatSelect } from '@angular/material/select';
import { TranslocoService } from '@jsverse/transloco';
import { PAYMENT_METHODS } from '../resources/sales';
import { fromCents, toScaled } from './money';
import type { Payment } from './pos.facade';

@Component({
  imports: [
    MatDialogTitle, MatDialogContent, MatDialogActions, MatDialogClose, MatButton, MatIconButton, MatIcon,
    MatFormField, MatLabel, MatInput, MatSelect, MatOption,
  ],
  template: `
    <h2 mat-dialog-title>{{ t('actions.charge') }} · {{ data.total }}</h2>
    <mat-dialog-content>
      @for (payment of payments(); track $index; let index = $index) {
        <div class="form-grid">
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>{{ t('fields.method') }}</mat-label>
            <mat-select [value]="payment.method" (selectionChange)="set(index, { method: $event.value })">
              @for (method of methods; track method) {
                <mat-option [value]="method">{{ t('enums.' + method) }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>{{ t('fields.amount') }}</mat-label>
            <input #amount matInput inputmode="decimal" [value]="payment.amount" (input)="set(index, { amount: amount.value })" />
            @if (payments().length > 1) {
              <button matIconButton matSuffix type="button" [attr.aria-label]="t('actions.remove_line')" (click)="remove(index)">
                <mat-icon>close</mat-icon>
              </button>
            }
          </mat-form-field>
        </div>
      }
      <button matButton type="button" (click)="split()">{{ t('actions.split_payment') }}</button>

      <mat-form-field class="full-width" subscriptSizing="dynamic">
        <mat-label>{{ t('fields.cash_received') }}</mat-label>
        <input #received matInput inputmode="decimal" (input)="tendered.set(received.value)" />
      </mat-form-field>
      @if (change(); as value) {
        <p class="stat__value" aria-live="polite">{{ t('fields.change') }}: {{ value }}</p>
      }
      @if (!balanced()) {
        <p class="page__error" role="alert">{{ t('messages.payments_mismatch') }}</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton type="button" mat-dialog-close>{{ t('actions.cancel') }}</button>
      <button matButton="filled" type="button" cdkFocusInitial [disabled]="!balanced()" (click)="accept()">
        {{ t('actions.confirm') }}
      </button>
    </mat-dialog-actions>
  `,
})
export class PayDialog {
  private readonly transloco = inject(TranslocoService);
  private readonly ref = inject(MatDialogRef);
  protected readonly data = inject<{ total: string }>(MAT_DIALOG_DATA);
  protected readonly methods = PAYMENT_METHODS;
  protected readonly t = (key: string) => this.transloco.translate(key);

  protected readonly payments = signal<Payment[]>([{ method: 'cash', amount: this.data.total }]);
  protected readonly tendered = signal('');

  private readonly paid = computed(() => this.payments().reduce((sum, p) => sum + this.cents(p.amount), 0n));
  protected readonly difference = computed(() => this.cents(this.data.total) - this.paid());
  protected readonly balanced = computed(() => this.difference() === 0n);
  protected readonly change = computed(() => {
    const cash = this.payments().filter((p) => p.method === 'cash').reduce((sum, p) => sum + this.cents(p.amount), 0n);
    const change = this.cents(this.tendered()) - cash;
    return this.tendered() && change >= 0n ? fromCents(change) : '';
  });

  private cents(value: string) {
    return /^\d+(\.\d{0,2})?$/.test(value) ? toScaled(value, 2) : 0n;
  }

  protected set(index: number, changes: Partial<Payment>) {
    this.payments.update((list) => list.map((p, i) => (i === index ? { ...p, ...changes } : p)));
  }

  protected split() {
    const rest = this.difference() > 0n ? fromCents(this.difference()) : '0.00';
    this.payments.update((list) => [...list, { method: 'card', amount: rest }]);
  }

  protected remove(index: number) {
    this.payments.update((list) => list.filter((_, i) => i !== index));
  }

  protected accept() {
    this.ref.close(this.payments().filter((p) => this.cents(p.amount) > 0n));
  }
}
