import { errorResponse, jsonResponse, type Env } from './_lib/types';
import { validateCurrencyCode } from './_lib/validation';

export const onRequestGet: PagesFunction<Env> = async ({ request }) => {
  const url = new URL(request.url);
  const from = validateCurrencyCode(url.searchParams.get('from') ?? 'USD', true);
  const to = validateCurrencyCode(url.searchParams.get('to') ?? 'HKD', true);

  if (!from || !to) {
    return errorResponse('Unsupported or invalid currency code', 400);
  }
  if (from === to) {
    return jsonResponse({
      from,
      to,
      rate: '1',
      source: 'identity',
      fetchedAt: new Date().toISOString(),
    });
  }

  const cache = caches.default;
  const cacheKey = new Request(`https://cache.lets-party.internal/fx/${from}/${to}`);
  const cached = await cache.match(cacheKey);
  if (cached) {
    return cached;
  }

  // Primary: open.er-api.com
  try {
    const res = await fetch(`https://open.er-api.com/v6/latest/${from}`);
    if (res.ok) {
      const data = (await res.json()) as { result?: string; rates?: Record<string, number> };
      const rate = data.rates?.[to];
      if (rate && Number.isFinite(rate)) {
        const body = {
          from,
          to,
          rate: String(Number(rate.toFixed(6))),
          source: 'open.er-api.com',
          fetchedAt: new Date().toISOString(),
        };
        const response = jsonResponse(body, 200, { 'Cache-Control': 'public, max-age=21600' });
        await cache.put(cacheKey, response.clone());
        return response;
      }
    }
  } catch {
    // Fall through to fallback provider
  }

  // Fallback: api.frankfurter.app
  try {
    const res = await fetch(`https://api.frankfurter.app/latest?from=${from}&to=${to}`);
    if (res.ok) {
      const data = (await res.json()) as { rates?: Record<string, number> };
      const rate = data.rates?.[to];
      if (rate && Number.isFinite(rate)) {
        const body = {
          from,
          to,
          rate: String(Number(rate.toFixed(6))),
          source: 'frankfurter.app',
          fetchedAt: new Date().toISOString(),
        };
        const response = jsonResponse(body, 200, { 'Cache-Control': 'public, max-age=21600' });
        await cache.put(cacheKey, response.clone());
        return response;
      }
    }
  } catch {
    // Fall through to 502
  }

  return errorResponse('Unable to fetch FX rate; please enter rate manually', 502);
};
