import { Component, useCallback, useRef, useState, type ReactNode } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { GoogleSignInModal } from '@/components/auth/GoogleSignInModal';
import { AppHeader } from '@/components/layout/AppHeader';
import { I18nProvider } from '@/i18n';
import { CreateSquadPage } from '@/pages/CreateSquadPage';
import { HomePage } from '@/pages/HomePage';
import { SquadPage } from '@/pages/SquadPage';
import { SecurityArchitecturePage } from '@/pages/SecurityArchitecturePage';
import {
  apiClient,
  getSavedHostSession,
  IS_MOCK_MODE,
  saveHostSession,
} from '@/services/apiClient';
import {
  OneTapUnavailableError,
  signInHostWithGoogle,
  type HostAuthSession,
} from '@/services/googleDrive';

function AppShell() {
  const [hostSession, setHostSession] = useState<HostAuthSession | null>(() =>
    getSavedHostSession(),
  );
  const [toast, setToast] = useState('');
  const [googleModalClientId, setGoogleModalClientId] = useState<string | null>(null);
  const pendingAuthRef = useRef<{
    resolve: (s: HostAuthSession) => void;
    reject: (err: Error) => void;
  } | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? '' : curr));
    }, 2600);
  }, []);

  const ensureHostSignIn = useCallback(async (): Promise<HostAuthSession> => {
    if (hostSession && (!hostSession.expiresAtMs || hostSession.expiresAtMs > Date.now())) {
      return hostSession;
    }
    if (IS_MOCK_MODE) {
      const demo = apiClient.demoSignIn();
      setHostSession(demo);
      return demo;
    }
    const cfg = await apiClient.getConfig();
    try {
      const session = await signInHostWithGoogle(cfg.googleClientId);
      saveHostSession(session);
      setHostSession(session);
      return session;
    } catch (err) {
      if (err instanceof OneTapUnavailableError) {
        return new Promise<HostAuthSession>((resolve, reject) => {
          pendingAuthRef.current = { resolve, reject };
          setGoogleModalClientId(cfg.googleClientId);
        });
      }
      throw err;
    }
  }, [hostSession]);

  const handleHostSignIn = async () => {
    try {
      await ensureHostSignIn();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sign-in cancelled');
    }
  };

  const handleHostSignOut = () => {
    saveHostSession(null);
    setHostSession(null);
  };

  return (
    <div className="min-h-screen">
      <AppHeader
        hostSession={hostSession}
        onHostSignIn={handleHostSignIn}
        onHostSignOut={handleHostSignOut}
      />

      <Routes>
        <Route
          path="/"
          element={
            <HomePage
              hostSession={hostSession}
              onEnsureHostSignIn={ensureHostSignIn}
              onNotify={notify}
            />
          }
        />
        <Route
          path="/create"
          element={
            <CreateSquadPage
              hostSession={hostSession}
              onEnsureHostSignIn={ensureHostSignIn}
              onNotify={notify}
            />
          }
        />
        <Route
          path="/s/:code"
          element={
            <SquadPage
              hostSession={hostSession}
              onEnsureHostSignIn={ensureHostSignIn}
              onNotify={notify}
            />
          }
        />
        <Route path="/security" element={<SecurityArchitecturePage />} />
      </Routes>

      {googleModalClientId && (
        <GoogleSignInModal
          googleClientId={googleModalClientId}
          onSuccess={(session) => {
            saveHostSession(session);
            setHostSession(session);
            setGoogleModalClientId(null);
            pendingAuthRef.current?.resolve(session);
            pendingAuthRef.current = null;
          }}
          onCancel={() => {
            setGoogleModalClientId(null);
            pendingAuthRef.current?.reject(new Error('Google Sign-In cancelled'));
            pendingAuthRef.current = null;
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[#232B38]/95 px-4 py-2 text-xs font-bold text-white shadow-lg backdrop-blur-md">
          {toast}
        </div>
      )}
    </div>
  );
}

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen flex items-center justify-center px-4">
          <div className="summer-card max-w-md w-full rounded-3xl p-6 text-center space-y-4">
            <h1 className="text-lg font-extrabold text-[#232B38]">Something went wrong</h1>
            <p className="text-xs font-semibold text-[#5C6B7F] break-words">
              {this.state.error.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="tap-pop rounded-2xl bg-[#C2412B] px-5 py-2.5 text-xs font-extrabold text-white hover:bg-[#A63521]"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  return (
    <AppErrorBoundary>
      <I18nProvider>
        <BrowserRouter>
          <AppShell />
        </BrowserRouter>
      </I18nProvider>
    </AppErrorBoundary>
  );
}

export default App;
