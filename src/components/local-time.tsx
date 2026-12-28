'use client';

import { useEffect, useState } from 'react';

/**
 * A clock time the browser formats, not the server.
 *
 * The server renders in the server's timezone and the browser re-renders in the
 * one the person is sitting in. Formatting during render therefore produces two
 * different strings and React throws the whole tree away (#418). The first paint
 * shows a placeholder and the real text arrives after mount, so the two sides
 * always agree on what they rendered.
 */
export function LocalTime({
  value,
  locale,
  mode = 'time',
}: {
  value: string;
  locale: string;
  mode?: 'time' | 'dateTime';
}) {
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return;
    const tag = locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
    setText(
      mode === 'dateTime'
        ? date.toLocaleString(tag, {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : date.toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit' }),
    );
  }, [value, locale, mode]);

  return (
    <time dateTime={value} className="tabular-nums">
      {text ?? '—'}
    </time>
  );
}
