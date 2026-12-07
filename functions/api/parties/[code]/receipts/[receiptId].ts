import { getReceiptById, requirePartyAccess } from '../../../_lib/db';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';

export function buildReceiptHeaders(
  mimeType: 'image/webp' | 'image/jpeg' | 'application/json',
  hasPasscode: boolean,
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': mimeType,
    'X-Content-Type-Options': 'nosniff',
  };
  if (hasPasscode) {
    headers['Cache-Control'] = 'private, no-store';
    headers.Vary = 'X-Party-Passcode';
  } else {
    headers['Cache-Control'] = 'private, max-age=3600';
  }
  return headers;
}

export const onRequestGet: PagesFunction<Env, 'code' | 'receiptId'> = async ({
  request,
  env,
  params,
}) => {
  const code = String(params.code ?? '');
  const receiptId = String(params.receiptId ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  try {
    const receipt = await getReceiptById(env, access.party.party_code, receiptId);
    if (!receipt) {
      return errorResponse('Receipt not found', 404);
    }

    const imageMime: 'image/webp' | 'image/jpeg' =
      receipt.mime_type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
    const hasPasscode = Boolean(access.party.passcode_hash);

    if (receipt.data_iv) {
      return jsonResponse(
        {
          mimeType: imageMime,
          dataBase64: receipt.data_base64,
          dataIv: receipt.data_iv,
        },
        200,
        buildReceiptHeaders('application/json', hasPasscode),
      );
    }

    const binaryStr = atob(receipt.data_base64);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }

    return new Response(bytes, {
      status: 200,
      headers: buildReceiptHeaders(imageMime, hasPasscode),
    });
  } catch (err) {
    return serverErrorResponse('GET /api/parties/:code/receipts/:receiptId', err, 'Failed to load receipt');
  }
};
