import type { SettlementRecord, SettlementStatus } from '../../../../../shared/types';
import {
  getSettlementInDb,
  hydrateSettlementRow,
  loadEncryptedSquadEnvelope,
  loadSquadState,
  requireSquadAccess,
  resolveCallerIdentity,
  sanitizeSquadStateForClient,
  updateEncryptedSettlementInDb,
  updateSettlementInDb,
} from '../../../_lib/db';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';
import {
  isValidCiphertextField,
  MAX_NOTE_LEN,
  sanitizeSpreadsheetText,
} from '../../../_lib/validation';

export const onRequestPatch: PagesFunction<Env, 'code' | 'settlementId'> = async ({
  request,
  env,
  params,
}) => {
  const code = String(params.code ?? '');
  const settlementId = String(params.settlementId ?? '');
  const access = await requireSquadAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  let body: {
    status?: unknown;
    markedByMemberId?: unknown;
    note?: unknown;
    settlementPayload?: unknown;
    settlementIv?: unknown;
  };
  try {
    body = (await request.json()) as {
      status?: unknown;
      markedByMemberId?: unknown;
      note?: unknown;
      settlementPayload?: unknown;
      settlementIv?: unknown;
    };
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  const nextStatus: SettlementStatus =
    body.status === 'paid' || body.status === 'confirmed' ? body.status : 'pending';

  if (access.squad.encryption_version === 1) {
    if (!isValidCiphertextField(body.settlementPayload, body.settlementIv, 8_192)) {
      return errorResponse('Valid encrypted settlementPayload and settlementIv are required', 400);
    }

    try {
      const row = await getSettlementInDb(env, access.squad.squad_code, settlementId);
      if (!row) {
        return errorResponse('Settlement transfer not found', 404);
      }
      const now = new Date().toISOString();
      const updatedSquadRow = await updateEncryptedSettlementInDb(
        env,
        access.squad,
        {
          settlementId,
          status: nextStatus,
          settlementPayload: body.settlementPayload as string,
          settlementIv: body.settlementIv as string,
        },
        now,
      );
      const caller = await resolveCallerIdentity(request, env);
      const encrypted = await loadEncryptedSquadEnvelope(env, updatedSquadRow, caller?.authKey);
      return jsonResponse({ encrypted });
    } catch (err) {
      return serverErrorResponse('PATCH /api/squads/:code/settlements/:settlementId (e2ee)', err, 'Failed to update settlement status');
    }
  }

  // Legacy plaintext v0 path
  if (body.note !== undefined && (typeof body.note !== 'string' || body.note.trim().length > MAX_NOTE_LEN)) {
    return errorResponse(`note must be at most ${MAX_NOTE_LEN} characters`, 400);
  }
  if (
    body.markedByMemberId !== undefined &&
    (typeof body.markedByMemberId !== 'string' || body.markedByMemberId.trim().length > 64)
  ) {
    return errorResponse('Invalid markedByMemberId', 400);
  }

  try {
    const row = await getSettlementInDb(env, access.squad.squad_code, settlementId);
    if (!row) {
      return errorResponse('Settlement transfer not found', 404);
    }

    const existing = hydrateSettlementRow(row);
    const now = new Date().toISOString();
    const markedBy =
      typeof body.markedByMemberId === 'string' ? body.markedByMemberId.trim() : existing.markedByMemberId;
    const note =
      typeof body.note === 'string'
        ? sanitizeSpreadsheetText(body.note.trim())
        : sanitizeSpreadsheetText(existing.note);

    const updatedRecord: SettlementRecord = {
      ...existing,
      status: nextStatus,
      markedByMemberId: markedBy,
      markedAt: now,
      note,
    };

    const updatedSquadRow = await updateSettlementInDb(env, access.squad, updatedRecord, now);
    const caller = await resolveCallerIdentity(request, env);
    const finalState = await loadSquadState(env, updatedSquadRow, caller?.authKey);
    return jsonResponse({ state: sanitizeSquadStateForClient(finalState, caller?.authKey) });
  } catch (err) {
    return serverErrorResponse('PATCH /api/squads/:code/settlements/:settlementId', err, 'Failed to update settlement status');
  }
};
