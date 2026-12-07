import {
  getPoolDepositInDb,
  requireSquadAccess,
  softDeletePoolDepositInDb,
} from '../../../_lib/db';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';
import { isValidRecordId } from '../../../_lib/validation';

export const onRequestDelete: PagesFunction<Env, 'code' | 'depositId'> = async ({
  request,
  env,
  params,
}) => {
  const code = String(params.code ?? '');
  const depositId = String(params.depositId ?? '');
  const access = await requireSquadAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  if (access.squad.status === 'settling' || access.squad.status === 'settled') {
    return errorResponse('Cash pool is locked during settlement', 409);
  }
  if (!isValidRecordId(depositId, 'pol')) {
    return errorResponse('Valid depositId is required', 400);
  }

  try {
    const existing = await getPoolDepositInDb(env, access.squad.squad_code, depositId);
    if (!existing) {
      return errorResponse('Pool deposit not found', 404);
    }
    const now = new Date().toISOString();
    await softDeletePoolDepositInDb(env, access.squad.squad_code, depositId, now);
    return jsonResponse({ deleted: true, depositId });
  } catch (err) {
    return serverErrorResponse(
      'DELETE /api/squads/:code/pool/:depositId',
      err,
      'Failed to delete pool deposit',
    );
  }
};
