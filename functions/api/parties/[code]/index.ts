import type { PartyStatus, SettlementMode } from '../../../../shared/types';
import { hashPasscode } from '../../_lib/crypto';
import { verifyHostIdToken } from '../../_lib/googleAuth';
import {
  deleteMasterParty,
  loadPartyState,
  lookupMasterParty,
  requirePartyAccess,
  resolveCallerIdentity,
  updateMasterParty,
  writeConfigObject,
} from '../../_lib/sheets';
import { errorResponse, jsonResponse, type Env } from '../../_lib/types';

export const onRequestGet: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  try {
    const caller = await resolveCallerIdentity(request, env);
    const state = await loadPartyState(env, access.master, caller?.authKey);
    return jsonResponse({ state });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Failed to load party', 500);
  }
};

interface PatchPartyBody {
  title?: string;
  description?: string;
  status?: PartyStatus;
  confirmedStartDate?: string;
  confirmedEndDate?: string;
  settlementMode?: SettlementMode;
  passcode?: string | null; // null clears passcode, string sets new passcode
}

export const onRequestPatch: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const host = await verifyHostIdToken(request.headers.get('Authorization'), env);
  if (!host) {
    return errorResponse('Google Host sign-in required', 401);
  }

  const master = await lookupMasterParty(env, code, true);
  if (!master) {
    return errorResponse('Party not found', 404);
  }
  if (master.hostSub !== host.sub) {
    return errorResponse('Only the party Host can update settings', 403);
  }

  let body: PatchPartyBody;
  try {
    body = (await request.json()) as PatchPartyBody;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  const state = await loadPartyState(env, master);
  const now = new Date().toISOString();
  const nextConfig = {
    ...state.config,
    title: body.title !== undefined ? body.title.trim() || state.config.title : state.config.title,
    description: body.description !== undefined ? body.description.trim() : state.config.description,
    status: body.status ?? state.config.status,
    confirmedStartDate: body.confirmedStartDate ?? state.config.confirmedStartDate,
    confirmedEndDate: body.confirmedEndDate ?? state.config.confirmedEndDate,
    settlementMode: body.settlementMode ?? state.config.settlementMode,
    updatedAt: now,
  };

  let nextPasscodeHash = master.passcodeHash;
  if (body.passcode === null || body.passcode === '') {
    nextPasscodeHash = '';
  } else if (typeof body.passcode === 'string' && body.passcode.trim()) {
    nextPasscodeHash = await hashPasscode(body.passcode);
  }

  try {
    await writeConfigObject(env, master.spreadsheetId, nextConfig);
    await updateMasterParty(env, {
      ...master,
      title: nextConfig.title,
      status: nextConfig.status,
      passcodeHash: nextPasscodeHash,
      updatedAt: now,
    });
    const updated = await loadPartyState(env, {
      ...master,
      title: nextConfig.title,
      status: nextConfig.status,
      passcodeHash: nextPasscodeHash,
      updatedAt: now,
    });
    return jsonResponse({ state: updated });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Failed to update party', 500);
  }
};

export const onRequestDelete: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const host = await verifyHostIdToken(request.headers.get('Authorization'), env);
  if (!host) {
    return errorResponse('Google Host sign-in required', 401);
  }

  const master = await lookupMasterParty(env, code, true);
  if (!master) {
    return errorResponse('Party not found', 404);
  }
  if (master.hostSub !== host.sub) {
    return errorResponse('Only the party Host can delete this party', 403);
  }

  try {
    await deleteMasterParty(env, master.partyCode);
    return jsonResponse({ deleted: true, partyCode: master.partyCode });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Failed to delete party', 500);
  }
};
