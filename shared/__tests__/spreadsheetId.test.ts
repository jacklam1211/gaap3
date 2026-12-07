import { describe, expect, it } from 'vitest';
import { extractSpreadsheetId } from '../spreadsheetId';

describe('extractSpreadsheetId', () => {
  it('extracts ID from a standard Google Sheets URL', () => {
    expect(
      extractSpreadsheetId(
        'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0',
      ),
    ).toBe('1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms');
  });

  it('extracts ID from a multi-account /u/0/ Google Sheets URL with query params', () => {
    expect(
      extractSpreadsheetId(
        'https://docs.google.com/spreadsheets/u/1/d/mock_sheet_osaka25/edit?usp=sharing',
      ),
    ).toBe('mock_sheet_osaka25');
  });

  it('accepts a raw spreadsheet ID with whitespace around it', () => {
    expect(extractSpreadsheetId('  1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms  ')).toBe(
      '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
    );
  });

  it('returns null for empty or invalid inputs', () => {
    expect(extractSpreadsheetId('')).toBeNull();
    expect(extractSpreadsheetId('   ')).toBeNull();
    expect(extractSpreadsheetId('short')).toBeNull();
    expect(extractSpreadsheetId('https://example.com/not-a-sheet')).toBeNull();
  });
});
