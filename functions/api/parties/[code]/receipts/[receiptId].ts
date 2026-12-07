import { getReceiptById, requirePartyAccess } from '../../../_lib/sheets';
import { errorResponse, serverErrorResponse, type Env } from '../../../_lib/types';

export function buildReceiptHeaders(
  mimeType: 'image/webp' | 'image/jpeg',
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
    const receipt = await getReceiptById(env, access.master.spreadsheetId, receiptId);
    if (!receipt) {
      return errorResponse('Receipt not found', 404);
    }

    const base64 = receipt.chunks.join('');
    const binaryStr = atob(base64);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }

    return new Response(bytes, {
      status: 200,
      headers: buildReceiptHeaders(receipt.mimeType, Boolean(access.master.passcodeHash)),
    });
  } catch (err) {
    return serverErrorResponse('GET /api/parties/:code/receipts/:receiptId', err, 'Failed to load receipt');
  }
};
