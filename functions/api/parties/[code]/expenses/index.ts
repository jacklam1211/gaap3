import type { Expense, ReceiptChunkPayload } from '../../../../../shared/types';
import { generateId } from '../../../_lib/crypto';
import {
  appendRow,
  loadPartyState,
  requirePartyAccess,
  serializeExpenseRow,
} from '../../../_lib/sheets';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';
import {
  MAX_ITEM_LEN,
  MAX_NOTE_LEN,
  MAX_SPLIT_MEMBERS,
  sanitizeSpreadsheetText,
  validateBaseAmountMinor,
  validateCurrencyCode,
  validateNumericString,
  validateReceiptPayload,
} from '../../../_lib/validation';

interface CreateExpenseBody {
  item: unknown;
  paidByMemberId: unknown;
  originalAmount: unknown;
  currency: unknown;
  fxRate?: unknown;
  baseAmountMinor: unknown;
  splitMemberIds: unknown;
  note?: unknown;
  createdByMemberId?: unknown;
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

  const item = typeof body.item === 'string' ? body.item.trim() : '';
  const paidByMemberId = typeof body.paidByMemberId === 'string' ? body.paidByMemberId.trim() : '';
  if (!item || item.length > MAX_ITEM_LEN) {
    return errorResponse(`item is required and must be at most ${MAX_ITEM_LEN} characters`, 400);
  }
  if (!paidByMemberId || paidByMemberId.length > 64) {
    return errorResponse('Valid paidByMemberId is required', 400);
  }

  if (
    !Array.isArray(body.splitMemberIds) ||
    body.splitMemberIds.length === 0 ||
    body.splitMemberIds.length > MAX_SPLIT_MEMBERS
  ) {
    return errorResponse('splitMemberIds must be a non-empty array', 400);
  }
  const splitMemberIds: string[] = [];
  for (const id of body.splitMemberIds) {
    if (typeof id !== 'string' || !id.trim() || id.trim().length > 64) {
      return errorResponse('Invalid member ID in splitMemberIds', 400);
    }
    splitMemberIds.push(id.trim());
  }

  const currency = validateCurrencyCode(body.currency, false);
  if (!currency) {
    return errorResponse('Valid 3-letter currency code is required', 400);
  }
  const originalAmount = validateNumericString(body.originalAmount, true);
  if (!originalAmount) {
    return errorResponse('Valid non-negative originalAmount is required', 400);
  }
  const fxRate = validateNumericString(body.fxRate ?? '1', false);
  if (!fxRate) {
    return errorResponse('Valid positive fxRate is required', 400);
  }
  const baseAmountMinor = validateBaseAmountMinor(body.baseAmountMinor);
  if (baseAmountMinor === null) {
    return errorResponse('Valid non-negative baseAmountMinor is required', 400);
  }

  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (body.note !== undefined && typeof body.note !== 'string') {
    return errorResponse('note must be a string', 400);
  }
  if (note.length > MAX_NOTE_LEN) {
    return errorResponse(`note must be at most ${MAX_NOTE_LEN} characters`, 400);
  }

  const createdByRaw =
    typeof body.createdByMemberId === 'string' && body.createdByMemberId.trim()
      ? body.createdByMemberId.trim()
      : paidByMemberId;
  if (createdByRaw.length > 64) {
    return errorResponse('Invalid createdByMemberId', 400);
  }

  let validatedReceipt: { mimeType: 'image/webp' | 'image/jpeg'; byteSize: number; chunks: string[] } | null = null;
  if (body.receipt !== undefined) {
    const check = validateReceiptPayload(body.receipt);
    if (!check.ok) {
      return errorResponse(check.error, check.status);
    }
    validatedReceipt = { mimeType: check.mimeType, byteSize: check.byteSize, chunks: check.chunks };
  }

  try {
    const state = await loadPartyState(env, access.master);
    if (state.config.status === 'settling' || state.config.status === 'settled') {
      return errorResponse('Expenses are locked during settlement', 409);
    }

    const now = new Date().toISOString();
    const expenseId = generateId('exp');
    let receiptId = '';

    if (validatedReceipt) {
      receiptId = generateId('rcp');
      const chunks = [
        validatedReceipt.chunks[0] ?? '',
        validatedReceipt.chunks[1] ?? '',
        validatedReceipt.chunks[2] ?? '',
        validatedReceipt.chunks[3] ?? '',
      ];
      await appendRow(env, access.master.spreadsheetId, 'Receipts!A:K', [
        receiptId,
        expenseId,
        validatedReceipt.mimeType,
        validatedReceipt.byteSize,
        validatedReceipt.chunks.length,
        chunks[0],
        chunks[1],
        chunks[2],
        chunks[3],
        createdByRaw,
        now,
      ]);
    }

    const expense: Expense = {
      expenseId,
      item: sanitizeSpreadsheetText(item),
      paidByMemberId,
      originalAmount,
      currency,
      fxRate,
      baseAmountMinor,
      splitMemberIds: Array.from(new Set(splitMemberIds)),
      receiptId,
      note: sanitizeSpreadsheetText(note),
      createdByMemberId: createdByRaw,
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    };

    await appendRow(env, access.master.spreadsheetId, 'Expenses!A:N', serializeExpenseRow(expense));
    return jsonResponse({ expense }, 201);
  } catch (err) {
    return serverErrorResponse('POST /api/parties/:code/expenses', err, 'Failed to create expense');
  }
};
