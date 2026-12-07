import { computePairwiseTransfers, computeSimplifiedTransfers } from '../../../../../shared/settlement';
import type { PartyStatus, SettlementMode, SettlementRecord } from '../../../../../shared/types';
import { generateId } from '../../../_lib/crypto';
import {
  getPartyByCode,
  loadPartyState,
  parseConfigPayload,
  replaceSettlementsAndLockInDb,
  sanitizePartyStateForClient,
} from '../../../_lib/db';
import { verifyHostIdToken } from '../../../_lib/googleAuth';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';

export const onRequestPost: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const host = await verifyHostIdToken(request.headers.get('Authorization'), env);
  if (!host) {
    return errorResponse('Google Host sign-in required', 401);
  }

  try {
    const party = await getPartyByCode(env, code);
    if (!party) {
      return errorResponse('Party not found', 404);
    }
    if (party.host_sub !== host.sub) {
      return errorResponse('Only the Host can finalize settlement', 403);
    }

    let body: { mode?: SettlementMode };
    try {
      body = (await request.json()) as { mode?: SettlementMode };
    } catch {
      body = {};
    }

    const state = await loadPartyState(env, party);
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

    const nextStatus: PartyStatus = records.length === 0 ? 'settled' : 'settling';
    const nextConfigPayload = {
      ...parseConfigPayload(party),
      status: nextStatus,
      settlementMode: mode,
      updatedAt: now,
    };

    await replaceSettlementsAndLockInDb(
      env,
      party.party_code,
      records,
      nextStatus,
      nextConfigPayload,
      now,
    );

    const refreshedPartyRow = {
      ...party,
      status: nextStatus,
      config_payload: JSON.stringify(nextConfigPayload),
      updated_at: now,
    };
    const refreshed = await loadPartyState(env, refreshedPartyRow, `google:${host.sub}`);
    return jsonResponse({ state: sanitizePartyStateForClient(refreshed, `google:${host.sub}`) });
  } catch (err) {
    return serverErrorResponse('POST /api/parties/:code/settlements', err, 'Failed to finalize settlements');
  }
};
