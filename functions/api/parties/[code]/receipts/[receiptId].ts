import { getReceiptById, requirePartyAccess } from '../../../_lib/sheets';
import { errorResponse, type Env } from '../../../_lib/types';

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
      headers: {
        'Content-Type': receipt.mimeType,
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Failed to load receipt', 500);
  }
};
