import type { Member } from '../../../../shared/types';
import { generateId, pickAvatarColor } from '../../_lib/crypto';
import {
  appendRow,
  getValues,
  requirePartyAccess,
  updateMasterParty,
} from '../../_lib/sheets';
import { errorResponse, jsonResponse, type Env } from '../../_lib/types';

export const onRequestPost: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  let body: { displayName?: string };
  try {
    body = (await request.json()) as { displayName?: string };
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  const displayName = (body.displayName ?? '').trim();
  if (!displayName) {
    return errorResponse('displayName is required', 400);
  }

  try {
    const existingRows = await getValues(env, access.master.spreadsheetId, 'Members!A2:F');
    const now = new Date().toISOString();
    const member: Member = {
      memberId: generateId('mem'),
      displayName,
      isHost: false,
      avatarColor: pickAvatarColor(existingRows.length),
      joinedAt: now,
      isActive: true,
    };

    await appendRow(env, access.master.spreadsheetId, 'Members!A:F', [
      member.memberId,
      member.displayName,
      String(member.isHost),
      member.avatarColor,
      member.joinedAt,
      String(member.isActive),
    ]);

    const activeCount = existingRows.filter((r) => Boolean(r[0]) && r[5] !== 'false').length + 1;
    await updateMasterParty(env, {
      ...access.master,
      memberCount: activeCount,
      updatedAt: now,
    });

    return jsonResponse({ member }, 201);
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Failed to add member', 500);
  }
};
