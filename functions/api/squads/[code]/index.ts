import type { SquadStatus, SettlementMode } from '../../../../shared/types';
import { hashPasscode } from '../../_lib/crypto';
import {
  deleteSquadInDb,
  getSquadByCode,
  loadEncryptedSquadEnvelope,
  loadSquadState,
  parseConfigPayload,
  requireSquadAccess,
  resolveCallerIdentity,
  sanitizeSquadStateForClient,
  updateEncryptedSquadInDb,
  updateSquadInDb,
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
  VALID_SQUAD_STATUSES,
  VALID_SETTLEMENT_MODES,
} from '../../_lib/validation';

export const onRequestGet: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const access = await requireSquadAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  try {
    const caller = await resolveCallerIdentity(request, env);
    if (access.squad.encryption_version === 1) {
      const encrypted = await loadEncryptedSquadEnvelope(env, access.squad, caller?.authKey);
      return jsonResponse({ encrypted });
    }
    const state = await loadSquadState(env, access.squad, caller?.authKey);
    return jsonResponse({ state: sanitizeSquadStateForClient(state, caller?.authKey) });
  } catch (err) {
    return serverErrorResponse('GET /api/squads/:code', err, 'Failed to load squad');
  }
};

interface PatchSquadBody {
  // E2EE fields
  configPayload?: string;
  configIv?: string;
  clearPasscode?: boolean;
  passcodeVerifier?: string;
  passcodeSalt?: string;
  wrappedSquadKey?: string;
  // Shared / legacy fields
  title?: string;
  description?: string;
  status?: SquadStatus;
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

  const squad = await getSquadByCode(env, code);
  if (!squad) {
    return errorResponse('Squad not found', 404);
  }
  if (squad.host_sub !== host.sub) {
    return errorResponse('Only the squad Host can update settings', 403);
  }

  let body: PatchSquadBody;
  try {
    body = (await request.json()) as PatchSquadBody;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  if (squad.encryption_version === 1) {
    const nextStatus = body.status ?? squad.status;
    if (!VALID_SQUAD_STATUSES.has(nextStatus)) {
      return errorResponse('Invalid squad status', 400);
    }
    if (!isValidCiphertextField(body.configPayload, body.configIv, 16_384)) {
      return errorResponse('Valid encrypted configPayload and configIv are required', 400);
    }

    let passcodeUpdate:
      | { passcodeHash: string; passcodeSalt: string; wrappedSquadKey: string }
      | undefined;
    if (body.clearPasscode === true) {
      passcodeUpdate = { passcodeHash: '', passcodeSalt: '', wrappedSquadKey: '' };
    } else if (typeof body.passcodeVerifier === 'string' && body.passcodeVerifier.trim()) {
      const verifier = body.passcodeVerifier.trim();
      const salt = typeof body.passcodeSalt === 'string' ? body.passcodeSalt.trim() : '';
      const wrapped = typeof body.wrappedSquadKey === 'string' ? body.wrappedSquadKey.trim() : '';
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
        wrappedSquadKey: wrapped,
      };
    }

    try {
      const now = new Date().toISOString();
      await updateEncryptedSquadInDb(env, squad.squad_code, {
        status: nextStatus,
        configPayload: body.configPayload!,
        configIv: body.configIv!,
        updatedAt: now,
        passcodeUpdate,
      });

      const updatedSquadRow = {
        ...squad,
        status: nextStatus,
        passcode_hash: passcodeUpdate ? passcodeUpdate.passcodeHash : squad.passcode_hash,
        passcode_salt: passcodeUpdate ? passcodeUpdate.passcodeSalt : squad.passcode_salt,
        wrapped_squad_key: passcodeUpdate ? passcodeUpdate.wrappedSquadKey : squad.wrapped_squad_key,
        config_payload: body.configPayload!,
        config_iv: body.configIv!,
        updated_at: now,
      };
      const encrypted = await loadEncryptedSquadEnvelope(env, updatedSquadRow, `google:${host.sub}`);
      return jsonResponse({ encrypted });
    } catch (err) {
      return serverErrorResponse('PATCH /api/squads/:code (e2ee)', err, 'Failed to update squad');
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
  if (body.status !== undefined && !VALID_SQUAD_STATUSES.has(body.status)) {
    return errorResponse('Invalid squad status', 400);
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
    const existingCfg = parseConfigPayload(squad);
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

    let nextPasscodeHash = squad.passcode_hash;
    if (body.passcode === null || body.passcode === '') {
      nextPasscodeHash = '';
    } else if (typeof body.passcode === 'string' && body.passcode.trim()) {
      nextPasscodeHash = await hashPasscode(body.passcode);
    }

    await updateSquadInDb(env, squad.squad_code, {
      status: nextConfigPayload.status,
      passcodeHash: nextPasscodeHash,
      configPayload: nextConfigPayload,
      updatedAt: now,
    });

    const updatedSquadRow = {
      ...squad,
      status: nextConfigPayload.status,
      passcode_hash: nextPasscodeHash,
      config_payload: JSON.stringify(nextConfigPayload),
      updated_at: now,
    };
    const updated = await loadSquadState(env, updatedSquadRow, `google:${host.sub}`);
    return jsonResponse({ state: sanitizeSquadStateForClient(updated, `google:${host.sub}`) });
  } catch (err) {
    return serverErrorResponse('PATCH /api/squads/:code', err, 'Failed to update squad');
  }
};

export const onRequestDelete: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const host = await verifyHostIdToken(request.headers.get('Authorization'), env);
  if (!host) {
    return errorResponse('Google Host sign-in required', 401);
  }

  const squad = await getSquadByCode(env, code);
  if (!squad) {
    return errorResponse('Squad not found', 404);
  }
  if (squad.host_sub !== host.sub) {
    return errorResponse('Only the squad Host can delete this squad', 403);
  }

  try {
    await deleteSquadInDb(env, squad.squad_code);
    return jsonResponse({
      deleted: true,
      squadCode: squad.squad_code,
    });
  } catch (err) {
    return serverErrorResponse('DELETE /api/squads/:code', err, 'Failed to delete squad');
  }
};
