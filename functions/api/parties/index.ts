import type { DateMode, Member, PartyConfig, PartyState } from '../../../shared/types';
import { generateId, generatePartyCode, hashPasscode, pickAvatarColor } from '../_lib/crypto';
import {
  createPartyInDb,
  partyCodeExists,
  sanitizePartyStateForClient,
} from '../_lib/db';
import { verifyHostIdToken } from '../_lib/googleAuth';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../_lib/types';
import {
  isValidCalendarDate,
  MAX_DESCRIPTION_LEN,
  MAX_PASSCODE_LEN,
  MAX_TITLE_LEN,
  sanitizeSpreadsheetText,
  validateCurrencyCode,
} from '../_lib/validation';

interface CreatePartyBody {
  title: string;
  description?: string;
  dateMode: DateMode;
  candidateStartDate?: string;
  candidateEndDate?: string;
  targetDurationDays?: number;
  confirmedStartDate?: string;
  confirmedEndDate?: string;
  baseCurrency: string;
  passcode?: string;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const host = await verifyHostIdToken(request.headers.get('Authorization'), env);
  if (!host) {
    return errorResponse('Google Host sign-in required', 401);
  }

  let body: CreatePartyBody;
  try {
    body = (await request.json()) as CreatePartyBody;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  const trimmedTitle = typeof body.title === 'string' ? body.title.trim() : '';
  if (!trimmedTitle) {
    return errorResponse('Party title is required', 400);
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
    let partyCode = generatePartyCode(8);
    let attempts = 0;
    while (await partyCodeExists(env, partyCode)) {
      attempts++;
      if (attempts > 10) {
        throw new Error('Unable to allocate unique party code');
      }
      partyCode = generatePartyCode(8);
    }

    const config: PartyConfig = {
      partyCode,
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

    await createPartyInDb(env, {
      partyCode,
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

    const initialState: PartyState = {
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
      { partyCode, state: sanitizePartyStateForClient(initialState, `google:${host.sub}`) },
      201,
    );
  } catch (err) {
    return serverErrorResponse('POST /api/parties', err, 'Failed to create party');
  }
};
