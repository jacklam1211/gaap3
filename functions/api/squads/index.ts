import type { DateMode, Member, SquadConfig, SquadState, SquadStatus } from '../../../shared/types';
import { generateId, generateSquadCode, hashPasscode, pickAvatarColor } from '../_lib/crypto';
import {
  createEncryptedSquadInDb,
  createSquadInDb,
  loadEncryptedSquadEnvelope,
  normalizeSquadCode,
  squadCodeExists,
  sanitizeSquadStateForClient,
} from '../_lib/db';
import { verifyHostIdToken } from '../_lib/googleAuth';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../_lib/types';
import {
  isValidCalendarDate,
  isValidCiphertextField,
  isValidSquadCode,
  isValidRecordId,
  MAX_DESCRIPTION_LEN,
  MAX_PASSCODE_LEN,
  MAX_TITLE_LEN,
  sanitizeSpreadsheetText,
  validateCurrencyCode,
} from '../_lib/validation';

interface CreateSquadBody {
  encryptionVersion?: number;
  squadCode?: string;
  hostMemberId?: string;
  status?: SquadStatus;
  configPayload?: string;
  configIv?: string;
  hostProfilePayload?: string;
  hostProfileIv?: string;
  passcodeVerifier?: string;
  passcodeSalt?: string;
  wrappedSquadKey?: string;
  title?: string;
  description?: string;
  dateMode?: DateMode;
  candidateStartDate?: string;
  candidateEndDate?: string;
  targetDurationDays?: number;
  confirmedStartDate?: string;
  confirmedEndDate?: string;
  baseCurrency?: string;
  passcode?: string;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const host = await verifyHostIdToken(request.headers.get('Authorization'), env);
  if (!host) {
    return errorResponse('Google Host sign-in required', 401);
  }

