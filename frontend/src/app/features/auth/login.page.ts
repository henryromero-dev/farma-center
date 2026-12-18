import { Component, computed, inject, signal } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { AuthStore } from '../../core/auth/auth.store';
import { FormFields } from '../../shared/form-fields';
import { buildGroup } from '../../shared/form-group';
import type { Field, Values } from '../../shared/model';
import { toPayload } from '../../shared/values';

const signIn: Field[] = [
  { key: 'tenant', type: 'text', required: true, label: 'business_id' },
  { key: 'email', type: 'email', required: true },
  { key: 'password', type: 'password', required: true },
];

const signUp: Field[] = [
  { key: 'tenant_name', type: 'text', required: true },
  { key: 'slug', type: 'text', required: true, label: 'business_id' },
  { key: 'country_code', type: 'text', required: true },
  { key: 'currency', type: 'text', required: true },
  { key: 'timezone', type: 'text', required: true },
  { key: 'full_name', type: 'text', required: true },
  { key: 'email', type: 'email', required: true },
  { key: 'password', type: 'password', required: true },
];

@Component({
  selector: 'app-login-page',
  imports: [ReactiveFormsModule, MatButton, FormFields],
  template: `
    <main class="login">
      <div class="login__card panel">
        <h1 class="panel__header">FarmaCenter · {{ t(registering() ? 'actions.register' : 'actions.login') }}</h1>
        <form class="panel__body" [formGroup]="group()" (ngSubmit)="submit()">
          <app-form-fields [fields]="fields()" [group]="group()" [root]="group()" />
          <button matButton="filled" type="submit" class="full-width" [disabled]="busy()">
            {{ t(registering() ? 'actions.register' : 'actions.login') }}
          </button>
          <button matButton type="button" class="full-width" (click)="registering.set(!registering())">
            {{ t(registering() ? 'actions.have_account' : 'actions.create_account') }}
          </button>
        </form>
      </div>
    </main>
  `,
  styleUrl: './login.page.scss',
})
export class LoginPage {
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);

  protected readonly registering = signal(false);
  protected readonly busy = signal(false);
  protected readonly fields = computed(() => (this.registering() ? signUp : signIn));
  protected readonly group = computed(() =>
    buildGroup(this.fields(), { currency: 'USD', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  );
  protected readonly t = (key: string) => this.transloco.translate(key);

  protected async submit() {
    const group = this.group();
    group.markAllAsTouched();
    if (group.invalid) return;
    this.busy.set(true);
    try {
      const body = toPayload(this.fields(), group.getRawValue() as Values);
      if (this.registering()) await this.auth.register(body);
      else await this.auth.login(body as { tenant: string; email: string; password: string });
      await this.router.navigateByUrl('/');
    } catch {
      // The interceptor already showed the reason.
    } finally {
      this.busy.set(false);
    }
  }
}
