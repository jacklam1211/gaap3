import type { DateMode, Member, PartyConfig } from '../../../shared/types';
import { generateId, generatePartyCode, hashPasscode, pickAvatarColor } from '../_lib/crypto';
import { verifyHostIdToken } from '../_lib/googleAuth';
import {
  appendMasterParty,
  initializePartySpreadsheet,
  listMasterParties,
  loadPartyState,
} from '../_lib/sheets';
import { errorResponse, jsonResponse, type Env } from '../_lib/types';

interface CreatePartyBody {
  spreadsheetId: string;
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

  if (!body.spreadsheetId?.trim() || !body.title?.trim()) {
    return errorResponse('spreadsheetId and title are required', 400);
  }

  const now = new Date().toISOString();
  const existing = await listMasterParties(env);
  const existingCodes = new Set(existing.map((p) => p.partyCode.toUpperCase()));

  let partyCode = generatePartyCode(8);
  while (existingCodes.has(partyCode)) {
    partyCode = generatePartyCode(8);
  }

  const hostMemberId = generateId('mem');
  const dateMode: DateMode =
    body.dateMode === 'range' || body.dateMode === 'confirmed' ? body.dateMode : 'single';
  const status = dateMode === 'confirmed' ? 'active' : 'planning';

  const config: PartyConfig = {
    partyCode,
    title: body.title.trim(),
    description: (body.description ?? '').trim(),
    hostSub: host.sub,
    hostMemberId,
    status,
    dateMode,
    candidateStartDate: dateMode === 'confirmed' ? '' : (body.candidateStartDate ?? ''),
    candidateEndDate: dateMode === 'confirmed' ? '' : (body.candidateEndDate ?? ''),
    targetDurationDays: dateMode === 'range' ? Number(body.targetDurationDays ?? 0) || 0 : 0,
    confirmedStartDate: dateMode === 'confirmed' ? (body.confirmedStartDate ?? '') : '',
    confirmedEndDate:
      dateMode === 'confirmed'
        ? body.confirmedEndDate || body.confirmedStartDate || ''
        : '',
    baseCurrency: (body.baseCurrency || 'HKD').toUpperCase(),
    settlementMode: 'simplified',
    createdAt: now,
    updatedAt: now,
  };

  const hostMember: Member = {
    memberId: hostMemberId,
    displayName: host.name || 'Host',
    isHost: true,
    avatarColor: pickAvatarColor(0),
    joinedAt: now,
    isActive: true,
  };

  const passcodeHash = body.passcode?.trim() ? await hashPasscode(body.passcode) : '';

  try {
    await initializePartySpreadsheet(env, body.spreadsheetId.trim(), config, hostMember);
    await appendMasterParty(env, {
      partyCode,
      spreadsheetId: body.spreadsheetId.trim(),
      title: config.title,
      hostSub: host.sub,
      hostName: host.name,
      hostEmail: host.email,
      status: config.status,
      dateMode: config.dateMode,
      baseCurrency: config.baseCurrency,
      passcodeHash,
      memberCount: 1,
      createdAt: now,
      updatedAt: now,
    });

    const state = await loadPartyState(env, {
      rowIndex: 0,
      partyCode,
      spreadsheetId: body.spreadsheetId.trim(),
      title: config.title,
      hostSub: host.sub,
      hostName: host.name,
      hostEmail: host.email,
      status: config.status,
      dateMode: config.dateMode,
      baseCurrency: config.baseCurrency,
      passcodeHash,
      memberCount: 1,
      createdAt: now,
      updatedAt: now,
    }, `google:${host.sub}`);

    return jsonResponse({ partyCode, state }, 201);
  } catch (err) {
    return errorResponse(
      err instanceof Error ? err.message : 'Failed to initialize Party Spreadsheet',
      500,
    );
  }
};
