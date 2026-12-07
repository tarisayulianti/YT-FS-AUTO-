import React, { Suspense, lazy, useEffect, useState } from 'react';
import { getAccessStatus, logoutAccess, subscribeUnauthorized } from './api/client';
import { AgentTaskProvider } from './state/agentTaskContext';
import { AuthProvider } from './state/authContext';
import { PipelineProvider } from './state/pipelineContext';
import { StoreProvider, useStore } from './state/store';
import { AccessGate } from './ui/components/AccessGate';
import { AppShell } from './ui/components/AppShell';

const Analytics = lazy(() =>
  import('./ui/pages/Analytics').then((m) => ({ default: m.Analytics }))
);
const Audit = lazy(() => import('./ui/pages/Audit').then((m) => ({ default: m.Audit })));
const Ideas = lazy(() => import('./ui/pages/Ideas').then((m) => ({ default: m.Ideas })));
const Knowledge = lazy(() =>
  import('./ui/pages/Knowledge').then((m) => ({ default: m.Knowledge }))
);
const ModelSettings = lazy(() =>
  import('./ui/pages/ModelSettings').then((m) => ({ default: m.ModelSettings }))
);
const SetupChannel = lazy(() =>
  import('./ui/pages/SetupChannel').then((m) => ({ default: m.SetupChannel }))
);
const StyleReferences = lazy(() =>
  import('./ui/pages/StyleReferences').then((m) => ({ default: m.StyleReferences }))
);
const VideoStudio = lazy(() =>
  import('./ui/pages/VideoStudio').then((m) => ({ default: m.VideoStudio }))
);
const RakitVideo = lazy(() =>
  import('./ui/pages/RakitVideo').then((m) => ({ default: m.RakitVideo }))
);

const StudioRouter: React.FC = () => {
  const { state } = useStore();

  const renderPage = () => {
    switch (state.currentScreen) {
      case 'setup':
        return <SetupChannel />;
      case 'style':
        return <StyleReferences />;
      case 'ideas':
        return <Ideas />;
      case 'studio':
        return <VideoStudio />;
      case 'assembly':
        return <RakitVideo />;
      case 'audit':
        return <Audit />;
      case 'analytics':
        return <Analytics />;
      case 'knowledge':
        return <Knowledge />;
      case 'models':
        return <ModelSettings />;
    }
  };

  return (
    <AppShell>
      <Suspense
        fallback={
          <div role="status" className="p-6 text-xs text-slate-400">
            Memuat halaman...
          </div>
        }
      >
        {renderPage()}
      </Suspense>
    </AppShell>
  );
};

export default function App() {
  const [authState, setAuthState] = useState<'checking' | 'locked' | 'authenticated'>('checking');
  const [gateEnabled, setGateEnabled] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const unsubscribe = subscribeUnauthorized(() => {
      if (!active) return;
      setGateEnabled(true);
      setGateError('Sesi Anda telah berakhir atau tidak valid. Masukkan kode akses kembali.');
      setAuthState('locked');
    });

    getAccessStatus()
      .then((status) => {
        if (!active) return;
        setGateEnabled(status.gateEnabled);
        setGateError(null);
        setAuthState(status.authenticated ? 'authenticated' : 'locked');
      })
      .catch((err) => {
        if (!active) return;
        setGateEnabled(true);
        setGateError(
          err instanceof Error ? err.message : 'Gagal memeriksa status autentikasi server.'
        );
        setAuthState('locked');
      });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const handleLogout = async () => {
    await logoutAccess();
    setGateError(null);
    setAuthState('locked');
  };

  if (authState === 'checking') {
    return (
      <div
        role="status"
        className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center p-6 text-sm"
      >
        Memeriksa status akses...
      </div>
    );
  }

  if (authState === 'locked') {
    return (
      <AccessGate
        initialError={gateError}
        onAuthenticated={() => {
          setGateEnabled(true);
          setGateError(null);
          setAuthState('authenticated');
        }}
      />
    );
  }

  return (
    <AuthProvider value={{ gateEnabled, logout: handleLogout }}>
      <StoreProvider>
        <AgentTaskProvider>
          <PipelineProvider>
            <StudioRouter />
          </PipelineProvider>
        </AgentTaskProvider>
      </StoreProvider>
    </AuthProvider>
  );
}
