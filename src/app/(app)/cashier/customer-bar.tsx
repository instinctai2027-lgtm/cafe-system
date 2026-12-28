'use client';

import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';

/**
 * An Egyptian mobile number, and nothing else.
 *
 * The counter types one thing: eleven digits starting 010, 011, 012 or 015. The
 * field refuses anything that is not that, so a search never runs on a number
 * that could belong to somebody else.
 */
const EGYPT_MOBILE = /^01[0125][0-9]{8}$/;

/**
 * The barcode the customer's card carries: eight digits, and nothing else.
 *
 * A scanner types it and presses Enter, so the field has to take it as it comes.
 * Codes printed before this was eight digits carried letters, and a customer may
 * still have one, so a value with a letter in it is searched as a barcode too
 * instead of being stripped away.
 */
const CUSTOMER_BARCODE = /^[0-9]{8}$/;
const LEGACY_BARCODE = /^(?=.*[A-Za-z])[A-Za-z0-9]{8,32}$/;

function looksLikeBarcode(value: string): boolean {
  return CUSTOMER_BARCODE.test(value) || LEGACY_BARCODE.test(value);
}

/** Digits for a phone, letters kept for an old barcode: whatever was typed stays searchable. */
function typedValue(value: string): string {
  if (/[A-Za-z]/.test(value)) return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 32);
  return value.replace(/\D/g, '').slice(0, 11);
}

export interface CustomerSummary {
  id: string;
  name: string;
  phone: string;
  phoneDisplay: string;
  barcode: string;
}

/**
 * The customer field on the cashier screen.
 *
 * A cashier order must name a customer, so this is the first thing on the screen
 * and the thing that stays visible while the order is built. It searches as the
 * number is typed - a full Egyptian number, the last digits, a name or a barcode
 * all find the same person - and it can open an account for someone new without
 * leaving the order.
 */
export function CustomerBar({
  value,
  onChange,
}: {
  value: CustomerSummary | null;
  onChange: (customer: CustomerSummary | null) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CustomerSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function searchByBarcode(code: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const data = await apiFetch<{ customer?: CustomerSummary; customers?: CustomerSummary[] }>(
        `/api/customers?barcode=${encodeURIComponent(code)}`,
      );
      const found = data.customer ?? data.customers?.[0] ?? null;
      if (found) {
        onChange(found);
        setQuery('');
        setResults([]);
      } else {
        setResults([]);
        setError(t('customer.none'));
      }
    } catch (caught) {
      setError(errorMessage(caught, t, 'customer.searchFailed'));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (value || (!EGYPT_MOBILE.test(query) && !looksLikeBarcode(query))) {
      setResults([]);
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setBusy(true);
      try {
        const data = await apiFetch<{ customers: CustomerSummary[] }>(
          `/api/customers?q=${encodeURIComponent(query.trim())}`,
        );
        setResults(data.customers);
        setError(null);
      } catch (caught) {
        setError(errorMessage(caught, t, 'customer.searchFailed'));
      } finally {
        setBusy(false);
      }
    }, 250);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [query, value, t]);

  async function create(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const data = await apiFetch<{ customer: CustomerSummary }>('/api/customers', {
        method: 'POST',
        // The number was typed above and is what the search ran on: the person
        // adding the customer writes the name only, never the number twice.
        body: JSON.stringify({ name: newName.trim(), phone: query.trim() }),
      });
      onChange(data.customer);
      setCreating(false);
      setNewName('');
      setQuery('');
    } catch (caught) {
      setError(errorMessage(caught, t, 'customer.createFailed'));
    } finally {
      setBusy(false);
    }
  }

  if (value) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2">
        <div className="flex flex-col">
          <span className="text-sm font-semibold text-emerald-900">{value.name}</span>
          <span className="text-xs text-emerald-800" dir="ltr">
            {value.phoneDisplay}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            onChange(null);
            setQuery('');
          }}
          className="rounded-md border border-emerald-300 px-2.5 py-1 text-xs font-medium text-emerald-900"
        >
          {t('customer.change')}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-3">
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('customer.find')}</span>
        <input
          value={query}
          onChange={(event) => setQuery(typedValue(event.target.value))}
          onKeyDown={(event) => {
            // A scanner ends with Enter. Take the barcode straight away instead of
            // waiting for the debounce and for a phone number that is never coming.
            if (event.key === 'Enter' && looksLikeBarcode(query)) {
              event.preventDefault();
              void searchByBarcode(query);
            }
          }}
          placeholder="01xxxxxxxxx"
          dir="ltr"
          inputMode="numeric"
          autoComplete="off"
          maxLength={32}
          className="rounded-lg border border-neutral-300 px-3 py-3 text-xl font-semibold tracking-wider tabular-nums"
        />
        <span className="flex items-center justify-between text-[10px] text-neutral-400">
          <span>{t('customer.digitsOf', { count: query.length })}</span>
          {query.length === 11 && !EGYPT_MOBILE.test(query) && !looksLikeBarcode(query) ? (
            <span className="text-red-600">{t('customer.badNumber')}</span>
          ) : null}
        </span>
      </label>

      {error ? <p className="text-xs text-red-700">{error}</p> : null}
      {busy ? <p className="text-xs text-neutral-400">{t('common.loading')}</p> : null}

      {results.length > 0 ? (
        <ul className="flex flex-col divide-y divide-neutral-100 rounded-lg border border-neutral-200">
          {results.map((customer) => (
            <li key={customer.id}>
              <button
                type="button"
                onClick={() => {
                  onChange(customer);
                  setResults([]);
                }}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start hover:bg-neutral-50"
              >
                <span className="text-sm">{customer.name}</span>
                <span className="text-xs text-neutral-500" dir="ltr">
                  {customer.phoneDisplay}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {!busy && EGYPT_MOBILE.test(query) && !looksLikeBarcode(query) && results.length === 0 ? (
        <p className="text-xs text-neutral-500">{t('customer.none')}</p>
      ) : null}

      {creating ? (
        <div className="flex flex-wrap items-end gap-2 rounded-lg bg-neutral-50 p-2">
          <label className="flex flex-1 flex-col gap-1 text-xs">
            <span className="text-neutral-500">{t('customer.name')}</span>
            <input
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
            />
          </label>
          <button
            type="button"
            disabled={busy || newName.trim().length < 2 || !EGYPT_MOBILE.test(query)}
            onClick={() => void create()}
            className="rounded-md bg-neutral-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
          >
            {t('customer.save')}
          </button>
          <button
            type="button"
            onClick={() => setCreating(false)}
            className="rounded-md border border-neutral-300 px-3 py-2 text-xs"
          >
            {t('common.cancel')}
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={!EGYPT_MOBILE.test(query)}
          onClick={() => setCreating(true)}
          className="self-start rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium disabled:opacity-40"
        >
          {t('customer.addNew')}
        </button>
      )}
    </div>
  );
}
