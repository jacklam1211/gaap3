import type { Member } from '../../../../shared/types';
import { generateId, pickAvatarColor } from '../../_lib/crypto';
import {
  appendRow,
  getValues,
  requirePartyAccess,
  resolveCallerIdentity,
  updateMasterParty,
} from '../../_lib/sheets';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../_lib/types';
import { MAX_DISPLAY_NAME_LEN, sanitizeSpreadsheetText } from '../../_lib/validation';

function disambiguateName(baseName: string, existingActiveNames: string[]): string {
  const taken = new Set(existingActiveNames.map((n) => n.trim().toLowerCase()));
  if (!taken.has(baseName.toLowerCase())) return baseName;
  let suffix = 2;
  while (taken.has(`${baseName} (${suffix})`.toLowerCase())) {
    suffix++;
  }
  return `${baseName} (${suffix})`;
}

export const onRequestPost: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  const caller = await resolveCallerIdentity(request, env);
  if (!caller) {
    return errorResponse('Google sign-in or guest token is required', 400);
  }

  let body: { displayName?: string };
  try {
    body = (await request.json()) as { displayName?: string };
  } catch {
    body = {};
  }

  const bodyName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
  const rawName = bodyName || caller.googleUser?.name?.trim() || '';
  if (!rawName) {
    return errorResponse('displayName is required', 400);
  }
  if (rawName.length > MAX_DISPLAY_NAME_LEN) {
    return errorResponse(`displayName must be at most ${MAX_DISPLAY_NAME_LEN} characters`, 400);
  }

  try {
    const existingRows = await getValues(env, access.master.spreadsheetId, 'Members!A2:H');

    // Idempotent return if this Google user or Guest browser already joined
    const existingRow = existingRows.find(
      (r) => Boolean(r[0]) && r[5] !== 'false' && r[7] === caller.authKey,
    );
    if (existingRow) {
      const member: Member = {
        memberId: existingRow[0],
        displayName: existingRow[1] ?? rawName,
        isHost: existingRow[2] === 'true',
        avatarColor: existingRow[3] || '#C2412B',
        joinedAt: existingRow[4] ?? '',
        isActive: true,
        authMode: caller.authMode,
      };
      return jsonResponse({ member }, 200);
    }

    const activeNames = existingRows
      .filter((r) => Boolean(r[0]) && r[5] !== 'false')
      .map((r) => r[1] ?? '');
    const finalName = sanitizeSpreadsheetText(disambiguateName(rawName, activeNames));

    const now = new Date().toISOString();
    const member: Member = {
      memberId: generateId('mem'),
      displayName: finalName,
      isHost: false,
      avatarColor: pickAvatarColor(existingRows.length),
      joinedAt: now,
      isActive: true,
      authMode: caller.authMode,
    };

    await appendRow(env, access.master.spreadsheetId, 'Members!A:H', [
      member.memberId,
      member.displayName,
      String(member.isHost),
      member.avatarColor,
      member.joinedAt,
      String(member.isActive),
      caller.authMode,
      caller.authKey,
    ]);

    const activeCount = existingRows.filter((r) => Boolean(r[0]) && r[5] !== 'false').length + 1;
    await updateMasterParty(env, {
      ...access.master,
      memberCount: activeCount,
      updatedAt: now,
    });

    return jsonResponse({ member }, 201);
  } catch (err) {
    return serverErrorResponse('POST /api/parties/:code/members', err, 'Failed to add member');
  }
};
