import { verifyHostIdToken } from './_lib/googleAuth';
import { listMasterParties, toPartySummary } from './_lib/sheets';
import { errorResponse, jsonResponse, type Env } from './_lib/types';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const host = await verifyHostIdToken(request.headers.get('Authorization'), env);
  if (!host) {
    return errorResponse('Google Host sign-in required', 401);
  }

  try {
    const all = await listMasterParties(env);
    const mine = all
      .filter((p) => p.hostSub === host.sub)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(toPartySummary);

    return jsonResponse({ parties: mine });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Failed to load parties', 500);
  }
};
