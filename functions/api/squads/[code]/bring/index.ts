import type { BringItemStatus, EncryptedBringItemWire } from '../../../../../shared/types';
import { createEncryptedBringItemInDb, requireSquadAccess } from '../../../_lib/db';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';
import {
  isValidCiphertextField,
  isValidRecordId,
  VALID_BRING_STATUSES,
} from '../../../_lib/validation';

interface CreateBringBody {
  itemId?: unknown;
  status?: unknown;
  itemPayload?: unknown;
  itemIv?: unknown;
}

export const onRequestPost: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const access = await requireSquadAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  if (access.squad.encryption_version !== 1) {
    return errorResponse('Encrypted squad is required', 400);
  }

  let body: CreateBringBody;
  try {
    body = (await request.json()) as CreateBringBody;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  if (!isValidRecordId(body.itemId, 'brg')) {
    return errorResponse('Valid itemId is required', 400);
  }
  const status = (body.status ?? 'unclaimed') as BringItemStatus;
  if (!VALID_BRING_STATUSES.has(status)) {
    return errorResponse('Invalid bring item status', 400);
  }
  if (!isValidCiphertextField(body.itemPayload, body.itemIv, 8_192)) {
    return errorResponse('Valid encrypted itemPayload and itemIv are required', 400);
  }

  try {
    const now = new Date().toISOString();
    const itemPayload = body.itemPayload as string;
    const itemIv = body.itemIv as string;
    await createEncryptedBringItemInDb(env, access.squad.squad_code, {
      itemId: body.itemId,
      status,
      itemPayload,
      itemIv,
      now,
    });

    const encryptedBringItem: EncryptedBringItemWire = {
      itemId: body.itemId,
      status,
      itemPayload,
      itemIv,
      createdAt: now,
      updatedAt: now,
    };
    return jsonResponse({ encryptedBringItem }, 201);
  } catch (err) {
    return serverErrorResponse('POST /api/squads/:code/bring', err, 'Failed to create bring item');
  }
};
