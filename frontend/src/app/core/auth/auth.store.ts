import { HttpClient } from '@angular/common/http';
import { computed, inject, Service, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from '../api/api.service';
import { hasPermission, type Grant } from './permissions';

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  tenant: { id: string; name: string; slug: string; currency: string; timezone: string; country_code: string };
  branches: { id: string; code: string; name: string }[];
  user_roles: Grant[];
}

const BRANCH_KEY = 'branch';

@Service()
export class AuthStore {
  private readonly http = inject(HttpClient);
  private refreshing: Promise<boolean> | null = null;

  token: string | null = null;
  readonly profile = signal<Profile | null>(null);
  readonly branchId = signal<string | null>(null);
  readonly branch = computed(() => this.profile()?.branches.find((b) => b.id === this.branchId()) ?? null);
  readonly currency = computed(() => this.profile()?.tenant.currency ?? 'USD');

  /** Someone who orders from the pharmacy instead of working in it. */
  readonly isCustomer = computed(() => {
    const permissions = this.profile()?.user_roles.flatMap((g) => g.roles.permissions) ?? [];
    return permissions.includes('orders:write') && !permissions.includes('*') && !permissions.includes('sales:read');
  });

  can(permission: string, global = false): boolean {
    const profile = this.profile();
    return !!profile && hasPermission(profile.user_roles, permission, this.branchId(), global);
  }

  selectBranch(id: string) {
    this.branchId.set(id);
    localStorage.setItem(BRANCH_KEY, id);
  }

  async login(body: { tenant: string; email: string; password: string }) {
    await this.start('/auth/login', body);
  }

  async register(body: object) {
    await this.start('/auth/register', body);
  }

  /** The refresh cookie rotates on every use, so tabs must take turns. */
  refresh(): Promise<boolean> {
    this.refreshing ??= navigator.locks
      .request('auth-refresh', async () => {
        try {
          const session = await firstValueFrom(this.http.post<{ access_token: string }>(`${API}/auth/refresh`, {}));
          this.token = session.access_token;
          return true;
        } catch {
          return false;
        }
      })
      .finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  async restore() {
    if (await this.refresh()) await this.loadProfile();
  }

  async logout() {
    try {
      await firstValueFrom(this.http.post(`${API}/auth/logout`, {}));
    } finally {
      this.clear();
    }
  }

  clear() {
    this.token = null;
    this.profile.set(null);
  }

  private async start(path: string, body: object) {
    const session = await firstValueFrom(this.http.post<{ access_token: string }>(API + path, body));
    this.token = session.access_token;
    await this.loadProfile();
  }

  private async loadProfile() {
    const profile = await firstValueFrom(this.http.get<Profile>(`${API}/auth/me`));
    const stored = localStorage.getItem(BRANCH_KEY);
    this.branchId.set((profile.branches.find((b) => b.id === stored) ?? profile.branches[0])?.id ?? null);
    this.profile.set(profile);
  }
}
