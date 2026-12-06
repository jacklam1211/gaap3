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
}

interface GoogleAccountsOauth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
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

/**
 * Prompts Google One Tap / Sign-In for an ID token identifying the Host.
 */
export async function signInHostWithGoogle(googleClientId: string): Promise<HostAuthSession> {
  if (!googleClientId) {
    throw new Error('GOOGLE_CLIENT_ID is not configured on the backend');
  }
  await loadGsiScript();

  return new Promise((resolve, reject) => {
    const gId = window.google?.accounts?.id;
    if (!gId) {
      reject(new Error('Google Identity Services unavailable'));
      return;
    }

    gId.initialize({
      client_id: googleClientId,
      callback: (resp) => {
        if (!resp.credential) {
          reject(new Error('No Google ID token returned'));
          return;
        }
        const payload = decodeJwtPayload(resp.credential);
        resolve({
          idToken: resp.credential,
          sub: String(payload.sub ?? ''),
          name: String(payload.name ?? payload.email ?? 'Host'),
          email: String(payload.email ?? ''),
          expiresAtMs: Number(payload.exp ?? 0) * 1000,
        });
      },
      use_fedcm_for_prompt: true,
    });

    gId.prompt((notification) => {
      if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
        reject(new Error('Google Sign-In prompt was closed or blocked by browser'));
      }
    });
  });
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
): Promise<string> {
  await loadGsiScript();

  const accessToken = await new Promise<string>((resolve, reject) => {
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      reject(new Error('Google OAuth2 client unavailable'));
      return;
    }
    const client = oauth2.initTokenClient({
      client_id: googleClientId,
      scope: 'https://www.googleapis.com/auth/drive.file',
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

  // 1. Create spreadsheet in Host's Drive
  const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: `Let's Party — ${partyTitle}`,
      mimeType: 'application/vnd.google-apps.spreadsheet',
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Failed to create spreadsheet in Google Drive (${createRes.status})`);
  }
  const fileJson = (await createRes.json()) as { id: string };
  const spreadsheetId = fileJson.id;

  // 2. Grant Service Account writer permission on ONLY this spreadsheet
  const permRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${spreadsheetId}/permissions?sendNotificationEmail=false`,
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

  return spreadsheetId;
}
