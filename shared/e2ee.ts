const CROCKFORD_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export const PARTY_KEY_BYTES = 32;
export const IV_BYTES = 12;
export const PASSCODE_SALT_BYTES = 16;
export const PBKDF2_ITERATIONS = 310_000;

export interface EncryptedField {
  payload: string;
  iv: string;
}

function allocBytes(length: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new ArrayBuffer(length));
}

function utf8Encode(text: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(text);
  const copy = allocBytes(encoded.length);
  copy.set(encoded);
  return copy;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const cleaned = input.trim();
  if (!cleaned || !/^[A-Za-z0-9_-]+$/.test(cleaned)) {
    throw new Error('Invalid base64url input');
  }
  const padded = cleaned.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((cleaned.length + 3) % 4);
  const binary = atob(padded);
  const out = allocBytes(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(input: string): Uint8Array<ArrayBuffer> {
  const binary = atob(input.trim());
  const out = allocBytes(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function generateClientPartyCode(length = 8): string {
  const bytes = allocBytes(length);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CROCKFORD_ALPHABET[bytes[i] % CROCKFORD_ALPHABET.length];
  }
  return code;
}

export function generateClientId(prefix: 'mem' | 'exp' | 'rcp' | 'stl'): string {
  const bytes = allocBytes(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${hex}`;
}

export function isValidPartyKeyString(raw: string): boolean {
  try {
    return base64UrlToBytes(raw).length === PARTY_KEY_BYTES;
  } catch {
    return false;
  }
}

export async function generatePartyKey(): Promise<{ rawBase64Url: string; key: CryptoKey }> {
  const raw = allocBytes(PARTY_KEY_BYTES);
  crypto.getRandomValues(raw);
  const rawBase64Url = bytesToBase64Url(raw);
  const key = await importPartyKey(rawBase64Url);
  return { rawBase64Url, key };
}

export async function importPartyKey(rawBase64Url: string): Promise<CryptoKey> {
  const raw = base64UrlToBytes(rawBase64Url);
  if (raw.length !== PARTY_KEY_BYTES) {
    throw new Error('Invalid party key length');
  }
  return crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function buildAad(partyCode: string, scope: string, recordId = ''): string {
  return `gaap3:v1:${partyCode.trim().toUpperCase()}:${scope}:${recordId}`;
}

export async function encryptBytes(
  key: CryptoKey,
  plainBytes: Uint8Array<ArrayBuffer>,
  aad: string,
): Promise<{ dataBase64: string; dataIv: string }> {
  const iv = allocBytes(IV_BYTES);
  crypto.getRandomValues(iv);
  const cipherBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: utf8Encode(aad),
    },
    key,
    plainBytes,
  );
  return {
    dataBase64: bytesToBase64(new Uint8Array(cipherBuffer)),
    dataIv: bytesToBase64Url(iv),
  };
}

export async function decryptBytes(
  key: CryptoKey,
  dataBase64: string,
  dataIv: string,
  aad: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = base64UrlToBytes(dataIv);
  const cipher = base64ToBytes(dataBase64);
  const plainBuffer = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: utf8Encode(aad),
    },
    key,
    cipher,
  );
  return new Uint8Array(plainBuffer);
}

export async function encryptJson(
  key: CryptoKey,
  data: unknown,
  aad: string,
): Promise<EncryptedField> {
  const iv = allocBytes(IV_BYTES);
  crypto.getRandomValues(iv);
  const cipherBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: utf8Encode(aad),
    },
    key,
    utf8Encode(JSON.stringify(data)),
  );
  return {
    payload: bytesToBase64Url(new Uint8Array(cipherBuffer)),
    iv: bytesToBase64Url(iv),
  };
}

export async function decryptJson<T>(
  key: CryptoKey,
  field: EncryptedField,
  aad: string,
): Promise<T> {
  const iv = base64UrlToBytes(field.iv);
  const cipher = base64UrlToBytes(field.payload);
  const plainBuffer = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: utf8Encode(aad),
    },
    key,
    cipher,
  );
  const json = new TextDecoder().decode(plainBuffer);
  return JSON.parse(json) as T;
}

export function generatePasscodeSalt(): string {
  const salt = allocBytes(PASSCODE_SALT_BYTES);
  crypto.getRandomValues(salt);
  return bytesToBase64Url(salt);
}

export async function derivePasscodeKeys(
  passcode: string,
  saltBase64Url: string,
  partyCode: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<{ authVerifier: string; wrapKey: CryptoKey }> {
  const trimmed = passcode.trim();
  if (!trimmed) {
    throw new Error('Passcode cannot be empty');
  }
  const salt = base64UrlToBytes(saltBase64Url);
  const baseKey = await crypto.subtle.importKey(
    'raw',
    utf8Encode(trimmed),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const masterBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256,
  );

  const hkdfKey = await crypto.subtle.importKey('raw', masterBits, 'HKDF', false, [
    'deriveBits',
    'deriveKey',
  ]);
  const normalizedCode = partyCode.trim().toUpperCase();
  const emptySalt = allocBytes(0);

  const authBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: emptySalt,
      info: utf8Encode(`gaap3:v1:auth:${normalizedCode}`),
    },
    hkdfKey,
    256,
  );
  const wrapKey = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: emptySalt,
      info: utf8Encode(`gaap3:v1:wrap:${normalizedCode}`),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );

  return {
    authVerifier: bytesToBase64Url(new Uint8Array(authBits)),
    wrapKey,
  };
}

export async function wrapPartyKey(
  partyKeyBase64Url: string,
  wrapKey: CryptoKey,
  partyCode: string,
): Promise<string> {
  const rawPartyKey = base64UrlToBytes(partyKeyBase64Url);
  if (rawPartyKey.length !== PARTY_KEY_BYTES) {
    throw new Error('Invalid party key length');
  }
  const iv = allocBytes(IV_BYTES);
  crypto.getRandomValues(iv);
  const cipherBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: utf8Encode(buildAad(partyCode, 'wrap', 'party_key')),
    },
    wrapKey,
    rawPartyKey,
  );
  return `${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(cipherBuffer))}`;
}

export async function unwrapPartyKey(
  wrappedPartyKey: string,
  wrapKey: CryptoKey,
  partyCode: string,
): Promise<string> {
  const parts = wrappedPartyKey.trim().split('.');
  if (parts.length !== 2) {
    throw new Error('Invalid wrapped party key format');
  }
  const [ivStr, cipherStr] = parts;
  const iv = base64UrlToBytes(ivStr);
  const cipher = base64UrlToBytes(cipherStr);
  const plainBuffer = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: utf8Encode(buildAad(partyCode, 'wrap', 'party_key')),
    },
    wrapKey,
    cipher,
  );
  const raw = new Uint8Array(plainBuffer);
  if (raw.length !== PARTY_KEY_BYTES) {
    throw new Error('Unwrapped party key has invalid length');
  }
  return bytesToBase64Url(raw);
}

export function extractKeyFromUrlHash(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';

  const hashIdx = trimmed.indexOf('#');
  const fragment = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : trimmed;

  const tryExtractParam = (str: string): string => {
    const clean = str.startsWith('#') ? str.slice(1) : str;
    if (clean.includes('=')) {
      const params = new URLSearchParams(clean);
      const k = params.get('k') ?? '';
      return isValidPartyKeyString(k) ? k : '';
    }
    return isValidPartyKeyString(clean) ? clean : '';
  };

  const fromFrag = tryExtractParam(fragment);
  if (fromFrag) return fromFrag;

  if (hashIdx < 0 && isValidPartyKeyString(trimmed)) {
    return trimmed;
  }
  return '';
}

export function extractPartyCodeAndKey(input: string): { partyCode: string; key: string } {
  const trimmed = input.trim();
  if (!trimmed) return { partyCode: '', key: '' };

  const key = extractKeyFromUrlHash(trimmed);
  const match = trimmed.match(/\/p\/([A-Za-z0-9]{4,16})(?:[?#]|$)/i);
  if (match) {
    return { partyCode: match[1].toUpperCase(), key };
  }

  const codeOnly = trimmed.split(/[?#]/)[0].trim().toUpperCase();
  return { partyCode: codeOnly, key };
}
