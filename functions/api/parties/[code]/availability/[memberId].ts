import {
  appendRow,
  findRowIndexById,
  getValues,
  requirePartyAccess,
  resolveCallerIdentity,
  updateRange,
} from '../../../_lib/sheets';
import { errorResponse, jsonResponse, type Env } from '../../../_lib/types';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const onRequestPut: PagesFunction<Env, 'code' | 'memberId'> = async ({
  request,
  env,
  params,
}) => {
  const code = String(params.code ?? '');
  const memberId = String(params.memberId ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  const caller = await resolveCallerIdentity(request, env);
  if (!caller) {
    return errorResponse('Identity required to save availability', 401);
  }

  // Enforce that callers can only update their own availability (or Host can manage)
  const memberRows = await getValues(env, access.master.spreadsheetId, 'Members!A2:H');
  const targetRow = memberRows.find((r) => r[0] === memberId && r[5] !== 'false');
  if (!targetRow) {
    return errorResponse('Member not found', 404);
  }
  const storedAuthKey = targetRow[7] ?? '';
  const isHostCaller = caller.googleUser?.sub === access.master.hostSub;
  if (storedAuthKey && storedAuthKey !== caller.authKey && !isHostCaller) {
    return errorResponse('You can only edit your own availability', 403);
  }

  let body: { dates?: string[] };
  try {
    body = (await request.json()) as { dates?: string[] };
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  const cleanDates = Array.from(
    new Set((body.dates ?? []).filter((d) => typeof d === 'string' && ISO_DATE_RE.test(d))),
  ).sort();
  const now = new Date().toISOString();

  try {
    const existingRow = await findRowIndexById(
      env,
      access.master.spreadsheetId,
      'Availability',
      memberId,
    );
    const datesJson = JSON.stringify(cleanDates);

    if (existingRow) {
      await updateRange(
        env,
        access.master.spreadsheetId,
        `Availability!A${existingRow}:C${existingRow}`,
        [[memberId, datesJson, now]],
      );
    } else {
      await appendRow(env, access.master.spreadsheetId, 'Availability!A:C', [
        memberId,
        datesJson,
        now,
      ]);
    }

    return jsonResponse({
      availability: { memberId, dates: cleanDates, updatedAt: now },
    });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Failed to save availability', 500);
  }
};
