import { computePairwiseTransfers, computeSimplifiedTransfers } from '../../../../../shared/settlement';
import type {
  SquadStatus,
  SettlementMode,
  SettlementRecord,
  SettlementStatus,
} from '../../../../../shared/types';
import { generateId } from '../../../_lib/crypto';
import {
  getSquadByCode,
  loadEncryptedSquadEnvelope,
  loadSquadState,
  parseConfigPayload,
  replaceEncryptedSettlementsAndLockInDb,
  replaceSettlementsAndLockInDb,
  sanitizeSquadStateForClient,
} from '../../../_lib/db';
import { verifyHostIdToken } from '../../../_lib/googleAuth';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';
import { isValidCiphertextField, isValidRecordId } from '../../../_lib/validation';

interface EncryptedSettlementInput {
  settlementId?: unknown;
  status?: unknown;
  settlementPayload?: unknown;
  settlementIv?: unknown;
}

export const onRequestPost: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const host = await verifyHostIdToken(request.headers.get('Authorization'), env);
  if (!host) {
    return errorResponse('Google Host sign-in required', 401);
  }

  try {
    const squad = await getSquadByCode(env, code);
    if (!squad) {
      return errorResponse('Squad not found', 404);
    }
    if (squad.host_sub !== host.sub) {
      return errorResponse('Only the Host can finalize settlement', 403);
    }

    let body: {
      mode?: SettlementMode;
      configPayload?: unknown;
      configIv?: unknown;
      settlements?: EncryptedSettlementInput[];
    };
    try {
      body = (await request.json()) as {
        mode?: SettlementMode;
        configPayload?: unknown;
        configIv?: unknown;
        settlements?: EncryptedSettlementInput[];
      };
    } catch {
      body = {};
    }

    if (squad.encryption_version === 1) {
      if (!isValidCiphertextField(body.configPayload, body.configIv, 16_384)) {
        return errorResponse('Valid encrypted configPayload and configIv are required', 400);
      }
      if (!Array.isArray(body.settlements) || body.settlements.length > 500) {
        return errorResponse('settlements array is required', 400);
      }

      const validatedRecords: {
        settlementId: string;
        status: SettlementStatus;
        settlementPayload: string;
        settlementIv: string;
      }[] = [];

      for (const item of body.settlements) {
        if (!isValidRecordId(item?.settlementId, 'stl')) {
          return errorResponse('Invalid settlementId in settlements', 400);
        }
        if (!isValidCiphertextField(item?.settlementPayload, item?.settlementIv, 8_192)) {
          return errorResponse('Invalid encrypted settlement payload', 400);
        }
        const status: SettlementStatus =
          item.status === 'paid' || item.status === 'confirmed' ? item.status : 'pending';
        validatedRecords.push({
          settlementId: item.settlementId,
          status,
          settlementPayload: item.settlementPayload as string,
          settlementIv: item.settlementIv as string,
        });
      }

      const now = new Date().toISOString();
      const nextStatus: SquadStatus = validatedRecords.length === 0 ? 'settled' : 'settling';
      await replaceEncryptedSettlementsAndLockInDb(
        env,
        squad.squad_code,
        validatedRecords,
        nextStatus,
        body.configPayload as string,
        body.configIv as string,
        now,
      );

      const refreshedSquadRow = {
        ...squad,
        status: nextStatus,
        config_payload: body.configPayload as string,
        config_iv: body.configIv as string,
        updated_at: now,
      };
      const encrypted = await loadEncryptedSquadEnvelope(
        env,
        refreshedSquadRow,
        `google:${host.sub}`,
      );
      return jsonResponse({ encrypted });
    }

    // Legacy plaintext v0 path
    const state = await loadSquadState(env, squad);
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

    const nextStatus: SquadStatus = records.length === 0 ? 'settled' : 'settling';
    const nextConfigPayload = {
      ...parseConfigPayload(squad),
      status: nextStatus,
      settlementMode: mode,
      updatedAt: now,
    };

    await replaceSettlementsAndLockInDb(
      env,
      squad.squad_code,
      records,
      nextStatus,
      nextConfigPayload,
      now,
    );

    const refreshedSquadRow = {
      ...squad,
      status: nextStatus,
      config_payload: JSON.stringify(nextConfigPayload),
      updated_at: now,
    };
    const refreshed = await loadSquadState(env, refreshedSquadRow, `google:${host.sub}`);
    return jsonResponse({ state: sanitizeSquadStateForClient(refreshed, `google:${host.sub}`) });
  } catch (err) {
    return serverErrorResponse('POST /api/squads/:code/settlements', err, 'Failed to finalize settlements');
  }
};
