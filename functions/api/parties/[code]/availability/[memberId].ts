import {
  appendRow,
  batchGetValues,
  findRowIndexById,
  requirePartyAccess,
  resolveCallerIdentity,
  updateRange,
} from '../../../_lib/sheets';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';
import { validateAvailabilityDates } from '../../../_lib/validation';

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

  let body: { dates?: unknown };
  try {
    body = (await request.json()) as { dates?: unknown };
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  try {
    const data = await batchGetValues(env, access.master.spreadsheetId, [
      'Config!A2:B',
      'Members!A2:H',
    ]);
    const cfgMap = new Map<string, string>();
    for (const row of data['Config!A2:B'] ?? []) {
      if (row[0]) cfgMap.set(row[0], row[1] ?? '');
    }

    const memberRows = data['Members!A2:H'] ?? [];
    const targetRow = memberRows.find((r) => r[0] === memberId && r[5] !== 'false');
    if (!targetRow) {
      return errorResponse('Member not found', 404);
    }
    const storedAuthKey = targetRow[7] ?? '';
    const isHostCaller = caller.googleUser?.sub === access.master.hostSub;
    if (storedAuthKey && storedAuthKey !== caller.authKey && !isHostCaller) {
      return errorResponse('You can only edit your own availability', 403);
    }

    const validatedDates = validateAvailabilityDates(
      body.dates,
      cfgMap.get('candidateStartDate'),
      cfgMap.get('candidateEndDate'),
    );
    if (!validatedDates.ok) {
      return errorResponse(validatedDates.error, 400);
    }
    const cleanDates = validatedDates.dates;
    const now = new Date().toISOString();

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
      availability: {
        memberId,
        dates: cleanDates,
        updatedAt: now,
      },
    });
  } catch (err) {
    return serverErrorResponse('PUT /api/parties/:code/availability/:memberId', err, 'Failed to save availability');
  }
};
