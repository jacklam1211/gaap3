import type { PartyStatus, SettlementMode } from '../../../../shared/types';
import { hashPasscode } from '../../_lib/crypto';
import { verifyHostIdToken } from '../../_lib/googleAuth';
import {
  deleteMasterParty,
  loadPartyState,
  lookupMasterParty,
  requirePartyAccess,
  resolveCallerIdentity,
  sanitizePartyStateForClient,
  updateMasterParty,
  writeConfigObject,
} from '../../_lib/sheets';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../_lib/types';
import {
  isValidCalendarDate,
  MAX_DESCRIPTION_LEN,
  MAX_PASSCODE_LEN,
  MAX_TITLE_LEN,
  sanitizeSpreadsheetText,
  VALID_PARTY_STATUSES,
  VALID_SETTLEMENT_MODES,
} from '../../_lib/validation';

export const onRequestGet: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  try {
    const caller = await resolveCallerIdentity(request, env);
    const state = await loadPartyState(env, access.master, caller?.authKey);
    return jsonResponse({ state: sanitizePartyStateForClient(state, caller?.authKey) });
  } catch (err) {
    return serverErrorResponse('GET /api/parties/:code', err, 'Failed to load party');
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

  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || !body.title.trim()) {
      return errorResponse('Title cannot be empty', 400);
    }
    if (body.title.trim().length > MAX_TITLE_LEN) {
      return errorResponse(`Title must be at most ${MAX_TITLE_LEN} characters`, 400);
    }
  }
  if (body.description !== undefined) {
    if (typeof body.description !== 'string' || body.description.trim().length > MAX_DESCRIPTION_LEN) {
      return errorResponse(`Description must be at most ${MAX_DESCRIPTION_LEN} characters`, 400);
    }
  }
  if (body.status !== undefined && !VALID_PARTY_STATUSES.has(body.status)) {
    return errorResponse('Invalid party status', 400);
  }
  if (body.settlementMode !== undefined && !VALID_SETTLEMENT_MODES.has(body.settlementMode)) {
    return errorResponse('Invalid settlement mode', 400);
  }
  if (
    body.confirmedStartDate !== undefined &&
    body.confirmedStartDate !== '' &&
    !isValidCalendarDate(body.confirmedStartDate)
  ) {
    return errorResponse('Invalid confirmedStartDate', 400);
  }
  if (
    body.confirmedEndDate !== undefined &&
    body.confirmedEndDate !== '' &&
    !isValidCalendarDate(body.confirmedEndDate)
  ) {
    return errorResponse('Invalid confirmedEndDate', 400);
  }
  if (
    body.passcode !== undefined &&
    body.passcode !== null &&
    (typeof body.passcode !== 'string' || body.passcode.trim().length > MAX_PASSCODE_LEN)
  ) {
    return errorResponse(`Passcode must be at most ${MAX_PASSCODE_LEN} characters`, 400);
  }

  try {
    const state = await loadPartyState(env, master);
    const now = new Date().toISOString();
    const nextConfig = {
      ...state.config,
      title: body.title !== undefined ? sanitizeSpreadsheetText(body.title.trim()) : state.config.title,
      description:
        body.description !== undefined
          ? sanitizeSpreadsheetText(body.description.trim())
          : state.config.description,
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

    await writeConfigObject(env, master.spreadsheetId, nextConfig);
    await updateMasterParty(env, {
      ...master,
      title: nextConfig.title,
      status: nextConfig.status,
      passcodeHash: nextPasscodeHash,
      updatedAt: now,
    });
    const updated = await loadPartyState(
      env,
      {
        ...master,
        title: nextConfig.title,
        status: nextConfig.status,
        passcodeHash: nextPasscodeHash,
        updatedAt: now,
      },
      `google:${host.sub}`,
    );
    return jsonResponse({ state: sanitizePartyStateForClient(updated, `google:${host.sub}`) });
  } catch (err) {
    return serverErrorResponse('PATCH /api/parties/:code', err, 'Failed to update party');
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
    return jsonResponse({
      deleted: true,
      partyCode: master.partyCode,
      spreadsheetId: master.spreadsheetId,
    });
  } catch (err) {
    return serverErrorResponse('DELETE /api/parties/:code', err, 'Failed to delete party');
  }
};
