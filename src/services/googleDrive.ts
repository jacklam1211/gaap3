export interface HostAuthSession {
  idToken: string;
  sub: string;
  name: string;
  email: string;
  expiresAtMs: number;
}

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential: string }) => void;
    use_fedcm_for_prompt?: boolean;
  }) => void;
  prompt: (cb?: (notification: { isNotDisplayed: () => boolean; isSkippedMoment: () => boolean }) => void) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      shape?: 'rectangular' | 'pill' | 'circle' | 'square';
      width?: number;
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
    },
  ) => void;
}

interface GoogleAccountsOauth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    hint?: string;
    callback: (response: { access_token?: string; error?: string }) => void;
  }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId;
        oauth2?: GoogleAccountsOauth2;
      };
    };
  }
}

let gsiScriptPromise: Promise<void> | null = null;

export function loadGsiScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.google?.accounts) return Promise.resolve();
  if (gsiScriptPromise) return gsiScriptPromise;

  gsiScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Identity Services'));
    document.head.appendChild(script);
  });
  return gsiScriptPromise;
}

export function decodeJwtPayload(token: string): Record<string, unknown> {
  const part = token.split('.')[1] ?? '';
  const padded = part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4);
  const json = decodeURIComponent(
    atob(padded)
      .split('')
      .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
      .join(''),
  );
  return JSON.parse(json) as Record<string, unknown>;
}

let activeCredentialHandler: ((credential: string) => void) | null = null;
let initializedClientId = '';

function parseCredentialSession(credential: string): HostAuthSession {
  const payload = decodeJwtPayload(credential);
  return {
    idToken: credential,
    sub: String(payload.sub ?? ''),
    name: String(payload.name ?? payload.email ?? 'Host'),
    email: String(payload.email ?? ''),
    expiresAtMs: Number(payload.exp ?? 0) * 1000,
  };
}

function ensureGsiInitialized(googleClientId: string): GoogleAccountsId {
  const gId = window.google?.accounts?.id;
  if (!gId) {
    throw new Error('Google Identity Services unavailable');
  }
  if (initializedClientId !== googleClientId) {
    gId.initialize({
      client_id: googleClientId,
      callback: (resp) => {
        if (resp.credential && activeCredentialHandler) {
          activeCredentialHandler(resp.credential);
        }
      },
      use_fedcm_for_prompt: true,
    });
    initializedClientId = googleClientId;
  }
  return gId;
}

export class OneTapUnavailableError extends Error {
  constructor() {
    super('ONE_TAP_UNAVAILABLE');
  }
}

/**
 * Prompts Google One Tap for an ID token. Rejects with OneTapUnavailableError
 * if the browser blocks or skips One Tap so callers can fall back to renderButton.
 */
export async function signInHostWithGoogle(googleClientId: string): Promise<HostAuthSession> {
  if (!googleClientId) {
    throw new Error('GOOGLE_CLIENT_ID is not configured on the backend');
  }
  await loadGsiScript();

  return new Promise((resolve, reject) => {
    let gId: GoogleAccountsId;
    try {
      gId = ensureGsiInitialized(googleClientId);
    } catch (err) {
      reject(err);
      return;
    }

    activeCredentialHandler = (credential) => {
      activeCredentialHandler = null;
      resolve(parseCredentialSession(credential));
    };

    gId.prompt((notification) => {
      if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
        activeCredentialHandler = null;
        reject(new OneTapUnavailableError());
      }
    });
  });
}

/**
 * Renders Google's official Sign-In button inside `container` (works reliably on
 * iOS Safari, Firefox, and browsers that suppress Google One Tap).
 */
export async function renderGoogleSignInButton(
  container: HTMLElement,
  googleClientId: string,
  onSuccess: (session: HostAuthSession) => void,
  onError: (err: Error) => void,
): Promise<void> {
  if (!googleClientId) {
    onError(new Error('GOOGLE_CLIENT_ID is not configured on the backend'));
    return;
  }
  try {
    await loadGsiScript();
    const gId = ensureGsiInitialized(googleClientId);
    activeCredentialHandler = (credential) => {
      activeCredentialHandler = null;
      onSuccess(parseCredentialSession(credential));
    };
    container.innerHTML = '';
    gId.renderButton(container, {
      theme: 'outline',
      size: 'large',
      shape: 'pill',
      width: 280,
      text: 'continue_with',
    });
  } catch (err) {
    onError(err instanceof Error ? err : new Error('Failed to render Google Sign-In button'));
  }
}

