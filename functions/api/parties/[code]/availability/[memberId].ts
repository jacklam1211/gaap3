import {
  listPartyMembers,
  parseConfigPayload,
  requirePartyAccess,
  resolveCallerIdentity,
  upsertAvailabilityInDb,
  upsertEncryptedAvailabilityInDb,
} from '../../../_lib/db';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';
import { isValidCiphertextField, validateAvailabilityDates } from '../../../_lib/validation';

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

  let body: { dates?: unknown; datesPayload?: unknown; datesIv?: unknown };
  try {
    body = (await request.json()) as { dates?: unknown; datesPayload?: unknown; datesIv?: unknown };
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  try {
    const memberRows = await listPartyMembers(env, access.party.party_code);
    const targetRow = memberRows.find((r) => r.member_id === memberId && Boolean(r.is_active));
    if (!targetRow) {
      return errorResponse('Member not found', 404);
    }

    const storedAuthKey = targetRow.auth_key ?? '';
    const isHostCaller = caller.googleUser?.sub === access.party.host_sub;
    if (storedAuthKey && storedAuthKey !== caller.authKey && !isHostCaller) {
      return errorResponse('You can only edit your own availability', 403);
    }

    if (access.party.encryption_version === 1) {
      if (!isValidCiphertextField(body.datesPayload, body.datesIv, 16_384)) {
        return errorResponse('Valid encrypted datesPayload and datesIv are required', 400);
      }
      const now = new Date().toISOString();
      await upsertEncryptedAvailabilityInDb(
        env,
        access.party.party_code,
        memberId,
        body.datesPayload as string,
        body.datesIv as string,
        now,
      );
      return jsonResponse({ updatedAt: now });
    }

    const cfg = parseConfigPayload(access.party);
    const validatedDates = validateAvailabilityDates(
      body.dates,
      cfg.candidateStartDate,
      cfg.candidateEndDate,
    );
    if (!validatedDates.ok) {
      return errorResponse(validatedDates.error, 400);
    }

    const cleanDates = validatedDates.dates;
    const now = new Date().toISOString();
    await upsertAvailabilityInDb(env, access.party.party_code, memberId, cleanDates, now);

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
