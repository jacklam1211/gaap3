import type { Expense } from '../../../../../shared/types';
import {
  findRowIndexById,
  getValues,
  loadPartyState,
  requirePartyAccess,
  serializeExpenseRow,
  updateRange,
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
} from '../../../_lib/validation';

export const onRequestPatch: PagesFunction<Env, 'code' | 'expenseId'> = async ({
  request,
  env,
  params,
}) => {
  const code = String(params.code ?? '');
  const expenseId = String(params.expenseId ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  let body: Partial<Record<keyof Expense, unknown>>;
  try {
    body = (await request.json()) as Partial<Record<keyof Expense, unknown>>;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  let nextItem: string | undefined;
  if (body.item !== undefined) {
    if (typeof body.item !== 'string' || !body.item.trim() || body.item.trim().length > MAX_ITEM_LEN) {
      return errorResponse(`item must be 1 to ${MAX_ITEM_LEN} characters`, 400);
    }
    nextItem = sanitizeSpreadsheetText(body.item.trim());
  }

  let nextPaidBy: string | undefined;
  if (body.paidByMemberId !== undefined) {
    if (
      typeof body.paidByMemberId !== 'string' ||
      !body.paidByMemberId.trim() ||
      body.paidByMemberId.trim().length > 64
    ) {
      return errorResponse('Invalid paidByMemberId', 400);
    }
    nextPaidBy = body.paidByMemberId.trim();
  }

  let nextOriginalAmount: string | undefined;
  if (body.originalAmount !== undefined) {
    const parsed = validateNumericString(body.originalAmount, true);
    if (!parsed) {
      return errorResponse('Invalid originalAmount', 400);
    }
    nextOriginalAmount = parsed;
  }

  let nextCurrency: string | undefined;
  if (body.currency !== undefined) {
    const parsed = validateCurrencyCode(body.currency, false);
    if (!parsed) {
      return errorResponse('Invalid 3-letter currency code', 400);
    }
    nextCurrency = parsed;
  }

  let nextFxRate: string | undefined;
  if (body.fxRate !== undefined) {
    const parsed = validateNumericString(body.fxRate, false);
    if (!parsed) {
      return errorResponse('Invalid positive fxRate', 400);
    }
    nextFxRate = parsed;
  }

  let nextBaseAmountMinor: number | undefined;
  if (body.baseAmountMinor !== undefined) {
    const parsed = validateBaseAmountMinor(body.baseAmountMinor);
    if (parsed === null) {
      return errorResponse('baseAmountMinor must be a finite non-negative integer', 400);
    }
    nextBaseAmountMinor = parsed;
  }

  let nextSplitIds: string[] | undefined;
  if (body.splitMemberIds !== undefined) {
    if (
      !Array.isArray(body.splitMemberIds) ||
      body.splitMemberIds.length === 0 ||
      body.splitMemberIds.length > MAX_SPLIT_MEMBERS
    ) {
      return errorResponse('splitMemberIds must be a non-empty array', 400);
    }
    const cleaned: string[] = [];
    for (const id of body.splitMemberIds) {
      if (typeof id !== 'string' || !id.trim() || id.trim().length > 64) {
        return errorResponse('Invalid member ID in splitMemberIds', 400);
      }
      cleaned.push(id.trim());
    }
    nextSplitIds = Array.from(new Set(cleaned));
  }

  let nextNote: string | undefined;
  if (body.note !== undefined) {
    if (typeof body.note !== 'string' || body.note.trim().length > MAX_NOTE_LEN) {
      return errorResponse(`note must be at most ${MAX_NOTE_LEN} characters`, 400);
    }
    nextNote = sanitizeSpreadsheetText(body.note.trim());
  }

  try {
    const state = await loadPartyState(env, access.master);
    if (state.config.status === 'settling' || state.config.status === 'settled') {
      return errorResponse('Expenses are locked during settlement', 409);
    }

    const existing = state.expenses.find((e) => e.expenseId === expenseId);
    const rowIndex = await findRowIndexById(env, access.master.spreadsheetId, 'Expenses', expenseId);
    if (!existing || !rowIndex) {
      return errorResponse('Expense not found', 404);
    }

    const updated: Expense = {
      ...existing,
      item: nextItem ?? existing.item,
      paidByMemberId: nextPaidBy ?? existing.paidByMemberId,
      originalAmount: nextOriginalAmount ?? existing.originalAmount,
      currency: nextCurrency ?? existing.currency,
      fxRate: nextFxRate ?? existing.fxRate,
      baseAmountMinor: nextBaseAmountMinor ?? existing.baseAmountMinor,
      splitMemberIds: nextSplitIds ?? existing.splitMemberIds,
      note: nextNote ?? existing.note,
      updatedAt: new Date().toISOString(),
    };

    await updateRange(
      env,
      access.master.spreadsheetId,
      `Expenses!A${rowIndex}:N${rowIndex}`,
      [serializeExpenseRow(updated)],
    );
    return jsonResponse({ expense: updated });
  } catch (err) {
    return serverErrorResponse('PATCH /api/parties/:code/expenses/:expenseId', err, 'Failed to update expense');
  }
};

export const onRequestDelete: PagesFunction<Env, 'code' | 'expenseId'> = async ({
  request,
  env,
  params,
}) => {
  const code = String(params.code ?? '');
  const expenseId = String(params.expenseId ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  try {
    const state = await loadPartyState(env, access.master);
    if (state.config.status === 'settling' || state.config.status === 'settled') {
      return errorResponse('Expenses are locked during settlement', 409);
    }

    const rowIndex = await findRowIndexById(env, access.master.spreadsheetId, 'Expenses', expenseId);
    if (!rowIndex) {
      return errorResponse('Expense not found', 404);
    }
    const rows = await getValues(env, access.master.spreadsheetId, `Expenses!A${rowIndex}:N${rowIndex}`);
    if (!rows[0]) {
      return errorResponse('Expense not found', 404);
    }

    await updateRange(env, access.master.spreadsheetId, `Expenses!M${rowIndex}:N${rowIndex}`, [
      [new Date().toISOString(), 'true'],
    ]);
    return jsonResponse({ deleted: true, expenseId });
  } catch (err) {
    return serverErrorResponse('DELETE /api/parties/:code/expenses/:expenseId', err, 'Failed to delete expense');
  }
};
