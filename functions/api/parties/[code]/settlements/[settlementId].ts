import type { SettlementStatus } from '../../../../../shared/types';
import {
  findRowIndexById,
  getValues,
  requirePartyAccess,
  resolveCallerIdentity,
  sanitizePartyStateForClient,
  updateMasterParty,
  updateRange,
  loadPartyState,
  writeConfigObject,
} from '../../../_lib/sheets';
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
    const rowIndex = await findRowIndexById(
      env,
      access.master.spreadsheetId,
      'Settlements',
      settlementId,
    );
    if (!rowIndex) {
      return errorResponse('Settlement transfer not found', 404);
    }

    const existing = await getValues(
      env,
      access.master.spreadsheetId,
      `Settlements!A${rowIndex}:I${rowIndex}`,
    );
    const row = existing[0];
    if (!row) {
      return errorResponse('Settlement transfer not found', 404);
    }

    const now = new Date().toISOString();
    const markedBy =
      typeof body.markedByMemberId === 'string' ? body.markedByMemberId.trim() : (row[6] ?? '');
    const note =
      typeof body.note === 'string'
        ? sanitizeSpreadsheetText(body.note.trim())
        : sanitizeSpreadsheetText(row[8] ?? '');
    await updateRange(env, access.master.spreadsheetId, `Settlements!F${rowIndex}:I${rowIndex}`, [
      [nextStatus, markedBy, now, note],
    ]);

    // Check if all settlements are confirmed -> update party status to settled
    const state = await loadPartyState(env, access.master);
    const allConfirmed =
      state.settlements.length > 0 && state.settlements.every((s) => s.status === 'confirmed');
    const desiredPartyStatus = allConfirmed ? 'settled' : 'settling';
    if (
      state.config.status !== desiredPartyStatus &&
      (state.config.status === 'settling' || state.config.status === 'settled')
    ) {
      await writeConfigObject(env, access.master.spreadsheetId, {
        ...state.config,
        status: desiredPartyStatus,
        updatedAt: now,
      });
      await updateMasterParty(env, {
        ...access.master,
        status: desiredPartyStatus,
        updatedAt: now,
      });
    }

    const caller = await resolveCallerIdentity(request, env);
    const finalState = await loadPartyState(
      env,
      {
        ...access.master,
        status: desiredPartyStatus,
        updatedAt: now,
      },
      caller?.authKey,
    );
    return jsonResponse({ state: sanitizePartyStateForClient(finalState, caller?.authKey) });
  } catch (err) {
    return serverErrorResponse('PATCH /api/parties/:code/settlements/:settlementId', err, 'Failed to update settlement status');
  }
};
