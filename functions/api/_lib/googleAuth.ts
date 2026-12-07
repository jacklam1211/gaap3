import type { Env } from './types';

export interface VerifiedHostUser {
  sub: string;
  email: string;
  name: string;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

interface GoogleJwk {
  kid: string;
  kty: string;
  alg: string;
  n: string;
  e: string;
  use?: string;
}

let cachedSaToken: CachedToken | null = null;
let cachedJwks: { keys: GoogleJwk[]; expiresAtMs: number } | null = null;

function base64UrlEncode(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const normalized = pem.replace(/\\n/g, '\n');
  const body = normalized
    .replace('-----BEGIN PRIVATE KEY-----', '')
    .replace('-----END PRIVATE KEY-----', '')
    .replace(/\s+/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Mints and caches a Google OAuth2 access token for the Service Account
 * using native Web Crypto RSASSA-PKCS1-v1_5 + SHA-256.
 */
export async function getServiceAccountToken(env: Env): Promise<string> {
  const nowMs = Date.now();
  if (cachedSaToken && cachedSaToken.expiresAtMs > nowMs + 60_000) {
    return cachedSaToken.accessToken;
  }

  if (!env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_PRIVATE_KEY) {
    throw new Error('Missing Service Account credentials in environment');
  }

  const iat = Math.floor(nowMs / 1000);
  const exp = iat + 3600;

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: env.GOOGLE_SA_EMAIL,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp,
    }),
  );

  const signingInput = `${header}.${claimSet}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(env.GOOGLE_SA_PRIVATE_KEY),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const sigBuffer = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput),
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(sigBuffer))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`Google OAuth token exchange failed (${tokenRes.status}): ${errText}`);
  }

  const tokenJson = (await tokenRes.json()) as { access_token: string; expires_in: number };
  cachedSaToken = {
    accessToken: tokenJson.access_token,
    expiresAtMs: nowMs + (tokenJson.expires_in ?? 3600) * 1000,
  };
  return cachedSaToken.accessToken;
}

async function getGoogleJwks(): Promise<GoogleJwk[]> {
  const nowMs = Date.now();
  if (cachedJwks && cachedJwks.expiresAtMs > nowMs) {
    return cachedJwks.keys;
  }

  const res = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!res.ok) {
    throw new Error(`Failed to fetch Google JWKS (${res.status})`);
  }
  const cacheControl = res.headers.get('cache-control') ?? '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const ttlSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const body = (await res.json()) as { keys: GoogleJwk[] };

  cachedJwks = {
    keys: body.keys ?? [],
    expiresAtMs: nowMs + ttlSec * 1000,
  };
  return cachedJwks.keys;
}

/**
 * Verifies a Host's Google Identity Services ID token against Google's public JWKS.
 */
export async function verifyHostIdToken(
  authHeader: string | null,
  env: Env,
): Promise<VerifiedHostUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  const segments = token.split('.');
  if (segments.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = segments;
  let header: { alg?: string; kid?: string };
  let payload: {
    iss?: string;
    aud?: string;
    sub?: string;
    email?: string;
    name?: string;
    exp?: number;
  };

  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(headerB64)));
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadB64)));
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || !header.kid) return null;
  if (
    payload.iss !== 'https://accounts.google.com' &&
    payload.iss !== 'accounts.google.com'
  ) {
    return null;
  }
  if (!env.GOOGLE_CLIENT_ID || payload.aud !== env.GOOGLE_CLIENT_ID) {
    return null;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec || !payload.sub) {
    return null;
  }

  const keys = await getGoogleJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;

  const publicKey = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );

  const validSig = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    base64UrlDecode(sigB64),
    new TextEncoder().encode(`${headerB64}.${payloadB64}`),
  );
  if (!validSig) return null;

  return {
    sub: payload.sub,
    email: payload.email ?? '',
    name: payload.name ?? payload.email ?? 'Host',
  };
}

/**
 * Verifies that the Host's Google Drive access token belongs to the owner of `spreadsheetId`
 * and matches the signed-in Host email when present.
 */
export async function verifyHostOwnsSpreadsheet(
  driveAccessToken: string,
  spreadsheetId: string,
  hostEmail: string,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}?fields=id,mimeType,owners(me,emailAddress)`,
    {
      headers: { Authorization: `Bearer ${driveAccessToken}` },
    },
  );

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: 403,
        error: 'Google Drive token does not have access to this spreadsheet',
      };
    }
    if (res.status === 404) {
      return {
        ok: false,
        status: 404,
        error: 'Spreadsheet not found in Host Google Drive',
      };
    }
    return {
      ok: false,
      status: 502,
      error: 'Failed to verify spreadsheet ownership',
    };
  }

  const data = (await res.json()) as {
    id?: string;
    mimeType?: string;
    owners?: { me?: boolean; emailAddress?: string }[];
  };

  if (
    data.id !== spreadsheetId ||
    data.mimeType !== 'application/vnd.google-apps.spreadsheet'
  ) {
    return {
      ok: false,
      status: 400,
      error: 'Target file is not a valid Google Spreadsheet',
    };
  }

  const meOwner = (data.owners ?? []).find((o) => o.me === true);
  if (!meOwner) {
    return {
      ok: false,
      status: 403,
      error: 'Only the spreadsheet owner can create a party from this file',
    };
  }

  if (
    hostEmail &&
    meOwner.emailAddress &&
    meOwner.emailAddress.toLowerCase() !== hostEmail.toLowerCase()
  ) {
    return {
      ok: false,
      status: 403,
      error: 'Google Drive account must match the signed-in Host account',
    };
  }

  return { ok: true };
}
