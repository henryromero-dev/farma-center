import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type Row = { id: string } & Record<string, unknown>;
export interface Page<T = Row> {
  data: T[];
  next_cursor: string | null;
}
export type Params = Record<string, string | number | null | undefined>;

export const API = '/api';

@Service()
export class ApiService {
  private readonly http = inject(HttpClient);

  get<T>(path: string, params: Params = {}): Promise<T> {
    let query = new HttpParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== null && value !== undefined && value !== '') query = query.set(key, value);
    }
    return firstValueFrom(this.http.get<T>(API + path, { params: query }));
  }

  post<T = Row>(path: string, body: object = {}): Promise<T> {
    return firstValueFrom(this.http.post<T>(API + path, body));
  }

  patch<T = Row>(path: string, body: object): Promise<T> {
    return firstValueFrom(this.http.patch<T>(API + path, body));
  }

  put<T = Row>(path: string, body: object): Promise<T> {
    return firstValueFrom(this.http.put<T>(API + path, body));
  }

  delete(path: string): Promise<unknown> {
    return firstValueFrom(this.http.delete(API + path));
  }

  /** Follows the cursor until the list is complete (used by dropdowns). */
  async all<T = Row>(path: string, params: Params = {}): Promise<T[]> {
    const rows: T[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<T> = await this.get<Page<T>>(path, { ...params, limit: 100, cursor });
      rows.push(...page.data);
      cursor = page.next_cursor;
    } while (cursor && rows.length < 2000);
    return rows;
  }
}
