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

describe('request body size', () => {
  it('refuses a body above the limit before parsing it', async () => {
    const { readJson, MAX_BODY_BYTES } = await import('@/server/http/api');
    const big = new Request('https://cafe.example/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(MAX_BODY_BYTES + 1) },
      body: '{}',
    });
    await expect(readJson(big)).rejects.toThrow(AppError);
  });

  it('refuses an oversized body that declares no length', async () => {
    const { readJson, MAX_BODY_BYTES } = await import('@/server/http/api');
    const body = JSON.stringify({ pad: 'x'.repeat(MAX_BODY_BYTES) });
    const chunked = new Request('https://cafe.example/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    await expect(readJson(chunked)).rejects.toThrow(AppError);
  });

  it('accepts a normal body', async () => {
    const { readJson } = await import('@/server/http/api');
    const ok = new Request('https://cafe.example/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ a: 1 }),
    });
    await expect(readJson(ok)).resolves.toEqual({ a: 1 });
  });
});
