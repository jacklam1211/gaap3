import type { Member } from '../../../../shared/types';
import { generateId, pickAvatarColor } from '../../_lib/crypto';
import {
  addMemberInDb,
  listPartyMembers,
  type MemberProfilePayload,
  requirePartyAccess,
  resolveCallerIdentity,
} from '../../_lib/db';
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

function parseProfile(raw: string): Partial<MemberProfilePayload> {
  try {
    return JSON.parse(raw) as Partial<MemberProfilePayload>;
  } catch {
    return {};
  }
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
    const existingRows = await listPartyMembers(env, access.party.party_code);

    // Idempotent return if this Google user or Guest browser already joined
    const existingRow = existingRows.find(
      (r) => Boolean(r.is_active) && r.auth_key === caller.authKey,
    );
    if (existingRow) {
      const profile = parseProfile(existingRow.profile_payload);
      const member: Member = {
        memberId: existingRow.member_id,
        displayName: profile.displayName ?? rawName,
        isHost: Boolean(existingRow.is_host),
        avatarColor: profile.avatarColor || '#C2412B',
        joinedAt: existingRow.joined_at,
        isActive: true,
        authMode: caller.authMode,
      };
      return jsonResponse({ member }, 200);
    }

    const activeRows = existingRows.filter((r) => Boolean(r.is_active));
    const activeNames = activeRows.map((r) => parseProfile(r.profile_payload).displayName ?? '');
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

    const activeCount = activeRows.length + 1;
    await addMemberInDb(
      env,
      access.party.party_code,
      member,
      caller.authMode,
      caller.authKey,
      activeCount,
      now,
    );

    return jsonResponse({ member }, 201);
  } catch (err) {
    return serverErrorResponse('POST /api/parties/:code/members', err, 'Failed to add member');
  }
};
