import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * The Evolution key, at rest.
 *
 * The key is a bearer credential for the WhatsApp bridge: anyone who reads the
 * database can send messages as the cafe. It is stored encrypted with
 * MESSAGING_KEY_SECRET, which lives in the environment and never in the database,
 * so a stolen dump alone is not enough.
 *
 * The secret is set by hand on the cafe's own machine, and the app has to keep
 * working before it exists: without the secret a key is stored as it was typed,
 * the settings screen says so plainly, and sending still works. Nothing here
 * throws on a missing secret - a messaging setting must never take the till down.
 */

const PREFIX = 'v1';
const ALGORITHM = 'aes-256-gcm';

function configuredSecret(): string | null {
  const secret = process.env.MESSAGING_KEY_SECRET?.trim();
  return secret && secret.length > 0 ? secret : null;
}

/** True when a secret is set, so a key can be stored encrypted. */
export function isSecretConfigured(): boolean {
  return configuredSecret() !== null;
}

function keyFrom(secret: string): Buffer {
  // A fixed-length key from a passphrase, with no salt stored alongside: the
  // secret is a deployment secret, not a user password, and the IV below is what
  // makes each ciphertext unique.
  return createHash('sha256').update(secret).digest();
}

/** Encrypts a secret for storage, or returns it unchanged when no secret is set. */
export function sealSecret(plain: string): string {
  const secret = configuredSecret();
  if (!secret) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, keyFrom(secret), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(':');
}

/**
 * Reads a stored secret.
 *
 * A value written before encryption existed has no prefix and is returned as it
 * is, so an install that already has a working key keeps sending. A value that
 * cannot be decrypted - the secret changed or was removed - comes back as null:
 * the caller says "the key needs to be entered again" instead of sending with a
 * garbage bearer token.
 */
export function openSecret(stored: string | null | undefined): string | null {
  if (!stored) return null;
  if (!stored.startsWith(`${PREFIX}:`)) return stored;

  const secret = configuredSecret();
  if (!secret) return null;

  const [, ivPart, tagPart, dataPart] = stored.split(':');
  if (!ivPart || !tagPart || !dataPart) return null;
  try {
    const decipher = createDecipheriv(ALGORITHM, keyFrom(secret), Buffer.from(ivPart, 'base64'));
    decipher.setAuthTag(Buffer.from(tagPart, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** True when a stored value is encrypted with the current secret. */
export function isSealed(stored: string | null | undefined): boolean {
  return Boolean(stored && stored.startsWith(`${PREFIX}:`));
}
