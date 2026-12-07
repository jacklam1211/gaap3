export interface Env {
  GOOGLE_CLIENT_ID: string;
  GOOGLE_SA_EMAIL: string;
  GOOGLE_SA_PRIVATE_KEY: string;
  MASTER_SPREADSHEET_ID: string;
}

export function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

export function errorResponse(message: string, status = 400, extra?: Record<string, unknown>): Response {
  return jsonResponse({ error: message, ...extra }, status);
}

export function serverErrorResponse(
  context: string,
  err: unknown,
  publicMessage: string,
): Response {
  console.error(`[${context}]`, err);
  return errorResponse(publicMessage, 500);
}
