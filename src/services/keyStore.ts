import { extractKeyFromUrlHash, isValidSquadKeyString } from '@shared/e2ee';

const SQUAD_KEY_PREFIX = 'gaap3_key_';
const PASSCODE_VERIFIER_PREFIX = 'gaap3_verifier_';
const LEGACY_PASSCODE_PREFIX = 'gaap3_passcode_';

export function getSavedSquadKey(squadCode: string): string {
  const raw = localStorage.getItem(`${SQUAD_KEY_PREFIX}${squadCode.trim().toUpperCase()}`) ?? '';
  return isValidSquadKeyString(raw) ? raw : '';
}

export function saveSquadKey(squadCode: string, keyBase64Url: string): void {
  const code = squadCode.trim().toUpperCase();
  if (!code) return;
  if (!keyBase64Url) {
    localStorage.removeItem(`${SQUAD_KEY_PREFIX}${code}`);
  } else {
    localStorage.setItem(`${SQUAD_KEY_PREFIX}${code}`, keyBase64Url.trim());
  }
}

export function getSavedPasscodeVerifier(squadCode: string): string {
  return localStorage.getItem(`${PASSCODE_VERIFIER_PREFIX}${squadCode.trim().toUpperCase()}`) ?? '';
}

export function savePasscodeVerifier(squadCode: string, verifier: string): void {
  const code = squadCode.trim().toUpperCase();
  if (!code) return;
  if (!verifier) {
    localStorage.removeItem(`${PASSCODE_VERIFIER_PREFIX}${code}`);
  } else {
    localStorage.setItem(`${PASSCODE_VERIFIER_PREFIX}${code}`, verifier);
  }
}

export function clearSquadSecrets(squadCode: string): void {
  const code = squadCode.trim().toUpperCase();
  if (!code) return;
  localStorage.removeItem(`${SQUAD_KEY_PREFIX}${code}`);
  localStorage.removeItem(`${PASSCODE_VERIFIER_PREFIX}${code}`);
  localStorage.removeItem(`${LEGACY_PASSCODE_PREFIX}${code}`);
}

export function buildSquadInviteUrl(squadCode: string, keyOverride?: string): string {
  const code = squadCode.trim().toUpperCase();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const key = keyOverride ?? getSavedSquadKey(code);
  if (key && import.meta.env.VITE_MOCK_MODE !== 'true') {
    return `${origin}/s/${code}#k=${encodeURIComponent(key)}`;
  }
  return `${origin}/s/${code}`;
}

export function captureKeyFromLocationHash(squadCode: string): string {
  if (typeof window === 'undefined') return '';
  const extracted = extractKeyFromUrlHash(window.location.hash);
  if (!extracted) return '';
  saveSquadKey(squadCode, extracted);
  const cleanUrl = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(null, '', cleanUrl);
  return extracted;
}
