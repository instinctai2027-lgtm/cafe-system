/**
 * Idempotency keys for browser requests.
 *
 * `crypto.randomUUID` exists only on HTTPS and localhost, so a tablet opening
 * the cafe machine over plain HTTP on the LAN does not have it.
 * `crypto.getRandomValues` works in both.
 */
export function randomId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * One key per intended operation: a retry after a lost response sends the same
 * key, so the server answers with the first result instead of doing it twice.
 * Call `done` once the operation succeeded, so the next identical sale is new.
 */
export function createRequestKeys(make: () => string = randomId) {
  const pending = new Map<string, string>();
  return {
    keyFor(signature: string): string {
      let key = pending.get(signature);
      if (!key) {
        key = make();
        pending.set(signature, key);
      }
      return key;
    },
    done(signature: string): void {
      pending.delete(signature);
    },
  };
}
