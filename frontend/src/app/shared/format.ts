import type { Column, Values } from './model';
import { read } from './values';

export interface Locale {
  currency: string;
  timeZone?: string;
  translate: (key: string) => string;
}

export const formatMoney = (value: unknown, _currency?: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(Number(value));

export function formatCell(row: Values, column: Column, locale: Locale): string {
  const value = read(row, column.key);
  if (value === null || value === undefined || value === '') return '—';
  switch (column.type) {
    case 'money':
      return formatMoney(value, locale.currency);
    case 'number':
      return new Intl.NumberFormat('en', { maximumFractionDigits: 3 }).format(Number(value));
    case 'date':
      return String(value).slice(0, 10);
    case 'datetime':
      return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: locale.timeZone }).format(
        new Date(String(value)),
      );
    case 'boolean':
      return locale.translate(value ? 'messages.yes' : 'messages.no');
    case 'enum':
      return locale.translate(`enums.${String(value)}`);
    default:
      return Array.isArray(value) ? value.join(', ') : String(value);
  }
}

const TONES: Record<string, string> = {
  requested: 'warning', in_review: 'warning', approved: 'success', ready: 'success',
  completed: 'success', received: 'success', issued: 'success', open: 'success',
  draft: 'warning', sent: 'warning', partial: 'warning', in_transit: 'warning', pending: 'warning',
  partially_returned: 'warning', voided: 'danger', cancelled: 'danger', rejected: 'danger',
};
export const toneOf = (value: unknown) => TONES[String(value)] ?? '';
