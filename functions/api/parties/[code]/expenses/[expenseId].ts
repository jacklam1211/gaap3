import type { Expense } from '../../../../../shared/types';
import {
  findRowIndexById,
  getValues,
  loadPartyState,
  requirePartyAccess,
  serializeExpenseRow,
  updateRange,
} from '../../../_lib/sheets';
import { errorResponse, jsonResponse, type Env } from '../../../_lib/types';

export const onRequestPatch: PagesFunction<Env, 'code' | 'expenseId'> = async ({
  request,
  env,
  params,
}) => {
  const code = String(params.code ?? '');
  const expenseId = String(params.expenseId ?? '');
  const access = await requirePartyAccess(request, env, code);
  if ('challenge' in access) return access.challenge;

  let body: Partial<Expense>;
  try {
    body = (await request.json()) as Partial<Expense>;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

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
    item: body.item !== undefined ? body.item.trim() : existing.item,
    paidByMemberId: body.paidByMemberId ?? existing.paidByMemberId,
    originalAmount: body.originalAmount !== undefined ? String(body.originalAmount) : existing.originalAmount,
    currency: body.currency ? body.currency.toUpperCase() : existing.currency,
    fxRate: body.fxRate !== undefined ? String(body.fxRate) : existing.fxRate,
    baseAmountMinor:
      body.baseAmountMinor !== undefined
        ? Math.round(Number(body.baseAmountMinor))
        : existing.baseAmountMinor,
    splitMemberIds: body.splitMemberIds ?? existing.splitMemberIds,
    note: body.note !== undefined ? body.note.trim() : existing.note,
    updatedAt: new Date().toISOString(),
  };

  await updateRange(
    env,
    access.master.spreadsheetId,
    `Expenses!A${rowIndex}:N${rowIndex}`,
    [serializeExpenseRow(updated)],
  );
  return jsonResponse({ expense: updated });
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
};
