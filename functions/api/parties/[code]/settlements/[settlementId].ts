import type { SettlementRecord, SettlementStatus } from '../../../../../shared/types';
import {
  getSettlementInDb,
  hydrateSettlementRow,
  loadPartyState,
  requirePartyAccess,
  resolveCallerIdentity,
  sanitizePartyStateForClient,
  updateSettlementInDb,
} from '../../../_lib/db';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';
import { MAX_NOTE_LEN, sanitizeSpreadsheetText } from '../../../_lib/validation';

export const onRequestPatch: PagesFunction<Env, 'code' | 'settlementId'> = async ({
  request,
  env,
  params,
}) => {
  const code = String(params.code ?? '');
  const settlementId = String(params.settlementId ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  let body: { status?: unknown; markedByMemberId?: unknown; note?: unknown };
  try {
    body = (await request.json()) as {
      status?: unknown;
      markedByMemberId?: unknown;
      note?: unknown;
    };
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  if (body.note !== undefined && (typeof body.note !== 'string' || body.note.trim().length > MAX_NOTE_LEN)) {
    return errorResponse(`note must be at most ${MAX_NOTE_LEN} characters`, 400);
  }
  if (
    body.markedByMemberId !== undefined &&
    (typeof body.markedByMemberId !== 'string' || body.markedByMemberId.trim().length > 64)
  ) {
    return errorResponse('Invalid markedByMemberId', 400);
  }

  const nextStatus: SettlementStatus =
    body.status === 'paid' || body.status === 'confirmed' ? body.status : 'pending';

  try {
    const row = await getSettlementInDb(env, access.party.party_code, settlementId);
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

    const updatedPartyRow = await updateSettlementInDb(env, access.party, updatedRecord, now);
    const caller = await resolveCallerIdentity(request, env);
    const finalState = await loadPartyState(env, updatedPartyRow, caller?.authKey);
    return jsonResponse({ state: sanitizePartyStateForClient(finalState, caller?.authKey) });
  } catch (err) {
    return serverErrorResponse('PATCH /api/parties/:code/settlements/:settlementId', err, 'Failed to update settlement status');
  }
};
