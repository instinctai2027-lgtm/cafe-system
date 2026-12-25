import { translate, type Locale, type MessageKey } from './dictionary';

/**
 * Role codes are for the database; people read words.
 *
 * A cashier looking at the header should not meet "BRANCH MANAGER" in the middle
 * of an Arabic page, and the same word has to appear on the people screen, in the
 * header and in a dropdown, so the mapping lives in one place and both the server
 * layout and the client screens use it.
 */
export const ROLE_KEYS: Readonly<Record<string, MessageKey>> = {
  SUPER_ADMIN: 'role.SUPER_ADMIN',
  OWNER: 'role.OWNER',
  BRANCH_MANAGER: 'role.BRANCH_MANAGER',
  CASHIER: 'role.CASHIER',
  WAITER: 'role.WAITER',
  BARISTA: 'role.BARISTA',
};

export function roleLabel(code: string, locale: Locale): string {
  const key = ROLE_KEYS[code];
  return key ? translate(locale, key) : code.replace('_', ' ');
}
