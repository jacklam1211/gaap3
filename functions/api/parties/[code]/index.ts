import type { PartyStatus, SettlementMode } from '../../../../shared/types';
import { hashPasscode } from '../../_lib/crypto';
import {
  deletePartyInDb,
  getPartyByCode,
  loadEncryptedPartyEnvelope,
  loadPartyState,
  parseConfigPayload,
  requirePartyAccess,
  resolveCallerIdentity,
  sanitizePartyStateForClient,
  updateEncryptedPartyInDb,
  updatePartyInDb,
} from '../../_lib/db';
import { verifyHostIdToken } from '../../_lib/googleAuth';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../_lib/types';
import {
  isValidCalendarDate,
  isValidCiphertextField,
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
    if (access.party.encryption_version === 1) {
      const encrypted = await loadEncryptedPartyEnvelope(env, access.party, caller?.authKey);
      return jsonResponse({ encrypted });
    }
    const state = await loadPartyState(env, access.party, caller?.authKey);
    return jsonResponse({ state: sanitizePartyStateForClient(state, caller?.authKey) });
  } catch (err) {
    return serverErrorResponse('GET /api/parties/:code', err, 'Failed to load party');
  }
};

interface PatchPartyBody {
  // E2EE fields
  configPayload?: string;
  configIv?: string;
  clearPasscode?: boolean;
  passcodeVerifier?: string;
  passcodeSalt?: string;
  wrappedPartyKey?: string;
  // Shared / legacy fields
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

  const party = await getPartyByCode(env, code);
  if (!party) {
    return errorResponse('Party not found', 404);
  }
  if (party.host_sub !== host.sub) {
    return errorResponse('Only the party Host can update settings', 403);
  }

  let body: PatchPartyBody;
  try {
    body = (await request.json()) as PatchPartyBody;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  if (party.encryption_version === 1) {
    const nextStatus = body.status ?? party.status;
    if (!VALID_PARTY_STATUSES.has(nextStatus)) {
      return errorResponse('Invalid party status', 400);
    }
    if (!isValidCiphertextField(body.configPayload, body.configIv, 16_384)) {
      return errorResponse('Valid encrypted configPayload and configIv are required', 400);
    }

    let passcodeUpdate:
      | { passcodeHash: string; passcodeSalt: string; wrappedPartyKey: string }
      | undefined;
    if (body.clearPasscode === true) {
      passcodeUpdate = { passcodeHash: '', passcodeSalt: '', wrappedPartyKey: '' };
    } else if (typeof body.passcodeVerifier === 'string' && body.passcodeVerifier.trim()) {
      const verifier = body.passcodeVerifier.trim();
      const salt = typeof body.passcodeSalt === 'string' ? body.passcodeSalt.trim() : '';
      const wrapped = typeof body.wrappedPartyKey === 'string' ? body.wrappedPartyKey.trim() : '';
      if (
        verifier.length > 256 ||
        !salt ||
        salt.length > 64 ||
        !wrapped ||
        wrapped.length > 512
      ) {
        return errorResponse('Invalid passcode wrapping fields', 400);
      }
      passcodeUpdate = {
        passcodeHash: await hashPasscode(verifier),
        passcodeSalt: salt,
        wrappedPartyKey: wrapped,
      };
    }

    try {
      const now = new Date().toISOString();
      await updateEncryptedPartyInDb(env, party.party_code, {
        status: nextStatus,
        configPayload: body.configPayload!,
        configIv: body.configIv!,
        updatedAt: now,
        passcodeUpdate,
      });

      const updatedPartyRow = {
        ...party,
        status: nextStatus,
        passcode_hash: passcodeUpdate ? passcodeUpdate.passcodeHash : party.passcode_hash,
        passcode_salt: passcodeUpdate ? passcodeUpdate.passcodeSalt : party.passcode_salt,
        wrapped_party_key: passcodeUpdate ? passcodeUpdate.wrappedPartyKey : party.wrapped_party_key,
        config_payload: body.configPayload!,
        config_iv: body.configIv!,
        updated_at: now,
      };
      const encrypted = await loadEncryptedPartyEnvelope(env, updatedPartyRow, `google:${host.sub}`);
      return jsonResponse({ encrypted });
    } catch (err) {
      return serverErrorResponse('PATCH /api/parties/:code (e2ee)', err, 'Failed to update party');
    }
  }

  // Legacy plaintext v0 path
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
    const now = new Date().toISOString();
    const existingCfg = parseConfigPayload(party);
    const nextConfigPayload = {
      ...existingCfg,
      title: body.title !== undefined ? sanitizeSpreadsheetText(body.title.trim()) : existingCfg.title,
      description:
        body.description !== undefined
          ? sanitizeSpreadsheetText(body.description.trim())
          : existingCfg.description,
      status: body.status ?? existingCfg.status,
      confirmedStartDate: body.confirmedStartDate ?? existingCfg.confirmedStartDate,
      confirmedEndDate: body.confirmedEndDate ?? existingCfg.confirmedEndDate,
      settlementMode: body.settlementMode ?? existingCfg.settlementMode,
      updatedAt: now,
    };

    let nextPasscodeHash = party.passcode_hash;
    if (body.passcode === null || body.passcode === '') {
      nextPasscodeHash = '';
    } else if (typeof body.passcode === 'string' && body.passcode.trim()) {
      nextPasscodeHash = await hashPasscode(body.passcode);
    }

    await updatePartyInDb(env, party.party_code, {
      status: nextConfigPayload.status,
      passcodeHash: nextPasscodeHash,
      configPayload: nextConfigPayload,
      updatedAt: now,
    });

    const updatedPartyRow = {
      ...party,
      status: nextConfigPayload.status,
      passcode_hash: nextPasscodeHash,
      config_payload: JSON.stringify(nextConfigPayload),
      updated_at: now,
    };
    const updated = await loadPartyState(env, updatedPartyRow, `google:${host.sub}`);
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

  const party = await getPartyByCode(env, code);
  if (!party) {
    return errorResponse('Party not found', 404);
  }
  if (party.host_sub !== host.sub) {
    return errorResponse('Only the party Host can delete this party', 403);
  }

  try {
    await deletePartyInDb(env, party.party_code);
    return jsonResponse({
      deleted: true,
      partyCode: party.party_code,
    });
  } catch (err) {
    return serverErrorResponse('DELETE /api/parties/:code', err, 'Failed to delete party');
  }
};
