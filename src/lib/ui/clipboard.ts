/**
 * Copying a link on a counter PC.
 *
 * `navigator.clipboard` only exists in a secure context, and the cafe runs the
 * system over plain http on its own network, where the browser takes it away.
 * So the copy falls back the way the old web did, and when even that is refused
 * the text is selected and the screen tells the reader to press Ctrl+C - a copy
 * button that answers "it did not work" is not a copy button.
 */
export type CopyResult = 'clipboard' | 'execCommand' | 'manual';

export async function copyText(text: string): Promise<CopyResult> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return 'clipboard';
    }
  } catch {
    // Fall through: the API exists but the browser refused it.
  }

  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    if (ok) return 'execCommand';
  } catch {
    // Fall through to selecting the text.
  }

  return 'manual';
}

/** Selects an element's text, so Ctrl+C works even when every copy path is refused. */
export function selectText(element: Element | null): void {
  if (!element || typeof window === 'undefined') return;
  try {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  } catch {
    // Nothing to select: the caller still shows the address.
  }
}
