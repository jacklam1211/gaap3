import { listHostSquadsMixed } from './_lib/db';
import { verifyHostIdToken } from './_lib/googleAuth';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from './_lib/types';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const host = await verifyHostIdToken(request.headers.get('Authorization'), env);
  if (!host) {
    return errorResponse('Google Host sign-in required', 401);
  }

  try {
    const mine = await listHostSquadsMixed(env, host.sub);
    return jsonResponse({ squads: mine });
  } catch (err) {
    return serverErrorResponse('GET /api/my-squads', err, 'Failed to load squads');
  }
};
