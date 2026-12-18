import en from '../../public/i18n/en.json';
import { MENUS, SCREENS } from '../app/core/workspace/screens';
import { audit, branches, registers, roles, users } from '../app/features/resources/admin';
import * as catalog from '../app/features/resources/catalog';
import * as inventory from '../app/features/resources/inventory';
import * as purchasing from '../app/features/resources/purchasing';
import * as sales from '../app/features/resources/sales';
import type { Column, Field, Resource } from '../app/shared/model';

const dictionaries = en as unknown as Record<string, Record<string, string>>;

const resources = [
  audit, branches, registers, roles, users,
  ...Object.values(catalog),
  ...Object.values(inventory),
  ...Object.values(purchasing),
  ...Object.values(sales),
].filter((value): value is Resource => typeof value === 'object' && 'endpoint' in value);

const keyOf = (column: Column) => column.label ?? column.key.split('.').at(-1)!;

function fieldKeys(fields: Field[]): { fields: string[]; enums: string[] } {
  const found = { fields: [] as string[], enums: [] as string[] };
  for (const field of fields) {
    if (field.type === 'hidden') continue;
    found.fields.push(field.label ?? field.key);
    found.enums.push(...(field.options ?? []));
    if (field.fields) {
      const nested = fieldKeys(field.fields);
      found.fields.push(...nested.fields);
      found.enums.push(...nested.enums);
    }
  }
  return found;
}

const missing = (section: string, keys: string[]) => [...new Set(keys)].filter((k) => !(k in dictionaries[section]));

describe('translations', () => {
  it('names every screen and menu', () => {
    expect(missing('screens', SCREENS.map((s) => s.id))).toEqual([]);
    expect(missing('menus', MENUS.map((m) => m.id))).toEqual([]);
  });

  it('labels every column and action', () => {
    expect(resources.length).toBeGreaterThan(20);
    expect(missing('fields', resources.flatMap((r) => r.columns.map(keyOf)))).toEqual([]);
    const actions = resources.flatMap((r) => [...(r.actions ?? []), ...(r.rowActions ?? [])]);
    expect(missing('actions', actions.map((a) => a.id))).toEqual([]);
    expect(missing('done', actions.filter((a) => a.run).map((a) => a.id))).toEqual([]);
  });

  it('labels every field of the forms that need no record', async () => {
    const context = { api: null as never, branchId: 'b' };
    const forms = resources
      .flatMap((r) => r.actions ?? [])
      .filter((a) => a.form)
      .map((a) => a.form!(context, { id: '' }));
    const keys = fieldKeys((await Promise.all(forms)).flatMap((f) => f.fields));
    expect(missing('fields', keys.fields)).toEqual([]);
    expect(missing('enums', keys.enums)).toEqual([]);
  });
});
