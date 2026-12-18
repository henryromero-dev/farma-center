import { Component, computed, effect, inject, input, linkedSignal, signal, untracked } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatProgressBar } from '@angular/material/progress-bar';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslocoService } from '@jsverse/transloco';
import type { Row } from '../core/api/api.service';
import { AuthStore } from '../core/auth/auth.store';
import { screenById } from '../core/workspace/screens';
import { DataTable, type RowAction } from './data-table';
import type { Resource } from './model';
import { ResourceFacade } from './resource.facade';
import { read } from './values';

@Component({
  selector: 'app-resource-page',
  imports: [MatButton, MatIconButton, MatIcon, MatProgressBar, MatTooltip, DataTable],
  providers: [ResourceFacade],
  template: `
    <section class="list">
      <header class="list__header">
        <span class="list__badge" aria-hidden="true"><mat-icon>{{ icon() }}</mat-icon></span>
        <div class="list__heading">
          <h1 class="list__title">
            {{ t('screens.' + resource().id) }}
            <span class="list__count">{{ facade.rows().length }}{{ facade.hasMore() ? '+' : '' }}</span>
          </h1>
          <p class="list__hint">{{ t('hints.' + resource().id) }}</p>
        </div>
        <div class="list__actions">
          @for (action of toolbar(); track action.id) {
            <button matButton="filled" type="button" (click)="facade.execute(action)">
              <mat-icon>{{ action.icon }}</mat-icon>{{ t('actions.' + action.id) }}
            </button>
          }
        </div>
      </header>

      <div class="list__card">
        <div class="list__toolbar">
          @if (resource().search) {
            <label class="list__search">
              <mat-icon aria-hidden="true">search</mat-icon>
              <input #box class="list__input" type="search" [placeholder]="t('actions.search')" [attr.aria-label]="t('actions.search')" (input)="search(box.value)" />
            </label>
          }
          <div class="chips" role="group" [attr.aria-label]="t('fields.status')">
            @if (statuses().length > 1) {
              @for (status of ['', ...statuses()]; track status) {
                <button type="button" class="chips__chip" [class.chips__chip--active]="filter() === status" [attr.aria-pressed]="filter() === status" (click)="filter.set(status)">
                  {{ status ? t('enums.' + status) : t('messages.all') }}
                </button>
              }
            }
          </div>
          <button matIconButton type="button" [matTooltip]="t('actions.refresh')" [attr.aria-label]="t('actions.refresh')" (click)="reload()">
            <mat-icon>refresh</mat-icon>
          </button>
        </div>
        @if (facade.loading()) {
          <mat-progress-bar mode="indeterminate" [attr.aria-label]="t('messages.loading')" />
        }
        <app-data-table
          [columns]="resource().columns"
          [rows]="visible()"
          [actions]="rowActions()"
          [caption]="t('screens.' + resource().id)"
          [emptyIcon]="icon()"
          [resetKey]="filter() + '|' + term()"
          (lastPage)="facade.more()"
          (run)="run($event)"
        />
      </div>
    </section>
  `,
})
export class ResourcePage {
  private readonly transloco = inject(TranslocoService);
  private readonly auth = inject(AuthStore);
  protected readonly facade = inject(ResourceFacade);

  readonly resource = input.required<Resource>();
  readonly active = input(false);

  protected readonly icon = computed(() => screenById(this.resource().id)?.icon ?? 'list');
  protected readonly toolbar = computed(() => this.facade.allowed(this.resource().actions));
  protected readonly rowActions = computed(() => this.facade.allowed(this.resource().rowActions));
  protected readonly t = (key: string, params?: object) => this.transloco.translate(key, params);
  private timer?: ReturnType<typeof setTimeout>;
  protected readonly term = signal('');

  private readonly statusKey = computed(
    () => this.resource().columns.find((c) => c.type === 'enum' && ['status', 'type', 'dispense_type', 'order_status'].includes(c.key))?.key,
  );
  /** Filtering happens here, so chips only appear once the whole list is loaded. */
  protected readonly statuses = computed(() => {
    const key = this.statusKey();
    if (!key || this.facade.hasMore()) return [];
    return [...new Set(this.facade.rows().map((row) => String(read(row, key))))];
  });
  protected readonly filter = linkedSignal<string[], string>({
    source: this.statuses,
    computation: (statuses, previous) => (previous && statuses.includes(previous.value) ? previous.value : ''),
  });
  protected readonly visible = computed(() => {
    const key = this.statusKey();
    const filter = this.filter();
    return key && filter ? this.facade.rows().filter((row) => read(row, key) === filter) : this.facade.rows();
  });

  constructor() {
    // Reloads when the tab comes back to the front or the branch changes.
    effect(() => {
      const resource = this.resource();
      this.auth.branchId();
      if (this.active()) untracked(() => void this.facade.load(resource));
    });
  }

  protected reload() {
    void this.facade.load(this.resource());
  }

  protected search(term: string) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.term.set(term.trim());
      void this.facade.load(this.resource(), term.trim());
    }, 300);
  }

  protected run({ action, row }: RowAction) {
    void this.facade.execute(action, row as Row);
  }
}
