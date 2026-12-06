import type { SettlementStatus } from '../../../../../shared/types';
import {
  findRowIndexById,
  getValues,
  requirePartyAccess,
  updateMasterParty,
  updateRange,
  loadPartyState,
  writeConfigObject,
} from '../../../_lib/sheets';
import { errorResponse, jsonResponse, type Env } from '../../../_lib/types';

export const onRequestPatch: PagesFunction<Env, 'code' | 'settlementId'> = async ({
  request,
  env,
  params,
}) => {
  const code = String(params.code ?? '');
  const settlementId = String(params.settlementId ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  let body: { status?: SettlementStatus; markedByMemberId?: string; note?: string };
  try {
    body = (await request.json()) as {
      status?: SettlementStatus;
      markedByMemberId?: string;
      note?: string;
    };
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  const nextStatus: SettlementStatus =
    body.status === 'paid' || body.status === 'confirmed' ? body.status : 'pending';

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
  await updateRange(env, access.master.spreadsheetId, `Settlements!F${rowIndex}:I${rowIndex}`, [
    [nextStatus, body.markedByMemberId ?? row[6] ?? '', now, body.note ?? row[8] ?? ''],
  ]);

  // Check if all settlements are confirmed -> update party status to settled
  const state = await loadPartyState(env, access.master);
  const allConfirmed =
    state.settlements.length > 0 && state.settlements.every((s) => s.status === 'confirmed');
  const desiredPartyStatus = allConfirmed ? 'settled' : 'settling';
  if (state.config.status !== desiredPartyStatus && (state.config.status === 'settling' || state.config.status === 'settled')) {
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

  const finalState = await loadPartyState(env, {
    ...access.master,
    status: desiredPartyStatus,
    updatedAt: now,
  });
  return jsonResponse({ state: finalState });
};
