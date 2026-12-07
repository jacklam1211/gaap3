import { extractSpreadsheetId } from '../../../shared/spreadsheetId';
import type { DateMode, PartyStatus } from '../../../shared/types';
import { generatePartyCode, hashPasscode } from '../_lib/crypto';
import { verifyHostIdToken } from '../_lib/googleAuth';
import {
  appendMasterParty,
  batchGetValues,
  listMasterParties,
  loadPartyState,
  type MasterPartyRow,
  writeConfigObject,
} from '../_lib/sheets';
import { errorResponse, jsonResponse, type Env } from '../_lib/types';

interface ImportPartyBody {
  spreadsheetId?: string;
  passcode?: string;
}

const VALID_STATUSES = new Set<PartyStatus>(['planning', 'active', 'settling', 'settled']);
const VALID_DATE_MODES = new Set<DateMode>(['single', 'range', 'confirmed']);

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const host = await verifyHostIdToken(request.headers.get('Authorization'), env);
  if (!host) {
    return errorResponse('Google Host sign-in required', 401);
  }

  let body: ImportPartyBody;
  try {
    body = (await request.json()) as ImportPartyBody;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  const spreadsheetId = extractSpreadsheetId(body.spreadsheetId ?? '');
  if (!spreadsheetId) {
    return errorResponse('Invalid Google Spreadsheet URL or ID', 400);
  }

  const existing = await listMasterParties(env);
  const dup = existing.find((p) => p.spreadsheetId === spreadsheetId);
  if (dup) {
    if (dup.hostSub === host.sub) {
      return jsonResponse(
        { error: 'This spreadsheet is already imported', partyCode: dup.partyCode },
        409,
      );
    }
    return errorResponse('Only the original party Host can import this spreadsheet', 403);
  }

  let probe: Record<string, string[][]>;
  try {
    probe = await batchGetValues(env, spreadsheetId, ['Config!A2:B', 'Members!A2:H']);
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 403) {
      return jsonResponse(
        {
          error:
            'Cannot access this spreadsheet. Make sure it was created by gaap3 or shared with the app service account.',
          code: 'SHEET_ACCESS_DENIED',
        },
        403,
      );
    }
    if (status === 404) {
      return errorResponse('Spreadsheet not found in Google Drive', 404);
    }
    if (status === 400) {
      return errorResponse('This spreadsheet is not a valid gaap3 party sheet', 400);
    }
    return errorResponse(err instanceof Error ? err.message : 'Failed to read spreadsheet', 500);
  }

  const cfgMap = new Map<string, string>();
  for (const row of probe['Config!A2:B'] ?? []) {
    if (row[0]) cfgMap.set(row[0], row[1] ?? '');
  }

  const sheetHostSub = (cfgMap.get('hostSub') ?? '').trim();
  const title = (cfgMap.get('title') ?? '').trim();
  if (!sheetHostSub || !title) {
    return errorResponse('This spreadsheet is not a valid gaap3 party sheet', 400);
  }

  if (sheetHostSub !== host.sub) {
    return errorResponse('Only the original party Host can import this spreadsheet', 403);
  }

  const existingCodes = new Set(existing.map((p) => p.partyCode.toUpperCase()));
  const rawCode = (cfgMap.get('partyCode') ?? '').trim().toUpperCase();
  let partyCode = rawCode;
  let codeChanged = false;
  if (!/^[A-Z0-9]{4,16}$/.test(rawCode) || existingCodes.has(rawCode)) {
    partyCode = generatePartyCode(8);
    while (existingCodes.has(partyCode)) {
      partyCode = generatePartyCode(8);
    }
    codeChanged = true;
  }

  const now = new Date().toISOString();
  const rawStatus = cfgMap.get('status') as PartyStatus | undefined;
  const status: PartyStatus = rawStatus && VALID_STATUSES.has(rawStatus) ? rawStatus : 'planning';

  const rawDateMode = cfgMap.get('dateMode') as DateMode | undefined;
  const dateMode: DateMode =
    rawDateMode && VALID_DATE_MODES.has(rawDateMode) ? rawDateMode : 'single';

  const baseCurrency = (cfgMap.get('baseCurrency') || 'HKD').toUpperCase();
  const createdAt = cfgMap.get('createdAt') || now;

  const rawMembers = probe['Members!A2:H'] ?? [];
  const activeMemberCount = Math.max(
    1,
    rawMembers.filter((r) => Boolean(r[0]) && r[5] !== 'false').length,
  );

  const passcodeHash = body.passcode?.trim() ? await hashPasscode(body.passcode) : '';

  const masterRow: MasterPartyRow = {
    rowIndex: 0,
    partyCode,
    spreadsheetId,
    title,
    hostSub: host.sub,
    hostName: host.name,
    hostEmail: host.email,
    status,
    dateMode,
    baseCurrency,
    passcodeHash,
    memberCount: activeMemberCount,
    createdAt,
    updatedAt: now,
  };

  try {
    const state = await loadPartyState(env, masterRow, `google:${host.sub}`);

    if (codeChanged || state.config.partyCode !== partyCode) {
      const nextConfig = {
        ...state.config,
        partyCode,
        updatedAt: now,
      };
      await writeConfigObject(env, spreadsheetId, nextConfig);
      state.config = nextConfig;
    }

    await appendMasterParty(env, {
      partyCode,
      spreadsheetId,
      title,
      hostSub: host.sub,
      hostName: host.name,
      hostEmail: host.email,
      status,
      dateMode,
      baseCurrency,
      passcodeHash,
      memberCount: activeMemberCount,
      createdAt,
      updatedAt: now,
    });

    return jsonResponse({ partyCode, state, codeChanged }, 201);
  } catch (err) {
    const errStatus = (err as { status?: number }).status;
    if (errStatus === 400) {
      return errorResponse('This spreadsheet is not a valid gaap3 party sheet', 400);
    }
    return errorResponse(err instanceof Error ? err.message : 'Failed to import spreadsheet', 500);
  }
};
