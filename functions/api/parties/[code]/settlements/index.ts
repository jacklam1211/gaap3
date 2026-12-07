import { computePairwiseTransfers, computeSimplifiedTransfers } from '../../../../../shared/settlement';
import type { SettlementMode, SettlementRecord } from '../../../../../shared/types';
import { generateId } from '../../../_lib/crypto';
import { verifyHostIdToken } from '../../../_lib/googleAuth';
import {
  getValues,
  loadPartyState,
  lookupMasterParty,
  sanitizePartyStateForClient,
  updateMasterParty,
  updateRange,
  writeConfigObject,
} from '../../../_lib/sheets';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';

export const onRequestPost: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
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
      return errorResponse('Only the Host can finalize settlement', 403);
    }

    let body: { mode?: SettlementMode };
    try {
      body = (await request.json()) as { mode?: SettlementMode };
    } catch {
      body = {};
    }

    const state = await loadPartyState(env, master);
    const mode: SettlementMode = body.mode === 'pairwise' ? 'pairwise' : 'simplified';
    const transfers =
      mode === 'pairwise'
        ? computePairwiseTransfers(state.members, state.expenses)
        : computeSimplifiedTransfers(state.members, state.expenses);

    const now = new Date().toISOString();
    const records: SettlementRecord[] = transfers.map((t) => ({
      settlementId: generateId('stl'),
      fromMemberId: t.fromMemberId,
      toMemberId: t.toMemberId,
      amountMinor: t.amountMinor,
      mode,
      status: 'pending',
      markedByMemberId: '',
      markedAt: '',
      note: '',
    }));

    const existingRows = await getValues(env, master.spreadsheetId, 'Settlements!A2:I');
    const clearRowsNeeded = Math.max(existingRows.length, records.length);
    const paddedRows: string[][] = [];
    for (let i = 0; i < clearRowsNeeded; i++) {
      const r = records[i];
      if (r) {
        paddedRows.push([
          r.settlementId,
          r.fromMemberId,
          r.toMemberId,
          String(r.amountMinor),
          r.mode,
          r.status,
          r.markedByMemberId,
          r.markedAt,
          r.note,
        ]);
      } else {
        paddedRows.push(['', '', '', '', '', '', '', '', '']);
      }
    }

    if (paddedRows.length > 0) {
      await updateRange(
        env,
        master.spreadsheetId,
        `Settlements!A2:I${paddedRows.length + 1}`,
        paddedRows,
      );
    }

    const nextStatus = records.length === 0 ? 'settled' : 'settling';
    await writeConfigObject(env, master.spreadsheetId, {
      ...state.config,
      status: nextStatus,
      settlementMode: mode,
      updatedAt: now,
    });

    await updateMasterParty(env, {
      ...master,
      status: nextStatus,
      updatedAt: now,
    });

    const refreshed = await loadPartyState(
      env,
      {
        ...master,
        status: nextStatus,
        updatedAt: now,
      },
      `google:${host.sub}`,
    );
    return jsonResponse({ state: sanitizePartyStateForClient(refreshed, `google:${host.sub}`) });
  } catch (err) {
    return serverErrorResponse('POST /api/parties/:code/settlements', err, 'Failed to finalize settlements');
  }
};
