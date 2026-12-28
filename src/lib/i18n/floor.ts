import type { Locale } from './dictionary';

/**
 * Floor and zone names, in the language the staff read.
 *
 * The floor is free text on the table row, written when the branch was set up,
 * so the app cannot translate it from a key. What it can do is know the words a
 * cafe actually uses and show the Arabic for them; anything else is shown as it
 * was typed rather than hidden behind a made-up label.
 */
const FLOORS: Record<string, { ar: string; en: string }> = {
  ground: { ar: 'الدور الأرضي', en: 'Ground' },
  'ground floor': { ar: 'الدور الأرضي', en: 'Ground' },
  first: { ar: 'الدور الأول', en: 'First' },
  'first floor': { ar: 'الدور الأول', en: 'First' },
  second: { ar: 'الدور الثاني', en: 'Second' },
  upper: { ar: 'الدور العلوي', en: 'Upper' },
  roof: { ar: 'السطح', en: 'Roof' },
  rooftop: { ar: 'السطح', en: 'Roof' },
  terrace: { ar: 'التراس', en: 'Terrace' },
  outdoor: { ar: 'خارجي', en: 'Outdoor' },
  garden: { ar: 'الحديقة', en: 'Garden' },
  balcony: { ar: 'البلكونة', en: 'Balcony' },
};

const ZONES: Record<string, { ar: string; en: string }> = {
  window: { ar: 'بجوار الشباك', en: 'Window' },
  hall: { ar: 'الصالة', en: 'Hall' },
  outdoor: { ar: 'خارجي', en: 'Outdoor' },
  indoor: { ar: 'داخلي', en: 'Indoor' },
  bar: { ar: 'البار', en: 'Bar' },
  terrace: { ar: 'التراس', en: 'Terrace' },
  garden: { ar: 'الحديقة', en: 'Garden' },
  vip: { ar: 'VIP', en: 'VIP' },
};

function translate(table: Record<string, { ar: string; en: string }>, value: string, locale: Locale): string {
  const known = table[value.trim().toLowerCase()];
  if (!known) return value;
  return locale === 'ar' ? known.ar : known.en;
}

export function floorLabel(floor: string | null | undefined, locale: Locale): string {
  if (!floor) return '—';
  return translate(FLOORS, floor, locale);
}

export function zoneLabel(zone: string | null | undefined, locale: Locale): string {
  if (!zone) return '—';
  return translate(ZONES, zone, locale);
}