async function requestDriveFileAccessToken(
  googleClientId: string,
  loginHint?: string,
): Promise<string> {
  await loadGsiScript();

  return new Promise<string>((resolve, reject) => {
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      reject(new Error('Google OAuth2 client unavailable'));
      return;
    }
    const client = oauth2.initTokenClient({
      client_id: googleClientId,
      scope: 'https://www.googleapis.com/auth/drive.file',
      ...(loginHint ? { hint: loginHint } : {}),
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error ?? 'Drive permission cancelled'));
          return;
        }
        resolve(resp.access_token);
      },
    });
    client.requestAccessToken({ prompt: '' });
  });
}

export async function tryRequestDriveFileAccessToken(
  googleClientId: string,
  loginHint?: string,
): Promise<string | null> {
  if (!googleClientId) return null;
  try {
    return await requestDriveFileAccessToken(googleClientId, loginHint);
  } catch {
    return null;
  }
}

export interface DriveSpreadsheetFile {
  id: string;
  name: string;
  createdTime?: string;
  modifiedTime?: string;
}

/**
 * Grants the app's Service Account writer permission on a single spreadsheet.
 */
export async function shareSpreadsheetWithServiceAccount(
  accessToken: string,
  spreadsheetId: string,
  serviceAccountEmail: string,
): Promise<void> {
  const permRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}/permissions?sendNotificationEmail=false`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'user',
        role: 'writer',
        emailAddress: serviceAccountEmail,
      }),
    },
  );
  if (!permRes.ok) {
    throw new Error(`Failed to share spreadsheet with Service Account (${permRes.status})`);
  }
}

/**
 * Revokes the app's Service Account permission on a single spreadsheet in the Host's Drive.
 * Returns true if the permission was removed (or already absent / file deleted), false otherwise.
 */
export async function revokeServiceAccountAccessFromSpreadsheet(
  accessToken: string,
  spreadsheetId: string,
  serviceAccountEmail: string,
): Promise<boolean> {
  if (!accessToken || !spreadsheetId || !serviceAccountEmail) return false;

  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}/permissions?fields=permissions(id,emailAddress,role,type)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (listRes.status === 404) return true;
  if (!listRes.ok) return false;

  const data = (await listRes.json()) as {
    permissions?: { id?: string; emailAddress?: string; type?: string }[];
  };
  const targetEmail = serviceAccountEmail.toLowerCase();
  const matching = (data.permissions ?? []).filter(
    (p) => p.type === 'user' && p.emailAddress?.toLowerCase() === targetEmail && p.id,
  );
  if (matching.length === 0) return true;

  let allOk = true;
  for (const perm of matching) {
    const delRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}/permissions/${encodeURIComponent(perm.id!)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
    if (!delRes.ok && delRes.status !== 404) {
      allOk = false;
    }
  }
  return allOk;
}

/**
 * Requests a temporary `drive.file` access token from the Host, creates a new
 * Google Spreadsheet in their Drive, and shares writer permission with the
 * app's Service Account email.
 */
export async function createPartySpreadsheetInHostDrive(
  googleClientId: string,
  serviceAccountEmail: string,
  partyTitle: string,
  hostEmail?: string,
): Promise<{ spreadsheetId: string; driveAccessToken: string }> {
  const accessToken = await requestDriveFileAccessToken(googleClientId, hostEmail);

  // 1. Create spreadsheet in Host's Drive
  const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: `gaap3 — ${partyTitle}`,
      mimeType: 'application/vnd.google-apps.spreadsheet',
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Failed to create spreadsheet in Google Drive (${createRes.status})`);
  }
  const fileJson = (await createRes.json()) as { id: string };
  const spreadsheetId = fileJson.id;

  // 2. Grant Service Account writer permission on ONLY this spreadsheet
  await shareSpreadsheetWithServiceAccount(accessToken, spreadsheetId, serviceAccountEmail);

  return { spreadsheetId, driveAccessToken: accessToken };
}

/**
 * Lists Google Spreadsheets created by or accessible to gaap3 in the Host's Drive.
 */
export async function listHostDriveSpreadsheets(
  googleClientId: string,
  hostEmail?: string,
): Promise<{ files: DriveSpreadsheetFile[]; accessToken: string }> {
  const accessToken = await requestDriveFileAccessToken(googleClientId, hostEmail);
  const query = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false";
  const params = new URLSearchParams({
    q: query,
    fields: 'files(id,name,createdTime,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '50',
  });
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Failed to list Google Drive spreadsheets (${res.status})`);
  }
  const data = (await res.json()) as { files?: DriveSpreadsheetFile[] };
  return { files: data.files ?? [], accessToken };
}
