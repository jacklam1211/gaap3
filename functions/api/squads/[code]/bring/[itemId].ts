import type { BringItemStatus } from '../../../../../shared/types';
import {
  deleteBringItemInDb,
  getBringItemInDb,
  requireSquadAccess,
  updateEncryptedBringItemInDb,
} from '../../../_lib/db';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';
import {
  isValidCiphertextField,
  isValidRecordId,
  VALID_BRING_STATUSES,
} from '../../../_lib/validation';

interface UpdateBringBody {
  status?: unknown;
  itemPayload?: unknown;
  itemIv?: unknown;
}

export const onRequestPatch: PagesFunction<Env, 'code' | 'itemId'> = async ({
  request,
  env,
  params,
}) => {
  const code = String(params.code ?? '');
  const itemId = String(params.itemId ?? '');
  const access = await requireSquadAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  if (access.squad.encryption_version !== 1) {
    return errorResponse('Encrypted squad is required', 400);
  }
  if (!isValidRecordId(itemId, 'brg')) {
    return errorResponse('Valid itemId is required', 400);
  }

  let body: UpdateBringBody;
  try {
    body = (await request.json()) as UpdateBringBody;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  const status = body.status as BringItemStatus;
  if (!VALID_BRING_STATUSES.has(status)) {
    return errorResponse('Invalid bring item status', 400);
  }
  if (!isValidCiphertextField(body.itemPayload, body.itemIv, 8_192)) {
    return errorResponse('Valid encrypted itemPayload and itemIv are required', 400);
  }

  try {
    const existing = await getBringItemInDb(env, access.squad.squad_code, itemId);
    if (!existing) {
      return errorResponse('Bring item not found', 404);
    }
    const now = new Date().toISOString();
    await updateEncryptedBringItemInDb(env, access.squad.squad_code, {
      itemId,
      status,
      itemPayload: body.itemPayload as string,
      itemIv: body.itemIv as string,
      now,
    });
    return jsonResponse({ updatedAt: now });
  } catch (err) {
    return serverErrorResponse(
      'PATCH /api/squads/:code/bring/:itemId',
      err,
      'Failed to update bring item',
    );
  }
};

export const onRequestDelete: PagesFunction<Env, 'code' | 'itemId'> = async ({
  request,
  env,
  params,
}) => {
  const code = String(params.code ?? '');
  const itemId = String(params.itemId ?? '');
  const access = await requireSquadAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  if (!isValidRecordId(itemId, 'brg')) {
    return errorResponse('Valid itemId is required', 400);
  }

  try {
    const existing = await getBringItemInDb(env, access.squad.squad_code, itemId);
    if (!existing) {
      return errorResponse('Bring item not found', 404);
    }
    const now = new Date().toISOString();
    await deleteBringItemInDb(env, access.squad.squad_code, itemId, now);
    return jsonResponse({ deleted: true, itemId });
  } catch (err) {
    return serverErrorResponse(
      'DELETE /api/squads/:code/bring/:itemId',
      err,
      'Failed to delete bring item',
    );
  }
};
