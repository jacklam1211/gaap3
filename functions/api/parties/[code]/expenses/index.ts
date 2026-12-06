import type { Expense, ReceiptChunkPayload } from '../../../../../shared/types';
import { generateId } from '../../../_lib/crypto';
import {
  appendRow,
  loadPartyState,
  requirePartyAccess,
  serializeExpenseRow,
} from '../../../_lib/sheets';
import { errorResponse, jsonResponse, type Env } from '../../../_lib/types';

interface CreateExpenseBody {
  item: string;
  paidByMemberId: string;
  originalAmount: string;
  currency: string;
  fxRate: string;
  baseAmountMinor: number;
  splitMemberIds: string[];
  note?: string;
  createdByMemberId: string;
  receipt?: ReceiptChunkPayload;
}

export const onRequestPost: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  let body: CreateExpenseBody;
  try {
    body = (await request.json()) as CreateExpenseBody;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  if (!body.item?.trim() || !body.paidByMemberId || !body.splitMemberIds?.length) {
    return errorResponse('item, paidByMemberId, and splitMemberIds are required', 400);
  }

  try {
    const state = await loadPartyState(env, access.master);
    if (state.config.status === 'settling' || state.config.status === 'settled') {
      return errorResponse('Expenses are locked during settlement', 409);
    }

    const now = new Date().toISOString();
    const expenseId = generateId('exp');
    let receiptId = '';

    if (body.receipt && body.receipt.chunks?.length) {
      if (body.receipt.chunks.length > 4 || body.receipt.chunks.some((c) => c.length > 45_000)) {
        return errorResponse('Receipt exceeds maximum 4x45,000-char chunk size', 413);
      }
      receiptId = generateId('rcp');
      const chunks = [
        body.receipt.chunks[0] ?? '',
        body.receipt.chunks[1] ?? '',
        body.receipt.chunks[2] ?? '',
        body.receipt.chunks[3] ?? '',
      ];
      await appendRow(env, access.master.spreadsheetId, 'Receipts!A:K', [
        receiptId,
        expenseId,
        body.receipt.mimeType,
        body.receipt.byteSize,
        body.receipt.chunks.length,
        chunks[0],
        chunks[1],
        chunks[2],
        chunks[3],
        body.createdByMemberId || body.paidByMemberId,
        now,
      ]);
    }

    const expense: Expense = {
      expenseId,
      item: body.item.trim(),
      paidByMemberId: body.paidByMemberId,
      originalAmount: String(body.originalAmount),
      currency: body.currency.toUpperCase(),
      fxRate: String(body.fxRate || '1'),
      baseAmountMinor: Math.round(Number(body.baseAmountMinor) || 0),
      splitMemberIds: body.splitMemberIds,
      receiptId,
      note: (body.note ?? '').trim(),
      createdByMemberId: body.createdByMemberId || body.paidByMemberId,
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    };

    await appendRow(env, access.master.spreadsheetId, 'Expenses!A:N', serializeExpenseRow(expense));
    return jsonResponse({ expense }, 201);
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Failed to create expense', 500);
  }
};
