import { verifyHostIdToken } from '../../../_lib/googleAuth';
import {
  findRowIndexById,
  getValues,
  lookupMasterParty,
  updateMasterParty,
  updateRange,
} from '../../../_lib/sheets';
import { errorResponse, jsonResponse, type Env } from '../../../_lib/types';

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

  const master = await lookupMasterParty(env, code, true);
  if (!master) {
    return errorResponse('Party not found', 404);
  }
  if (master.hostSub !== host.sub) {
    return errorResponse('Only the Host can remove members', 403);
  }

  const rowIndex = await findRowIndexById(env, master.spreadsheetId, 'Members', memberId);
  if (!rowIndex) {
    return errorResponse('Member not found', 404);
  }

  await updateRange(env, master.spreadsheetId, `Members!F${rowIndex}:F${rowIndex}`, [['false']]);
  const rows = await getValues(env, master.spreadsheetId, 'Members!A2:F');
  const activeCount = rows.filter((r) => Boolean(r[0]) && r[5] !== 'false').length;
  await updateMasterParty(env, {
    ...master,
    memberCount: activeCount,
    updatedAt: new Date().toISOString(),
  });

  return jsonResponse({ removed: true, memberId });
};
