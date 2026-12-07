import {
  deactivateMemberInDb,
  getSquadByCode,
  listSquadMembers,
} from '../../../_lib/db';
import { verifyHostIdToken } from '../../../_lib/googleAuth';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';

export const onRequestDelete: PagesFunction<Env, 'code' | 'memberId'> = async ({
  request,
  env,
  params,
}) => {
  const code = String(params.code ?? '');
  const memberId = String(params.memberId ?? '');

  const host = await verifyHostIdToken(request.headers.get('Authorization'), env);
  if (!host) {
    return errorResponse('Google Host sign-in required', 401);
  }

  try {
    const squad = await getSquadByCode(env, code);
    if (!squad) {
      return errorResponse('Squad not found', 404);
    }
    if (squad.host_sub !== host.sub) {
      return errorResponse('Only the Host can remove members', 403);
    }

    const rows = await listSquadMembers(env, squad.squad_code);
    const target = rows.find((r) => r.member_id === memberId);
    if (!target) {
      return errorResponse('Member not found', 404);
    }
    if (Boolean(target.is_host)) {
      return errorResponse('Cannot remove the squad Host', 400);
    }

    const activeCount = rows.filter(
      (r) => r.member_id !== memberId && Boolean(r.is_active),
    ).length;
    await deactivateMemberInDb(
      env,
      squad.squad_code,
      memberId,
      activeCount,
      new Date().toISOString(),
    );

    return jsonResponse({ removed: true, memberId });
  } catch (err) {
    return serverErrorResponse('DELETE /api/squads/:code/members/:memberId', err, 'Failed to remove member');
  }
};
