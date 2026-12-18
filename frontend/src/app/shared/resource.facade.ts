import { computed, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { ApiService, type Page, type Row } from '../core/api/api.service';
import { AuthStore } from '../core/auth/auth.store';
import { NotifyService } from '../core/notify/notify.service';
import { Dialogs } from './dialogs';
import type { Action, Context, Resource } from './model';
import { toPayload } from './values';

/** State and commands of one list screen. */
@Injectable()
export class ResourceFacade {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthStore);
  private readonly dialogs = inject(Dialogs);
  private readonly transloco = inject(TranslocoService);
  private readonly notify = inject(NotifyService);
  private readonly router = inject(Router);

  private resource!: Resource;
  private query = '';
  private request = 0;

  readonly rows = signal<Row[]>([]);
  readonly cursor = signal<string | null>(null);
  readonly loading = signal(false);
  readonly hasMore = computed(() => !!this.cursor());

  private get context(): Context {
    return { api: this.api, branchId: this.auth.branchId()! };
  }

  allowed(actions: Action[] = []) {
    return actions.filter((a) => this.auth.can(a.permission, a.global));
  }

  async load(resource: Resource, search = this.query) {
    this.resource = resource;
    this.query = search;
    await this.fetch(null);
  }

  more() {
    if (!this.cursor() || this.loading()) return Promise.resolve();
    return this.fetch(this.cursor());
  }

  async execute(action: Action, row: Row = { id: '' }) {
    const title = this.transloco.translate(`actions.${action.id}`);
    const context = this.context;
    if (action.screen) {
      await this.router.navigate(['/', action.screen]);
      return;
    }
    if (action.show) {
      this.dialogs.detail(title, await action.show(context, row));
      return;
    }
    let done: boolean | undefined;
    if (action.form) {
      const spec = await action.form(context, row);
      done = await this.dialogs.form({
        ...spec,
        title,
        submit: (values) => action.run!(context, toPayload(spec.fields, values, spec.value), row),
      });
    } else if (await this.dialogs.confirm(title)) {
      await action.run!(context, {}, row);
      done = true;
    }
    if (!done) return;
    this.notify.success(this.transloco.translate(`done.${action.id}`));
    await this.fetch(null);
  }

  /** Loads up to five API pages at once; the table pages through them locally. */
  private async fetch(cursor: string | null) {
    const request = ++this.request;
    this.loading.set(true);
    try {
      const data: Row[] = [];
      let next = cursor;
      let batches = 0;
      do {
        const page: Page | Row[] = await this.api.get<Page | Row[]>(this.resource.endpoint, {
          ...this.resource.params?.(this.context),
          ...(this.query && { q: this.query }),
          limit: 100,
          cursor: next,
        });
        // A slower, older response must not overwrite a newer one.
        if (request !== this.request) return;
        data.push(...(Array.isArray(page) ? page : page.data));
        next = Array.isArray(page) ? null : page.next_cursor;
      } while (next && ++batches < 5);
      this.rows.update((rows) => (cursor ? [...rows, ...data] : data));
      this.cursor.set(next);
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }
}
