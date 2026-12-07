import { extractKeyFromUrlHash, isValidPartyKeyString } from '@shared/e2ee';

const PARTY_KEY_PREFIX = 'gaap3_key_';
const PASSCODE_VERIFIER_PREFIX = 'gaap3_verifier_';
const LEGACY_PASSCODE_PREFIX = 'gaap3_passcode_';

export function getSavedPartyKey(partyCode: string): string {
  const raw = localStorage.getItem(`${PARTY_KEY_PREFIX}${partyCode.trim().toUpperCase()}`) ?? '';
  return isValidPartyKeyString(raw) ? raw : '';
}

export function savePartyKey(partyCode: string, keyBase64Url: string): void {
  const code = partyCode.trim().toUpperCase();
  if (!code) return;
  if (!keyBase64Url) {
    localStorage.removeItem(`${PARTY_KEY_PREFIX}${code}`);
  } else {
    localStorage.setItem(`${PARTY_KEY_PREFIX}${code}`, keyBase64Url.trim());
  }
}

export function getSavedPasscodeVerifier(partyCode: string): string {
  return localStorage.getItem(`${PASSCODE_VERIFIER_PREFIX}${partyCode.trim().toUpperCase()}`) ?? '';
}

export function savePasscodeVerifier(partyCode: string, verifier: string): void {
  const code = partyCode.trim().toUpperCase();
  if (!code) return;
  if (!verifier) {
    localStorage.removeItem(`${PASSCODE_VERIFIER_PREFIX}${code}`);
  } else {
    localStorage.setItem(`${PASSCODE_VERIFIER_PREFIX}${code}`, verifier);
  }
}

export function clearPartySecrets(partyCode: string): void {
  const code = partyCode.trim().toUpperCase();
  if (!code) return;
  localStorage.removeItem(`${PARTY_KEY_PREFIX}${code}`);
  localStorage.removeItem(`${PASSCODE_VERIFIER_PREFIX}${code}`);
  localStorage.removeItem(`${LEGACY_PASSCODE_PREFIX}${code}`);
}

export function buildPartyInviteUrl(partyCode: string, keyOverride?: string): string {
  const code = partyCode.trim().toUpperCase();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const key = keyOverride ?? getSavedPartyKey(code);
  if (key && import.meta.env.VITE_MOCK_MODE !== 'true') {
    return `${origin}/p/${code}#k=${encodeURIComponent(key)}`;
  }
  return `${origin}/p/${code}`;
}

export function captureKeyFromLocationHash(partyCode: string): string {
  if (typeof window === 'undefined') return '';
  const extracted = extractKeyFromUrlHash(window.location.hash);
  if (!extracted) return '';
  savePartyKey(partyCode, extracted);
  const cleanUrl = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(null, '', cleanUrl);
  return extracted;
}
