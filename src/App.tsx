import React, { Suspense } from 'react';
import { AgentTaskProvider } from './state/agentTaskContext';
import { PipelineProvider } from './state/pipelineContext';
import { StoreProvider, useStore } from './state/store';
import { AppShell } from './ui/components/AppShell';
import { lazyPage } from './ui/lazyPage';

const ContentPackage = lazyPage(() =>
  import('./ui/pages/ContentPackage').then((m) => ({ default: m.ContentPackage }))
);
const Analytics = lazyPage(() =>
  import('./ui/pages/Analytics').then((m) => ({ default: m.Analytics }))
);
const Audit = lazyPage(() => import('./ui/pages/Audit').then((m) => ({ default: m.Audit })));
const Ideas = lazyPage(() => import('./ui/pages/Ideas').then((m) => ({ default: m.Ideas })));
const Knowledge = lazyPage(() =>
  import('./ui/pages/Knowledge').then((m) => ({ default: m.Knowledge }))
);
const ModelSettings = lazyPage(() =>
  import('./ui/pages/ModelSettings').then((m) => ({ default: m.ModelSettings }))
);
const SetupChannel = lazyPage(() =>
  import('./ui/pages/SetupChannel').then((m) => ({ default: m.SetupChannel }))
);
const StyleReferences = lazyPage(() =>
  import('./ui/pages/StyleReferences').then((m) => ({ default: m.StyleReferences }))
);
const VideoStudio = lazyPage(() =>
  import('./ui/pages/VideoStudio').then((m) => ({ default: m.VideoStudio }))
);
const Actors = lazyPage(() => import('./ui/pages/Actors').then((m) => ({ default: m.Actors })));
const RakitVideo = lazyPage(() =>
  import('./ui/pages/RakitVideo').then((m) => ({ default: m.RakitVideo }))
);

const StudioRouter: React.FC = () => {
  const { state } = useStore();

  const renderPage = () => {
    switch (state.currentScreen) {
      case 'package':
        return <ContentPackage />;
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
      case 'actors':
        return <Actors />;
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
  return (
    <StoreProvider>
      <AgentTaskProvider>
        <PipelineProvider>
          <StudioRouter />
        </PipelineProvider>
      </AgentTaskProvider>
    </StoreProvider>
  );
}