  let body: CreateSquadBody;
  try {
    body = (await request.json()) as CreateSquadBody;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  if (body.encryptionVersion === 1) {
    if (!isValidSquadCode(body.squadCode)) {
      return errorResponse('Valid squadCode is required', 400);
    }
    if (!isValidRecordId(body.hostMemberId, 'mem')) {
      return errorResponse('Valid hostMemberId is required', 400);
    }
    if (!isValidCiphertextField(body.configPayload, body.configIv, 16_384)) {
      return errorResponse('Valid encrypted configPayload and configIv are required', 400);
    }
    if (!isValidCiphertextField(body.hostProfilePayload, body.hostProfileIv, 4_096)) {
      return errorResponse('Valid encrypted hostProfilePayload and hostProfileIv are required', 400);
    }

    const passcodeVerifier = typeof body.passcodeVerifier === 'string' ? body.passcodeVerifier.trim() : '';
    const passcodeSalt = typeof body.passcodeSalt === 'string' ? body.passcodeSalt.trim() : '';
    const wrappedSquadKey = typeof body.wrappedSquadKey === 'string' ? body.wrappedSquadKey.trim() : '';
    if (passcodeVerifier) {
      if (
        passcodeVerifier.length > 256 ||
        !passcodeSalt ||
        passcodeSalt.length > 64 ||
        !wrappedSquadKey ||
        wrappedSquadKey.length > 512
      ) {
        return errorResponse('Invalid passcode wrapping fields', 400);
      }
    }

    const squadCode = normalizeSquadCode(body.squadCode);
    const status: SquadStatus = body.status === 'active' ? 'active' : 'planning';

    try {
      if (await squadCodeExists(env, squadCode)) {
        return jsonResponse({ error: 'Squad code already exists', code: 'SQUAD_CODE_TAKEN' }, 409);
      }

      const now = new Date().toISOString();
      const passcodeHash = passcodeVerifier ? await hashPasscode(passcodeVerifier) : '';
      const squadRow = await createEncryptedSquadInDb(env, {
        squadCode,
        hostSub: host.sub,
        hostMemberId: body.hostMemberId,
        status,
        passcodeHash,
        passcodeSalt: passcodeVerifier ? passcodeSalt : '',
        wrappedSquadKey: passcodeVerifier ? wrappedSquadKey : '',
        configPayload: body.configPayload!,
        configIv: body.configIv!,
        hostProfilePayload: body.hostProfilePayload!,
        hostProfileIv: body.hostProfileIv!,
        now,
      });

      const encrypted = await loadEncryptedSquadEnvelope(env, squadRow, `google:${host.sub}`);
      return jsonResponse({ squadCode, encrypted }, 201);
    } catch (err) {
      return serverErrorResponse('POST /api/squads (e2ee)', err, 'Failed to create squad');
    }
  }

  // Legacy plaintext v0 path
  const trimmedTitle = typeof body.title === 'string' ? body.title.trim() : '';
  if (!trimmedTitle) {
    return errorResponse('Squad title is required', 400);
  }
  if (trimmedTitle.length > MAX_TITLE_LEN) {
    return errorResponse(`Title must be at most ${MAX_TITLE_LEN} characters`, 400);
  }

  const trimmedDesc = typeof body.description === 'string' ? body.description.trim() : '';
  if (trimmedDesc.length > MAX_DESCRIPTION_LEN) {
    return errorResponse(`Description must be at most ${MAX_DESCRIPTION_LEN} characters`, 400);
  }
  const trimmedPasscode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
  if (trimmedPasscode.length > MAX_PASSCODE_LEN) {
    return errorResponse(`Passcode must be at most ${MAX_PASSCODE_LEN} characters`, 400);
  }

  const baseCurrency = validateCurrencyCode(body.baseCurrency || 'HKD', true);
  if (!baseCurrency) {
    return errorResponse('Unsupported baseCurrency', 400);
  }

  const dateMode: DateMode =
    body.dateMode === 'range' || body.dateMode === 'confirmed' ? body.dateMode : 'single';
  const candidateStartDate =
    dateMode === 'confirmed'
      ? ''
      : typeof body.candidateStartDate === 'string'
        ? body.candidateStartDate.trim()
        : '';
  const candidateEndDate =
    dateMode === 'confirmed'
      ? ''
      : typeof body.candidateEndDate === 'string'
        ? body.candidateEndDate.trim()
        : '';
  const confirmedStartDate =
    dateMode === 'confirmed'
      ? typeof body.confirmedStartDate === 'string'
        ? body.confirmedStartDate.trim()
        : ''
      : '';
  const confirmedEndDate =
    dateMode === 'confirmed'
      ? (typeof body.confirmedEndDate === 'string' ? body.confirmedEndDate.trim() : '') ||
        confirmedStartDate
      : '';

  if (
    (candidateStartDate && !isValidCalendarDate(candidateStartDate)) ||
    (candidateEndDate && !isValidCalendarDate(candidateEndDate)) ||
    (confirmedStartDate && !isValidCalendarDate(confirmedStartDate)) ||
    (confirmedEndDate && !isValidCalendarDate(confirmedEndDate))
  ) {
    return errorResponse('Invalid date format; expected YYYY-MM-DD', 400);
  }

  const rawDuration = Number(body.targetDurationDays ?? 0);
  if (dateMode === 'range' && (!Number.isFinite(rawDuration) || rawDuration < 0 || rawDuration > 180)) {
    return errorResponse('targetDurationDays must be between 0 and 180', 400);
  }
  const targetDurationDays = dateMode === 'range' ? Math.round(rawDuration) : 0;

  const now = new Date().toISOString();
  const hostMemberId = generateId('mem');
  const status = dateMode === 'confirmed' ? 'active' : 'planning';

  const safeTitle = sanitizeSpreadsheetText(trimmedTitle);
  const safeDesc = sanitizeSpreadsheetText(trimmedDesc);
  const safeHostName = sanitizeSpreadsheetText(host.name || 'Host');

  const passcodeHash = trimmedPasscode ? await hashPasscode(trimmedPasscode) : '';

  try {
    let squadCode = generateSquadCode(8);
    let attempts = 0;
    while (await squadCodeExists(env, squadCode)) {
      attempts++;
      if (attempts > 10) {
        throw new Error('Unable to allocate unique squad code');
      }
      squadCode = generateSquadCode(8);
    }

    const config: SquadConfig = {
      squadCode,
      title: safeTitle,
      description: safeDesc,
      hostSub: host.sub,
      hostMemberId,
      status,
      dateMode,
      candidateStartDate,
      candidateEndDate,
      targetDurationDays,
      confirmedStartDate,
      confirmedEndDate,
      baseCurrency,
      settlementMode: 'simplified',
      createdAt: now,
      updatedAt: now,
    };

    const hostMember: Member = {
      memberId: hostMemberId,
      displayName: safeHostName,
      isHost: true,
      avatarColor: pickAvatarColor(0),
      joinedAt: now,
      isActive: true,
      authMode: 'google',
    };

    await createSquadInDb(env, {
      squadCode,
      hostSub: host.sub,
      status,
      passcodeHash,
      configPayload: {
        ...config,
        hostName: safeHostName,
        hostEmail: host.email,
      },
      hostMember,
      now,
    });

    const initialState: SquadState = {
      hasPasscode: Boolean(passcodeHash),
      hostName: safeHostName,
      currentMemberId: hostMemberId,
      config,
      members: [hostMember],
      availability: [],
      expenses: [],
      settlements: [],
    };

    return jsonResponse(
      { squadCode, state: sanitizeSquadStateForClient(initialState, `google:${host.sub}`) },
      201,
    );
  } catch (err) {
    return serverErrorResponse('POST /api/squads', err, 'Failed to create squad');
  }
};
