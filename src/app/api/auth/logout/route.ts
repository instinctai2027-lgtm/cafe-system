import { getDb } from '@/db';
import { readSessionToken, revokeSession, serializeClearedSessionCookie } from '@/server/auth/session';
import { jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = route(async (request: Request) => {
  const token = readSessionToken(request.headers.get('cookie'));
  if (token) {
    await revokeSession(getDb(), token);
  }
  return jsonOk({ signedOut: true }, { headers: { 'set-cookie': serializeClearedSessionCookie() } });
});
