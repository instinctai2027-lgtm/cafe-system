import { NextResponse } from 'next/server';

import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import {
  PLATFORM_ORG_COOKIE,
  organizationExists,
} from '@/server/auth/platform-scope';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Remembers which organisation a platform administrator is working on.
 *
 * Only that account can set it, and only to an organisation that exists. A
 * tenant user's tenant comes from their own session row, so this cookie means
 * nothing to them even if it is present.
 */
export async function GET(request: Request): Promise<Response> {
  const actor = await requireActorFromRequest(getDb(), request);
  if (!actor.isPlatformAdmin) throw errors.forbidden('Only a platform administrator can switch organisation.');

  const url = new URL(request.url);
  const organizationId = url.searchParams.get('org') ?? '';
  if (!(await organizationExists(organizationId))) {
    throw errors.validation('Choose an organisation that exists.');
  }

  const response = NextResponse.redirect(new URL('/admin', url.origin));
  response.cookies.set({
    name: PLATFORM_ORG_COOKIE,
    value: organizationId,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 12,
  });
  return response;
}
