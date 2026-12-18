import { Component, inject, input } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { ApiService } from '../../core/api/api.service';
import { AuthStore } from '../../core/auth/auth.store';
import { NotifyService } from '../../core/notify/notify.service';
import { THEMES, ThemeService } from '../../core/theme.service';
import { Dialogs } from '../../shared/dialogs';
import type { Field, Values } from '../../shared/model';
import { toPayload } from '../../shared/values';

@Component({
  selector: 'app-settings-page',
  imports: [MatButton],
  template: `
    <section class="page">
      <header class="page__header">
        <h1 class="page__title">{{ t('screens.settings') }}</h1>
      </header>

      <div class="panel">
        <h2 class="panel__header">{{ t('fields.appearance') }}</h2>
        <div class="panel__body">
          @for (theme of themes; track theme) {
            <button
              type="button"
              [matButton]="themeService.theme() === theme ? 'filled' : 'outlined'"
              [attr.aria-pressed]="themeService.theme() === theme"
              (click)="themeService.use(theme)"
            >
              {{ t('themes.' + theme) }}
            </button>
          }
        </div>
      </div>

      <div class="panel">
        <h2 class="panel__header">{{ t('fields.account') }}</h2>
        <div class="panel__body">
          <p>{{ auth.profile()?.full_name }} · {{ auth.profile()?.email }}</p>
          <p class="hint">{{ t('fields.business_id') }}: {{ auth.profile()?.tenant?.slug }}</p>
          <button matButton="outlined" type="button" (click)="changePassword()">{{ t('actions.change_password') }}</button>
          @if (auth.can('tenant:write', true)) {
            <button matButton="outlined" type="button" (click)="editBusiness()">{{ t('actions.edit_business') }}</button>
          }
        </div>
      </div>
    </section>
  `,
})
export class SettingsPage {
  protected readonly auth = inject(AuthStore);
  protected readonly themeService = inject(ThemeService);
  private readonly api = inject(ApiService);
  private readonly dialogs = inject(Dialogs);
  private readonly router = inject(Router);
  private readonly notify = inject(NotifyService);
  private readonly transloco = inject(TranslocoService);

  readonly active = input(false);
  protected readonly themes = THEMES;
  protected readonly t = (key: string) => this.transloco.translate(key);

  protected async changePassword() {
    const fields: Field[] = [
      { key: 'current_password', type: 'password', required: true },
      { key: 'new_password', type: 'password', required: true },
    ];
    const done = await this.dialogs.form({
      fields,
      title: this.t('actions.change_password'),
      submit: (values) => this.api.post('/auth/change-password', values),
    });
    if (!done) return;
    // The API ends every session when the password changes.
    this.auth.clear();
    this.notify.success(this.t('messages.sign_in_again'));
    await this.router.navigateByUrl('/login');
  }

  protected async editBusiness() {
    const fields: Field[] = [
      { key: 'name', type: 'text', required: true },
      { key: 'legal_name', type: 'text' },
      { key: 'tax_id', type: 'text' },
      { key: 'timezone', type: 'text', required: true },
    ];
    const value = await this.api.get<Values>('/tenant');
    const saved = await this.dialogs.form({
      fields,
      value,
      title: this.t('actions.edit_business'),
      submit: (values) => this.api.patch('/tenant', toPayload(fields, values, value)),
    });
    if (saved) this.notify.success(this.t('done.edit'));
  }
}
