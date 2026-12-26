'use client';

import { useState, type InputHTMLAttributes } from 'react';
import { useI18n } from '@/lib/i18n/client';

/**
 * A password or PIN input with a show/hide button inside it.
 *
 * Every secret field in the app uses this one component, so a new password box
 * cannot end up without the button, and the button cannot end up submitting the
 * form: it is `type="button"` and it cancels the click, which also stops the
 * surrounding <label> from re-focusing the input and stealing the caret.
 *
 * The button sits on the logical end edge (`end-1`), so it lands on the left in
 * Arabic and the right in English, and it is 32px square with a hover state so
 * a thumb can hit it on a tablet.
 */
interface PasswordFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** Classes for the input itself. Give it a width; the wrapper does not set one. */
  className?: string;
  /** Classes for the positioning wrapper, e.g. "inline-block" for a narrow field. */
  wrapperClassName?: string;
}

export function PasswordField({ className = '', wrapperClassName = 'block w-full', ...rest }: PasswordFieldProps) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  const label = visible ? t('common.hidePassword') : t('common.showPassword');
  // The button is placed with logical sides, so the wrapper has to carry the same
  // direction as the input: a password typed left-to-right inside an Arabic page
  // would otherwise get its button on the left while its padding sat on the
  // right, and the eye would cover the first character.
  const { dir } = rest;

  return (
    <span className={`relative ${wrapperClassName}`} dir={dir}>
      <input
        {...rest}
        type={visible ? 'text' : 'password'}
        className={`${className} pe-10`}
      />
      <button
        type="button"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setVisible((value) => !value);
        }}
        aria-label={label}
        aria-pressed={visible}
        title={label}
        className="absolute inset-y-0 end-0 flex w-9 items-center justify-center rounded-e-lg text-neutral-500 hover:text-neutral-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-5 w-5"
        >
          {visible ? (
            <>
              <path d="M3 3l18 18" />
              <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
              <path d="M9.4 5.3A9.7 9.7 0 0 1 12 5c5 0 8.6 4.2 9.7 6a1.7 1.7 0 0 1 0 1.9 17 17 0 0 1-3.1 3.5" />
              <path d="M6.2 6.7A17 17 0 0 0 2.3 12a1.7 1.7 0 0 0 0 1.9C3.4 15.8 7 20 12 20a9.6 9.6 0 0 0 4.1-.9" />
            </>
          ) : (
            <>
              <path d="M2.3 11a1.7 1.7 0 0 1 0-1.9C3.4 7.2 7 3 12 3s8.6 4.2 9.7 6a1.7 1.7 0 0 1 0 1.9C20.6 12.8 17 17 12 17s-8.6-4.2-9.7-6Z" />
              <circle cx="12" cy="10" r="3" />
            </>
          )}
        </svg>
      </button>
    </span>
  );
}
