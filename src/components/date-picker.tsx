'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n/client';

/**
 * A date picker that speaks Arabic and stores YYYY-MM-DD.
 *
 * The native `<input type="date">` was removed because it renders mm/dd/yyyy
 * inside an Arabic screen, which is exactly the wrong order for the person using
 * it. This is the replacement: a field that shows the date the way the app shows
 * every other date ("26 ديسمبر 2026"), opens a month grid with Arabic month and
 * weekday names, and hands the form the same `YYYY-MM-DD` string the API already
 * validates, so nothing about the request changed.
 *
 * Built for a thumb: 40px day cells, the whole field is one tap target, and the
 * month arrows are big enough to hit from a phone. The week starts on Saturday,
 * as it does in Egypt.
 */

const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** Saturday first. */
const WEEKDAYS_AR = ['س', 'ح', 'ن', 'ث', 'ر', 'خ', 'ج'];
const WEEKDAYS_EN = ['Sa', 'Su', 'Mo', 'Tu', 'We', 'Th', 'Fr'];

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function toIso(year: number, month: number, day: number): string {
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}

function parseIso(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]) - 1, day: Number(match[3]) };
}

/** The same date, said the way the rest of the app says it. */
export function formatDateLabel(value: string | null, locale: string): string | null {
  if (!value) return null;
  const parsed = parseIso(value);
  if (!parsed) return null;
  const months = locale === 'ar' ? MONTHS_AR : MONTHS_EN;
  return `${parsed.day} ${months[parsed.month]} ${parsed.year}`;
}

export function DatePicker({
  value,
  onChange,
  label,
  placeholder,
  testId,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  testId?: string;
}) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const selected = parseIso(value);
  const today = new Date();
  const [view, setView] = useState(() => ({
    year: selected?.year ?? today.getFullYear(),
    month: selected?.month ?? today.getMonth(),
  }));
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent | TouchEvent) {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [open]);

  const weeks = useMemo(() => {
    const first = new Date(Date.UTC(view.year, view.month, 1));
    // getUTCDay: 0 = Sunday. Shift so Saturday is column 0.
    const offset = (first.getUTCDay() + 1) % 7;
    const daysInMonth = new Date(Date.UTC(view.year, view.month + 1, 0)).getUTCDate();
    const cells: (number | null)[] = Array.from({ length: offset }, () => null);
    for (let day = 1; day <= daysInMonth; day += 1) cells.push(day);
    while (cells.length % 7 !== 0) cells.push(null);
    const rows: (number | null)[][] = [];
    for (let index = 0; index < cells.length; index += 7) rows.push(cells.slice(index, index + 7));
    return rows;
  }, [view]);

  const months = locale === 'ar' ? MONTHS_AR : MONTHS_EN;
  const weekdays = locale === 'ar' ? WEEKDAYS_AR : WEEKDAYS_EN;
  const label_ = formatDateLabel(value, locale);

  function shiftMonth(delta: number): void {
    setView((current) => {
      const month = current.month + delta;
      if (month < 0) return { year: current.year - 1, month: 11 };
      if (month > 11) return { year: current.year + 1, month: 0 };
      return { year: current.year, month };
    });
  }

  return (
    <div className="relative" ref={boxRef}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-label={label}
        data-testid={testId}
        className={`flex w-full items-center justify-between gap-2 rounded border px-2 py-2 text-sm ${
          label_ ? 'border-neutral-300 text-neutral-900' : 'border-neutral-300 text-neutral-400'
        }`}
      >
        <span>{label_ ?? placeholder}</span>
        <span aria-hidden className="text-neutral-400">▾</span>
      </button>

      {open ? (
        <div className="absolute z-30 mt-1 w-[19rem] rounded-xl border border-neutral-200 bg-white p-3 shadow-lg">
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => shiftMonth(locale === 'ar' ? 1 : -1)}
              className="h-10 w-10 rounded-lg border border-neutral-200 text-base"
              aria-label="next month"
            >
              ›
            </button>
            <span className="text-sm font-semibold">
              {months[view.month]} {view.year}
            </span>
            <button
              type="button"
              onClick={() => shiftMonth(locale === 'ar' ? -1 : 1)}
              className="h-10 w-10 rounded-lg border border-neutral-200 text-base"
              aria-label="previous month"
            >
              ‹
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-neutral-400">
            {weekdays.map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {weeks.flat().map((day, index) => {
              if (day === null) return <span key={`empty-${index}`} />;
              const iso = toIso(view.year, view.month, day);
              const isSelected = value === iso;
              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => {
                    onChange(iso);
                    setOpen(false);
                  }}
                  className={`h-10 rounded-lg text-sm ${
                    isSelected ? 'bg-neutral-900 font-semibold text-white' : 'hover:bg-neutral-100'
                  }`}
                >
                  {day}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                onChange(toIso(now.getFullYear(), now.getMonth(), now.getDate()));
                setOpen(false);
              }}
              className="rounded-lg border border-neutral-200 px-3 py-2 text-xs"
            >
              {t('date.today')}
            </button>
            <button
              type="button"
              onClick={() => {
                onChange('');
                setOpen(false);
              }}
              className="rounded-lg px-3 py-2 text-xs text-neutral-500 underline"
            >
              {t('date.clear')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
