const SHEETS_URL_REGEX =
  /docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{8,128})/i;
const RAW_SPREADSHEET_ID_REGEX = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * Extracts a Google Spreadsheet ID from either a full Google Sheets URL
 * or a raw spreadsheet ID string. Returns null if invalid.
 */
export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(SHEETS_URL_REGEX);
  if (urlMatch?.[1]) {
    return urlMatch[1];
  }

  if (RAW_SPREADSHEET_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  return null;
}
