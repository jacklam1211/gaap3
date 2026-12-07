import type { EncryptedPoolDepositWire } from '../../../../../shared/types';
import { createEncryptedPoolDepositInDb, requireSquadAccess } from '../../../_lib/db';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';
import { isValidCiphertextField, isValidRecordId } from '../../../_lib/validation';

interface CreatePoolBody {
  depositId?: unknown;
  depositPayload?: unknown;
  depositIv?: unknown;
}

export const onRequestPost: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const access = await requireSquadAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  if (access.squad.encryption_version !== 1) {
    return errorResponse('Encrypted squad is required', 400);
  }
  if (access.squad.status === 'settling' || access.squad.status === 'settled') {
    return errorResponse('Cash pool is locked during settlement', 409);
  }

  let body: CreatePoolBody;
  try {
    body = (await request.json()) as CreatePoolBody;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  if (!isValidRecordId(body.depositId, 'pol')) {
    return errorResponse('Valid depositId is required', 400);
  }
  if (!isValidCiphertextField(body.depositPayload, body.depositIv, 16_384)) {
    return errorResponse('Valid encrypted depositPayload and depositIv are required', 400);
  }

  try {
    const now = new Date().toISOString();
    const depositPayload = body.depositPayload as string;
    const depositIv = body.depositIv as string;
    await createEncryptedPoolDepositInDb(env, access.squad.squad_code, {
      depositId: body.depositId,
      depositPayload,
      depositIv,
      now,
    });

    const encryptedPoolDeposit: EncryptedPoolDepositWire = {
      depositId: body.depositId,
      depositPayload,
      depositIv,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };
    return jsonResponse({ encryptedPoolDeposit }, 201);
  } catch (err) {
    return serverErrorResponse('POST /api/squads/:code/pool', err, 'Failed to create pool deposit');
  }
};
