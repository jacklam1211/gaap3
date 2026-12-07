import { verifyHostIdToken } from '../../../_lib/googleAuth';
import {
  getValues,
  lookupMasterParty,
  updateMasterParty,
  updateRange,
} from '../../../_lib/sheets';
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
    const master = await lookupMasterParty(env, code, true);
    if (!master) {
      return errorResponse('Party not found', 404);
    }
    if (master.hostSub !== host.sub) {
      return errorResponse('Only the Host can remove members', 403);
    }

    const rows = await getValues(env, master.spreadsheetId, 'Members!A2:F');
    const idx = rows.findIndex((r) => r[0] === memberId);
    if (idx < 0) {
      return errorResponse('Member not found', 404);
    }
    const targetRow = rows[idx];
    if (targetRow[2] === 'true') {
      return errorResponse('Cannot remove the party Host', 400);
    }

    const rowIndex = idx + 2;
    await updateRange(env, master.spreadsheetId, `Members!F${rowIndex}:F${rowIndex}`, [['false']]);
    const activeCount = rows.filter((r, i) => i !== idx && Boolean(r[0]) && r[5] !== 'false').length;
    await updateMasterParty(env, {
      ...master,
      memberCount: activeCount,
      updatedAt: new Date().toISOString(),
    });

    return jsonResponse({ removed: true, memberId });
  } catch (err) {
    return serverErrorResponse('DELETE /api/parties/:code/members/:memberId', err, 'Failed to remove member');
  }
};
