import { Component, computed, effect, inject, input, linkedSignal, output, untracked } from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatPaginator } from '@angular/material/paginator';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslocoService } from '@jsverse/transloco';
import { AuthStore } from '../core/auth/auth.store';
import { formatCell, toneOf } from './format';
import type { Action, Column, Values } from './model';
import { read } from './values';

export interface RowAction {
  action: Action;
  row: Values;
}

@Component({
  selector: 'app-data-table',
  imports: [MatIconButton, MatIcon, MatTooltip, MatPaginator],
  template: `
    <div class="data-table data-table__wrapper">
      <table class="data-table__table">
        @if (caption()) {
          <caption class="visually-hidden">{{ caption() }}</caption>
        }
        <thead>
          <tr>
            @for (column of columns(); track column.key) {
              <th class="data-table__head" [class.data-table__head--numeric]="numeric(column)" scope="col">{{ label(column) }}</th>
            }
            @if (actions().length) {
              <th class="data-table__head" scope="col">{{ t('fields.actions') }}</th>
            }
          </tr>
        </thead>
        <tbody>
          @for (row of pageRows(); track row['id'] ?? $index) {
            <tr class="data-table__row">
              @for (column of columns(); track column.key) {
                <td class="data-table__cell" [class.data-table__cell--numeric]="numeric(column)" [attr.data-label]="label(column)">
                  @if (column.type === 'enum') {
                    <span class="badge" [class]="'badge badge--' + tone(row, column)">{{ cell(row, column) }}</span>
                  } @else if ($first && isName(column)) {
                    <span class="data-table__primary">
                      <span class="data-table__initial" aria-hidden="true">{{ cell(row, column).charAt(0).toUpperCase() }}</span>
                      {{ cell(row, column) }}
                    </span>
                  } @else {
                    {{ cell(row, column) }}
                  }
                </td>
              }
              @if (actions().length) {
                <td class="data-table__cell data-table__cell--actions">
                  @for (action of actions(); track action.id) {
                    @if (!action.visible || action.visible($any(row))) {
                      <button
                        matIconButton
                        type="button"
                        [class.tone--danger]="action.danger"
                        [matTooltip]="t('actions.' + action.id)"
                        [attr.aria-label]="t('actions.' + action.id)"
                        (click)="run.emit({ action, row })"
                      >
                        <mat-icon>{{ action.icon }}</mat-icon>
                      </button>
                    }
                  }
                </td>
              }
            </tr>
          }
        </tbody>
      </table>
      @if (!rows().length) {
        <div class="data-table__empty">
          <mat-icon class="data-table__empty-icon" aria-hidden="true">{{ emptyIcon() }}</mat-icon>
          <p>{{ t('messages.empty') }}</p>
        </div>
      }
      @if (rows().length > pageSize) {
        <mat-paginator
          class="data-table__paginator"
          [length]="rows().length"
          [pageSize]="pageSize"
          [pageIndex]="pageIndex()"
          [hidePageSize]="true"
          [showFirstLastButtons]="true"
          (page)="pageIndex.set($event.pageIndex)"
        />
      }
    </div>
  `,
})
export class DataTable {
  private readonly transloco = inject(TranslocoService);
  private readonly auth = inject(AuthStore);

  readonly columns = input.required<Column[]>();
  readonly rows = input.required<Values[]>();
  readonly actions = input<Action[]>([]);
  readonly caption = input('');
  readonly emptyIcon = input('inbox');
  readonly resetKey = input('');
  readonly run = output<RowAction>();
  /** The user is on the last loaded page. */
  readonly lastPage = output<void>();

  protected readonly pageSize = 10;
  private readonly pageCount = computed(() => Math.max(1, Math.ceil(this.rows().length / this.pageSize)));
  /** Survives a reload; goes back to the start when the search or filter changes. */
  protected readonly pageIndex = linkedSignal<{ key: string; pages: number }, number>({
    source: () => ({ key: this.resetKey(), pages: this.pageCount() }),
    computation: ({ key, pages }, previous) =>
      previous && previous.source.key === key ? Math.min(previous.value, pages - 1) : 0,
  });
  protected readonly pageRows = computed(() => {
    const start = this.pageIndex() * this.pageSize;
    return this.rows().slice(start, start + this.pageSize);
  });

  constructor() {
    effect(() => {
      if (this.rows().length && this.pageIndex() === this.pageCount() - 1) untracked(() => this.lastPage.emit());
    });
  }

  protected readonly t = (key: string) => this.transloco.translate(key);
  protected readonly numeric = (column: Column) => column.type === 'money' || column.type === 'number';
  protected readonly isName = (column: Column) => column.key.endsWith('name');
  protected readonly label = (column: Column) => this.t(`fields.${column.label ?? column.key.split('.').at(-1)}`);
  protected readonly tone = (row: Values, column: Column) => toneOf(read(row, column.key));

  protected cell(row: Values, column: Column) {
    return formatCell(row, column, {
      currency: this.auth.currency(),
      timeZone: this.auth.profile()?.tenant.timezone,
      translate: this.t,
    });
  }
}
