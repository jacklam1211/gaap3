import type {
  EncryptedExpenseWire,
  Expense,
  ReceiptChunkPayload,
} from '../../../../../shared/types';
import { generateId } from '../../../_lib/crypto';
import {
  createEncryptedExpenseInDb,
  createExpenseInDb,
  requirePartyAccess,
} from '../../../_lib/db';
import { errorResponse, jsonResponse, serverErrorResponse, type Env } from '../../../_lib/types';
import {
  isValidCiphertextField,
  isValidRecordId,
  MAX_ITEM_LEN,
  MAX_NOTE_LEN,
  MAX_SPLIT_MEMBERS,
  sanitizeSpreadsheetText,
  validateBaseAmountMinor,
  validateCurrencyCode,
  validateEncryptedReceiptPayload,
  validateNumericString,
  validateReceiptPayload,
} from '../../../_lib/validation';

interface CreateExpenseBody {
  // E2EE fields
  expenseId?: unknown;
  receiptId?: unknown;
  expensePayload?: unknown;
  expenseIv?: unknown;
  // Legacy / shared fields
  item?: unknown;
  paidByMemberId?: unknown;
  originalAmount?: unknown;
  currency?: unknown;
  fxRate?: unknown;
  baseAmountMinor?: unknown;
  splitMemberIds?: unknown;
  note?: unknown;
  createdByMemberId?: unknown;
  receipt?: unknown;
}

export const onRequestPost: PagesFunction<Env, 'code'> = async ({ request, env, params }) => {
  const code = String(params.code ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  if (access.party.status === 'settling' || access.party.status === 'settled') {
    return errorResponse('Expenses are locked during settlement', 409);
  }

  let body: CreateExpenseBody;
  try {
    body = (await request.json()) as CreateExpenseBody;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  if (access.party.encryption_version === 1) {
    if (!isValidRecordId(body.expenseId, 'exp')) {
      return errorResponse('Valid expenseId is required', 400);
    }
    if (!isValidCiphertextField(body.expensePayload, body.expenseIv, 16_384)) {
      return errorResponse('Valid encrypted expensePayload and expenseIv are required', 400);
    }

    let receiptId = '';
    let validatedEncryptedReceipt:
      | { mimeType: 'image/webp' | 'image/jpeg'; byteSize: number; dataBase64: string; dataIv: string }
      | undefined;

    if (body.receipt !== undefined) {
      if (!isValidRecordId(body.receiptId, 'rcp')) {
        return errorResponse('Valid receiptId is required when receipt is attached', 400);
      }
      const check = validateEncryptedReceiptPayload(body.receipt);
      if (!check.ok) {
        return errorResponse(check.error, check.status);
      }
      receiptId = body.receiptId;
      validatedEncryptedReceipt = {
        mimeType: check.mimeType,
        byteSize: check.byteSize,
        dataBase64: check.dataBase64,
        dataIv: check.dataIv,
      };
    }

    try {
      const now = new Date().toISOString();
      await createEncryptedExpenseInDb(
        env,
        access.party.party_code,
        {
          expenseId: body.expenseId,
          receiptId,
          expensePayload: body.expensePayload as string,
          expenseIv: body.expenseIv as string,
          now,
        },
        validatedEncryptedReceipt,
      );

      const encryptedExpense: EncryptedExpenseWire = {
        expenseId: body.expenseId,
        receiptId,
        expensePayload: body.expensePayload as string,
        expenseIv: body.expenseIv as string,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      };
      return jsonResponse({ encryptedExpense }, 201);
    } catch (err) {
      return serverErrorResponse('POST /api/parties/:code/expenses (e2ee)', err, 'Failed to create expense');
    }
  }

  // Legacy plaintext v0 path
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

  let validatedReceipt: ReceiptChunkPayload | undefined;
  if (body.receipt !== undefined) {
    const check = validateReceiptPayload(body.receipt);
    if (!check.ok) {
      return errorResponse(check.error, check.status);
    }
    validatedReceipt = {
      mimeType: check.mimeType,
      byteSize: check.byteSize,
      chunks: check.chunks,
    };
  }

  try {
    const now = new Date().toISOString();
    const expenseId = generateId('exp');
    const receiptId = validatedReceipt ? generateId('rcp') : '';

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

    await createExpenseInDb(env, access.party.party_code, expense, validatedReceipt);
    return jsonResponse({ expense }, 201);
  } catch (err) {
    return serverErrorResponse('POST /api/parties/:code/expenses', err, 'Failed to create expense');
  }
};
