/**
 * The sound a screen makes when an order lands.
 *
 * Browsers will not play audio until the person has touched the page, so the
 * first chime cannot come from the page loading - it has to come from a click.
 * The screens therefore show one button the first time ("اضغط لتفعيل التنبيه"),
 * which both unlocks the audio and says the alert is on; the answer is kept in
 * localStorage so it is asked once per screen.
 *
 * The tone is built with WebAudio: two short notes, no audio file to ship, no
 * library to load, and nothing to fail when the network is down.
 */

const STORAGE_PREFIX = 'cafe_alerts_audio';

let context: AudioContext | null = null;

function storageKey(scope: string): string {
  return `${STORAGE_PREFIX}:${scope}`;
}

function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (context) return context;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  context = new Ctor();
  return context;
}

/** True once the person has unlocked sound on this screen. */
export function isSoundUnlocked(scope: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(storageKey(scope)) === '1';
  } catch {
    return false;
  }
}

/**
 * Unlocks audio for this screen. Must be called from a click, which is the only
 * moment a browser allows a sound to start.
 */
export async function unlockSound(scope: string): Promise<boolean> {
  const ctx = audioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') await ctx.resume();
  } catch {
    return false;
  }
  try {
    window.localStorage.setItem(storageKey(scope), '1');
  } catch {
    // A browser with storage turned off still gets the sound for this visit.
  }
  return ctx.state === 'running';
}

/** Two rising notes - short enough to notice, long enough to hear across a room. */
export function playChime(volume = 0.25): void {
  const ctx = audioContext();
  if (!ctx || ctx.state !== 'running') return;
  const now = ctx.currentTime;
  const notes = [
    { at: 0, hz: 880 },
    { at: 0.18, hz: 1320 },
  ];
  for (const note of notes) {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = note.hz;
    const start = now + note.at;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.18);
  }
}
