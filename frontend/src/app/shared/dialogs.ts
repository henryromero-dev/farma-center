import { Component, inject, Service, signal } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogActions,
  MatDialogClose,
  MatDialogContent,
  MatDialogRef,
  MatDialogTitle,
} from '@angular/material/dialog';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { AuthStore } from '../core/auth/auth.store';
import { DataTable } from './data-table';
import { FormFields } from './form-fields';
import { buildGroup } from './form-group';
import { formatCell } from './format';
import type { Column, DetailSpec, FormSpec, Values } from './model';

interface FormData extends FormSpec {
  title: string;
  submit: (values: Values) => Promise<unknown>;
}

@Component({
  imports: [ReactiveFormsModule, MatDialogTitle, MatDialogContent, MatDialogActions, MatDialogClose, MatButton, FormFields],
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <form [formGroup]="group" (ngSubmit)="save()">
      <mat-dialog-content>
        <app-form-fields [fields]="data.fields" [group]="group" [root]="group" />
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button matButton type="button" mat-dialog-close>{{ t('actions.cancel') }}</button>
        <button matButton="filled" type="submit" [disabled]="saving()">{{ t('actions.save') }}</button>
      </mat-dialog-actions>
    </form>
  `,
})
export class FormDialog {
  private readonly transloco = inject(TranslocoService);
  private readonly ref = inject(MatDialogRef);
  protected readonly data = inject<FormData>(MAT_DIALOG_DATA);
  protected readonly group = buildGroup(this.data.fields, this.data.value);
  protected readonly saving = signal(false);
  protected readonly t = (key: string) => this.transloco.translate(key);

  protected async save() {
    this.group.markAllAsTouched();
    if (this.group.invalid) return;
    this.saving.set(true);
    try {
      await this.data.submit(this.group.getRawValue() as Values);
      this.ref.close(true);
    } catch {
      // The interceptor already showed the reason; the form stays open to be fixed.
      this.saving.set(false);
    }
  }
}

@Component({
  imports: [MatDialogTitle, MatDialogContent, MatDialogActions, MatDialogClose, MatButton],
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <mat-dialog-content>{{ data.message }}</mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton type="button" mat-dialog-close>{{ data.cancel }}</button>
      <button matButton="filled" type="button" [mat-dialog-close]="true">{{ data.accept }}</button>
    </mat-dialog-actions>
  `,
})
export class ConfirmDialog {
  protected readonly data = inject<{ title: string; message: string; accept: string; cancel: string }>(MAT_DIALOG_DATA);
}

@Component({
  imports: [MatDialogTitle, MatDialogContent, MatDialogActions, MatDialogClose, MatButton, DataTable],
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <mat-dialog-content class="receipt">
      <dl class="details">
        @for (column of data.summary; track column.key) {
          <dt class="details__term">{{ t('fields.' + (column.label ?? column.key.split('.').at(-1))) }}</dt>
          <dd class="details__value">{{ cell(column) }}</dd>
        }
      </dl>
      @for (table of data.tables; track table.title) {
        <h3>{{ t('fields.' + table.title) }}</h3>
        <app-data-table [columns]="table.columns" [rows]="table.rows" />
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton type="button" (click)="print()">{{ t('actions.print') }}</button>
      <button matButton="filled" type="button" mat-dialog-close>{{ t('actions.close') }}</button>
    </mat-dialog-actions>
  `,
})
export class DetailDialog {
  private readonly transloco = inject(TranslocoService);
  private readonly auth = inject(AuthStore);
  protected readonly data = inject<DetailSpec & { title: string }>(MAT_DIALOG_DATA);
  protected readonly t = (key: string) => this.transloco.translate(key);
  protected readonly print = () => window.print();

  protected cell(column: Column) {
    return formatCell(this.data.record, column, {
      currency: this.auth.currency(),
      timeZone: this.auth.profile()?.tenant.timezone,
      translate: this.t,
    });
  }
}

@Service()
export class Dialogs {
  private readonly dialog = inject(MatDialog);
  private readonly transloco = inject(TranslocoService);

  form(data: FormData): Promise<boolean | undefined> {
    return firstValueFrom(
      this.dialog.open(FormDialog, { data, width: '720px', maxWidth: '95vw', disableClose: true }).afterClosed(),
    );
  }

  confirm(title: string): Promise<boolean | undefined> {
    const t = (key: string) => this.transloco.translate(key);
    const data = { title, message: t('messages.confirm'), accept: t('actions.confirm'), cancel: t('actions.cancel') };
    return firstValueFrom(this.dialog.open(ConfirmDialog, { data }).afterClosed());
  }

  detail(title: string, spec: DetailSpec) {
    this.dialog.open(DetailDialog, { data: { title, ...spec }, width: '800px', maxWidth: '95vw' });
  }
}
