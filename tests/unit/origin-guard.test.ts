import { describe, expect, it } from 'vitest';
import { assertSameOrigin } from '@/server/http/api';
import { AppError } from '@/server/errors';

function request(method: string, headers: Record<string, string>): Request {
  return new Request('https://cafe.example/api/orders', { method, headers });
}

describe('cross-site request guard', () => {
  it('allows a same-origin mutation', () => {
    expect(() =>
      assertSameOrigin(request('POST', { origin: 'https://cafe.example', host: 'cafe.example' })),
    ).not.toThrow();
  });

  it('refuses a mutation from another origin', () => {
    expect(() =>
      assertSameOrigin(request('POST', { origin: 'https://evil.example', host: 'cafe.example' })),
    ).toThrow(AppError);
  });

  it('never blocks reads', () => {
    expect(() =>
      assertSameOrigin(request('GET', { origin: 'https://evil.example', host: 'cafe.example' })),
    ).not.toThrow();
  });

  it('allows a request with no Origin header, such as curl or a native app', () => {
    expect(() => assertSameOrigin(request('POST', { host: 'cafe.example' }))).not.toThrow();
  });

  it('refuses an Origin header that is not a URL', () => {
    expect(() => assertSameOrigin(request('POST', { origin: 'not-a-url', host: 'cafe.example' }))).toThrow(AppError);
  });
});
