import { MESSAGE_TIMEOUT_MS, type SendResult, type WhatsAppConfig } from './channel';

/**
 * The Evolution API sender.
 *
 * Evolution runs as a Docker container on his PC and is exposed through a free
 * ngrok tunnel, so it is unreachable whenever the PC is off and its address
 * changes on every restart. Both facts are handled here rather than by callers:
 * the address is configuration, and every failure comes back as a result with a
 * sentence an admin can act on - never as an exception that would fail the thing
 * that was actually being done (creating an account, taking an order).
 *
 * A dead tunnel usually accepts the connection and then says nothing, so the
 * timeout is the load-bearing part of this file.
 */

export interface EvolutionRequest {
  readonly config: WhatsAppConfig;
  readonly to: string;
  readonly text: string;
}

function endpoint(config: WhatsAppConfig): string {
  const base = config.baseUrl.replace(/\/+$/, '');
  return `${base}/message/sendText/${encodeURIComponent(config.instance)}`;
}

/** Evolution wants the number in international form without a plus. */
function toEvolutionNumber(phone: string): string {
  return phone.replace(/[^\d]/g, '');
}

export async function sendViaEvolution(request: EvolutionRequest): Promise<SendResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MESSAGE_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint(request.config), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        apikey: request.config.apiKey,
      },
      body: JSON.stringify({
        number: toEvolutionNumber(request.to),
        text: request.text,
      }),
      signal: controller.signal,
    });

    const durationMs = Date.now() - started;
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      return {
        outcome: 'FAILED',
        reason: `evolution_http_${response.status}${body ? `: ${body.slice(0, 200)}` : ''}`,
        durationMs,
      };
    }

    const payload = (await response.json().catch(() => null)) as
      | { key?: { id?: string }; message?: { key?: { id?: string } } }
      | null;
    return {
      outcome: 'SENT',
      providerMessageId: payload?.key?.id ?? payload?.message?.key?.id,
      durationMs,
    };
  } catch (error) {
    const durationMs = Date.now() - started;
    const aborted = (error as { name?: string }).name === 'AbortError';
    return {
      outcome: 'FAILED',
      reason: aborted ? 'evolution_timeout' : `evolution_unreachable: ${(error as Error).message}`.slice(0, 240),
      durationMs,
    };
  } finally {
    clearTimeout(timer);
  }
}
