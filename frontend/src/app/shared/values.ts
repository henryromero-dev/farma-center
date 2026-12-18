import type { Field, Values } from './model';

export function read(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => (value as Values | null | undefined)?.[key], source);
}

const isEmpty = (value: unknown) => value === null || value === undefined || value === '';

/**
 * Builds the request body. Empty optional values are omitted; when editing, a value the user
 * cleared is sent as null.
 */
export function toPayload(fields: Field[], value: Values, original?: Values): Values {
  const body: Values = {};
  for (const field of fields) {
    const current = value[field.key];
    if (field.type === 'lines') {
      body[field.key] = ((current as Values[]) ?? []).map((line) => toPayload(field.fields ?? [], line));
    } else if (isEmpty(current)) {
      if (original && !isEmpty(original[field.key])) body[field.key] = null;
    } else if (field.type === 'integer') {
      body[field.key] = Number(current);
    } else {
      body[field.key] = typeof current === 'string' && field.type !== 'password' ? current.trim() : current;
    }
  }
  return body;
}

/** Initial control value for a field, taken from an existing record. */
export function toControlValue(field: Field, value: unknown): unknown {
  if (field.type === 'boolean') return value ?? false;
  if (field.type === 'multiselect') return value ?? [];
  if (isEmpty(value)) return '';
  if (field.type === 'date') return String(value).slice(0, 10);
  if (field.type === 'decimal') return String(value);
  return value;
}
