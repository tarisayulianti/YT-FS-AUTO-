import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { FIXTURES } from '../../server/providers/mockFixtures';
import type { ComplianceOutput } from '../../shared/agentSchemas';
import type { ProvidersStatusResponse } from '../../shared/api';
import { HISTORY_MAX } from '../../shared/constants';
import type { HistoryEntry } from '../../shared/schemas';
import { SAMPLE_PROFILE_FOR_TEST } from '../../shared/agentInputs';
import { runAgent } from '../api/client';
import { buildAutoConfigPlan } from '../config/modelAutoConfig';
import { DEFAULT_KNOWLEDGE } from '../knowledge/blocks';
import { AgentTaskProvider } from '../state/agentTaskContext';
import { createDefaultModelConfigs, DEFAULT_GEMINI_MODEL } from '../state/defaults';
import {
  checkConfigAgainstServerPolicy,
  clearProviderStatusCacheForTests,
  getClientCatalogFreeModels,
  recordClientCatalogFreeModels,
  setCachedProviderStatus,
} from '../state/modelPolicyGuard';
import { PipelineProvider } from '../state/pipelineContext';
import { STORAGE_KEY } from '../state/persistence';
import { StoreProvider, useStore } from '../state/store';
import { AppShell } from './components/AppShell';
import { AutoConfigModal } from './components/AutoConfigModal';
import { HistoryPanel } from './components/HistoryPanel';
import { StyleReferenceAnalyzerForm } from './components/StyleReferenceAnalyzerForm';
import { AgentOutput } from './renderers/AgentOutput';
import { ComplianceView } from './renderers/ComplianceView';
import { Analytics } from './pages/Analytics';
import { Ideas } from './pages/Ideas';
import { ModelSettings } from './pages/ModelSettings';
import { SetupChannel } from './pages/SetupChannel';
import { VideoStudio } from './pages/VideoStudio';

const GLOBAL_KEYS = [
  'window',
  'document',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLTextAreaElement',
  'HTMLButtonElement',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'getComputedStyle',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

interface DomHarness {
  dom: JSDOM;
  rootEl: HTMLElement;
  cleanup: () => void;
}

let createRootImpl: ((container: Element | DocumentFragment) => Root) | null = null;

before(async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const savedWindow = g.window;
  const savedDocument = g.document;
  const bootstrapDom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost:3000/',
  });
  g.window = bootstrapDom.window;
  g.document = bootstrapDom.window.document;
  try {
    const mod = await import('react-dom/client');
    createRootImpl = mod.createRoot;
  } finally {
    bootstrapDom.window.close();
    if (savedWindow === undefined) delete g.window;
    else g.window = savedWindow;
    if (savedDocument === undefined) delete g.document;
    else g.document = savedDocument;
  }
});

function renderInDom(
  element: React.ReactElement,
  seedStorage: Record<string, string> = {}
): DomHarness {
  assert.ok(createRootImpl, 'react-dom/client createRoot harus sudah terinisialisasi');
  clearProviderStatusCacheForTests();
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of GLOBAL_KEYS) {
    saved.set(key, g[key]);
  }

  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/',
    pretendToBeVisual: true,
  });
  const w = dom.window;

  for (const [k, v] of Object.entries(seedStorage)) {
    w.localStorage.setItem(k, v);
  }

  g.window = w;
  g.document = w.document;
  g.Node = w.Node;
  g.Element = w.Element;
  g.HTMLElement = w.HTMLElement;
  g.HTMLInputElement = w.HTMLInputElement;
  g.HTMLTextAreaElement = w.HTMLTextAreaElement;
  g.HTMLButtonElement = w.HTMLButtonElement;
  g.Event = w.Event;
  g.KeyboardEvent = w.KeyboardEvent;
  g.MouseEvent = w.MouseEvent;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 16);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = w.getComputedStyle.bind(w);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const rootEl = w.document.getElementById('root')!;
  const root: Root = createRootImpl(rootEl);

  act(() => {
    root.render(element);
  });

  return {
    dom,
    rootEl,
    cleanup: () => {
      act(() => {
        root.unmount();
      });
      w.close();
      clearProviderStatusCacheForTests();
      for (const key of GLOBAL_KEYS) {
        const prev = saved.get(key);
        if (prev === undefined) delete g[key];
        else g[key] = prev;
      }
    },
  };
}

function findButton(container: ParentNode, text: string): HTMLButtonElement {
  const normalizedTarget = text.replace(/\s+/g, ' ').trim().toLowerCase();
  const buttons = Array.from(container.querySelectorAll('button'));
  const found = buttons.find((btn) =>
    (btn.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase().includes(normalizedTarget)
  );
  assert.ok(found, `Tombol "${text}" harus ada di DOM`);
  return found as HTMLButtonElement;
}

function setReactInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el.tagName === 'TEXTAREA'
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

const RESTRICTED_OPENROUTER_STATUS: ProvidersStatusResponse = {
  providers: [
    {
      id: 'mock',
      name: 'Mock',
      keyDetected: true,
      available: true,
      tested: true,
      statusNote: 'ok',
      capabilities: { jsonSchema: true, jsonObject: true, search: false, video: false, image: false },
      modelPolicy: { restricted: false, explicit: false, allowlist: [], allowFreeModels: true },
    },
    {
      id: 'openrouter',
      name: 'OpenRouter',
      keyDetected: true,
      available: true,
      tested: true,
      statusNote: 'ok',
      capabilities: { jsonSchema: true, jsonObject: true, search: true, video: false, image: true },
      modelPolicy: {
        restricted: true,
        explicit: true,
        allowlist: ['meta-llama/llama-3.3-70b:free'],
        allowFreeModels: false,
      },
    },
  ],
  dailyCallsUsed: 0,
  dailyCallCap: 300,
  nousOAuthEnabled: false,
};

test('V-01 DOM (ModelSettings): memperingatkan model yang akan ditolak server dan memblokir /api/agent/test sebelum request', async () => {
  const prevFetch = globalThis.fetch;
  let agentTestCalls = 0;

  globalThis.fetch = (async (url: string | URL | Request, _init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/api/providers/status')) {
      return new Response(JSON.stringify(RESTRICTED_OPENROUTER_STATUS), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/api/providers/openrouter/models')) {
      return new Response(
        JSON.stringify({ providerId: 'openrouter', fetchedAt: '2026-11-27T00:00:00Z', models: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('/api/agent/test')) {
      agentTestCalls += 1;
      return new Response(
        JSON.stringify({
          agentId: 'scriptwriter',
          output: FIXTURES.scriptwriter,
          model: 'meta-llama/llama-3.3-70b:free',
          providerId: 'openrouter',
          isMock: false,
          latencyMs: 5,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({}), { status: 404 });
  }) as typeof fetch;

  const mixedConfigs = createDefaultModelConfigs('openrouter').map((cfg) => {
    if (cfg.agentId === 'researcher') {
      return { ...cfg, providerId: 'openrouter' as const, model: 'anthropic/claude-4-opus', fallbackModels: [] };
    }
    return { ...cfg, providerId: 'openrouter' as const, model: 'meta-llama/llama-3.3-70b:free', fallbackModels: [] };
  });

  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(PipelineProvider, null, React.createElement(ModelSettings))
    ),
    {
      [STORAGE_KEY]: JSON.stringify({ modelConfigs: mixedConfigs, modelMigrationVersion: 2 }),
    }
  );

  try {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    act(() => { findButton(harness.rootEl, 'Model').click(); });
    act(() => { findButton(harness.rootEl, 'Periset').click(); });
    const researcherCard = harness.rootEl;
    const researcherAlerts = Array.from(researcherCard.querySelectorAll('[role="alert"]')).map(
      (el) => el.textContent ?? ''
    );
    const rejectionAlert = researcherAlerts.find((t) =>
      t.includes('Model ini akan ditolak server pada konfigurasi sekarang')
    );
    assert.ok(rejectionAlert, 'Kartu agent Periset bermodel ditolak harus menampilkan peringatan server');
    assert.ok(rejectionAlert.includes('meta-llama/llama-3.3-70b:free'));

    // Kartu Periset (disallowed) -> diblokir tanpa fetch('/api/agent/test') dan menampilkan pesan error blokir
    await act(async () => {
      // Tombol Tes di layar tugas (bukan Tes strip koneksi)
      const tesBtns = Array.from(researcherCard.querySelectorAll('button')).filter(
        (b) => (b.textContent ?? '').trim() === 'Tes'
      );
      tesBtns[tesBtns.length - 1].click();
      await new Promise((r) => setTimeout(r, 15));
    });
    assert.equal(agentTestCalls, 0, 'Model ditolak tidak boleh mengirim /api/agent/test');
    const blockedText = Array.from(researcherCard.querySelectorAll('[role="alert"]'))
      .map((el) => el.textContent ?? '')
      .join(' ');
    assert.ok(blockedText.includes('anthropic/claude-4-opus'));

    // Kontrol negatif: kartu Penulis Naskah (allowed) -> memanggil /api/agent/test
    act(() => { findButton(harness.rootEl, 'Semua tugas').click(); });
    act(() => { findButton(harness.rootEl, 'Penulis Naskah').click(); });
    const scriptwriterCard = harness.rootEl;
    await act(async () => {
      const tesBtns = Array.from(scriptwriterCard.querySelectorAll('button')).filter(
        (b) => (b.textContent ?? '').trim() === 'Tes'
      );
      tesBtns[tesBtns.length - 1].click();
      await new Promise((r) => setTimeout(r, 15));
    });
    assert.equal(agentTestCalls, 1, 'Model diizinkan harus meneruskan /api/agent/test');
  } finally {
    harness.cleanup();
    globalThis.fetch = prevFetch;
  }
});

test('V-01 DOM (Pre-run Guard): Ideas dan VideoStudio memblokir /api/agent/run saat model ditolak policy (dan lanjut saat diizinkan)', async () => {
  const prevFetch = globalThis.fetch;
  let runCalls = 0;

  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes('/api/providers/status')) {
      return new Response(JSON.stringify(RESTRICTED_OPENROUTER_STATUS), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/api/agent/run')) {
      runCalls += 1;
      return new Response(
        JSON.stringify({
          agentId: 'researcher',
          output: FIXTURES.researcher,
          model: 'meta-llama/llama-3.3-70b:free',
          providerId: 'openrouter',
          isMock: false,
          latencyMs: 5,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({}), { status: 404 });
  }) as typeof fetch;

  const blockedConfigs = createDefaultModelConfigs('openrouter').map((cfg) => ({
    ...cfg,
    providerId: 'openrouter' as const,
    model: 'anthropic/claude-4-opus',
    fallbackModels: [],
  }));

  // 1. Blokir pada Ideas
  const blockedIdeas = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(AgentTaskProvider, null, React.createElement(Ideas))
    ),
    { [STORAGE_KEY]: JSON.stringify({ modelConfigs: blockedConfigs, modelMigrationVersion: 2 }) }
  );
  try {
    await act(async () => {
      findButton(blockedIdeas.rootEl, 'Hasilkan Ide & Kalender').click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(runCalls, 0);
    assert.ok(blockedIdeas.rootEl.querySelector('[role="alert"]')?.textContent?.includes('ditolak server'));
  } finally {
    blockedIdeas.cleanup();
  }

  // 2. Blokir pada VideoStudio
  const blockedStudio = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(PipelineProvider, null, React.createElement(VideoStudio))
      )
    ),
    { [STORAGE_KEY]: JSON.stringify({ modelConfigs: blockedConfigs, modelMigrationVersion: 2 }) }
  );
  try {
    const topicInput = blockedStudio.rootEl.querySelector('#studio-topic') as HTMLTextAreaElement;
    act(() => {
      setReactInputValue(topicInput, 'Topik Tes Guard');
    });
    await act(async () => {
      findButton(blockedStudio.rootEl, 'Mulai Buat Paket Video').click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(runCalls, 0);
    const studioAlertText = blockedStudio.rootEl.querySelector('[role="alert"]')?.textContent ?? '';
    assert.ok(studioAlertText.includes('ditolak server'));
  } finally {
    blockedStudio.cleanup();
  }

  // 3. Kontrol negatif: Ideas dengan model diizinkan -> lanjut ke /api/agent/run
  const allowedConfigs = createDefaultModelConfigs('openrouter').map((cfg) => ({
    ...cfg,
    providerId: 'openrouter' as const,
    model: 'meta-llama/llama-3.3-70b:free',
    fallbackModels: [],
  }));
  const allowedIdeas = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(AgentTaskProvider, null, React.createElement(Ideas))
    ),
    { [STORAGE_KEY]: JSON.stringify({ modelConfigs: allowedConfigs, modelMigrationVersion: 2 }) }
  );
  try {
    await act(async () => {
      findButton(allowedIdeas.rootEl, 'Hasilkan Ide & Kalender').click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(runCalls, 1);
  } finally {
    allowedIdeas.cleanup();
    globalThis.fetch = prevFetch;
  }
});

test('V-02 DOM (AutoConfigModal): menampilkan disclaimer non-benchmark, konteks tidak diverifikasi untuk Gemini, dan ukuran konteks terverifikasi untuk katalog live', () => {
  const plan = buildAutoConfigPlan({
    tier: 'max',
    currentConfigs: createDefaultModelConfigs('mock'),
    providers: [
      {
        id: 'gemini',
        name: 'Google Gemini',
        keyDetected: true,
        available: true,
        tested: true,
        statusNote: 'ok',
        capabilities: { jsonSchema: true, jsonObject: true, search: true, video: true, image: true },
      },
      {
        id: 'openrouter',
        name: 'OpenRouter',
        keyDetected: true,
        available: true,
        tested: true,
        statusNote: 'ok',
        capabilities: { jsonSchema: true, jsonObject: true, search: true, video: false, image: true },
      },
    ],
    catalogs: {
      openrouter: {
        providerId: 'openrouter',
        fetchedAt: '2026-11-27T00:00:00Z',
        models: [
          {
            id: 'anthropic/claude-4-opus',
            name: 'Claude 4 Opus',
            isFree: false,
            contextLength: 200_000,
            inputModalities: ['text', 'image'],
            supportsStructuredOutput: true,
            promptPricePerMillion: 15,
          },
        ],
      },
    },
  });

  // Pastikan style_analyst memilih Gemini default
  assert.equal(
    plan.items.find((i) => i.agentId === 'style_analyst')?.nextConfig.model,
    DEFAULT_GEMINI_MODEL
  );

  const harness = renderInDom(
    React.createElement(AutoConfigModal, {
      plan,
      onClose: () => {},
      onApply: () => {},
    })
  );

  try {
    const dialog = harness.dom.window.document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    const dialogText = dialog.textContent ?? '';
    assert.ok(
      dialogText.includes(
        'Peringkat kemampuan diperkirakan dari nama model dan harga katalog; bukan hasil benchmark.'
      )
    );
    assert.ok(dialogText.includes('konteks tidak diverifikasi'));
    assert.equal(dialogText.includes('1M ctx'), false, 'Gemini default tidak boleh mengklaim 1M ctx');
    assert.ok(dialogText.includes('200K ctx'), 'Katalog terverifikasi tetap menampilkan 200K ctx');
  } finally {
    harness.cleanup();
  }
});

test('V-03 DOM: navigasi halaman saat riset berjalan TIDAK meng-abort request, mengunci duplikat, menampilkan banner AppShell, & tetap menyimpan ke Store', async () => {
  const prevFetch = globalThis.fetch;
  let capturedSignal: AbortSignal | undefined;
  let runCallCount = 0;
  let resolveRun!: (res: Response) => void;

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/api/providers/status')) {
      return new Response(
        JSON.stringify({
          providers: [
            {
              id: 'mock',
              name: 'Mock',
              keyDetected: true,
              available: true,
              tested: true,
              statusNote: 'ok',
              capabilities: { jsonSchema: true, jsonObject: true, search: false, video: false, image: false },
              modelPolicy: { restricted: false, explicit: false, allowlist: [], allowFreeModels: true },
            },
          ],
          dailyCallsUsed: 0,
          dailyCallCap: 300,
          nousOAuthEnabled: false,
        }),
        { status: 200 }
      );
    }
    if (u.includes('/api/agent/run')) {
      runCallCount += 1;
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve, reject) => {
        resolveRun = resolve;
        const sig = init?.signal;
        if (sig) {
          if (sig.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
          }
          sig.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true }
          );
        }
      });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const NavTestApp: React.FC = () => {
    const { state } = useStore();
    return React.createElement(
      AppShell,
      null,
      state.currentScreen === 'ideas'
        ? React.createElement(Ideas)
        : state.currentScreen === 'analytics'
        ? React.createElement(Analytics)
        : state.currentScreen === 'style'
        ? React.createElement(StyleReferenceAnalyzerForm, { initialType: 'description' })
        : React.createElement(SetupChannel)
    );
  };

  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(PipelineProvider, null, React.createElement(NavTestApp))
      )
    ),
    {
      [STORAGE_KEY]: JSON.stringify({
        profile: SAMPLE_PROFILE_FOR_TEST,
        profileConfigured: true,
        modelConfigs: createDefaultModelConfigs('mock'),
      }),
    }
  );

  try {
    // Pindah ke halaman Ide & Kalender lalu mulai Riset Ide
    act(() => {
      findButton(harness.rootEl, 'Ide & Kalender').click();
    });
    await act(async () => {
      findButton(harness.rootEl, 'Hasilkan Ide & Kalender').click();
      await new Promise((r) => setTimeout(r, 15));
    });

    assert.equal(runCallCount, 1);
    assert.ok(capturedSignal);
    assert.equal(capturedSignal.aborted, false);
    assert.equal(findButton(harness.rootEl, 'Sedang Meriset Ide').disabled, true);
    assert.ok(harness.rootEl.textContent?.includes('Sedang berjalan: Riset Ide'));

    // Pindah ke Setup Channel (meng-unmount Ideas!)
    act(() => {
      findButton(harness.rootEl, 'Setup Channel').click();
    });

    // Request TIDAK boleh dibatalkan saat Ideas di-unmount!
    assert.equal(capturedSignal.aborted, false, 'Unmount Ideas tidak boleh membatalkan request agent');
    assert.ok(harness.rootEl.textContent?.includes('Sedang berjalan: Riset Ide'));

    // Selesaikan respons fetch saat user berada di halaman lain (Setup Channel)
    await act(async () => {
      resolveRun(
        new Response(
          JSON.stringify({
            agentId: 'researcher',
            output: FIXTURES.researcher,
            model: 'mock-sim-v1',
            providerId: 'mock',
            isMock: true,
            latencyMs: 8,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.equal(harness.rootEl.textContent?.includes('Sedang berjalan: Riset Ide'), false);

    // Kembali ke Ide & Kalender -> hasil sudah otomatis masuk ke Store!
    act(() => {
      findButton(harness.rootEl, 'Ide & Kalender').click();
    });
    assert.ok(harness.rootEl.textContent?.includes('Hasil Riset Terakhir'));

    // Uji pembatalan global dari AppShell ketika task Analytics berjalan di latar belakang
    act(() => {
      findButton(harness.rootEl, 'Analitik').click();
    });
    const metricsBox = harness.rootEl.querySelector('#metrics-text') as HTMLTextAreaElement;
    act(() => {
      setReactInputValue(metricsBox, 'Judul,Views\nVideo 1,1000');
    });
    await act(async () => {
      findButton(harness.rootEl, 'Analisis Performa').click();
      await new Promise((r) => setTimeout(r, 15));
    });
    assert.equal(runCallCount, 2);
    assert.equal(capturedSignal?.aborted, false);

    act(() => {
      findButton(harness.rootEl, 'Setup Channel').click();
    });
    assert.ok(harness.rootEl.textContent?.includes('Sedang berjalan: Analitik Performa'));

    // Klik Batalkan di banner global AppShell
    await act(async () => {
      findButton(harness.rootEl, 'Batalkan').click();
      await new Promise((r) => setTimeout(r, 15));
    });
    assert.equal(capturedSignal?.aborted, true, 'Tombol Batalkan di AppShell harus membatalkan task');
    assert.equal(harness.rootEl.textContent?.includes('Sedang berjalan: Analitik Performa'), false);
  } finally {
    harness.cleanup();
    globalThis.fetch = prevFetch;
  }
});

test('V-03 DOM (StyleReferenceAnalyzerForm): analyzeStyle bertahan melewati unmount sementara batalkan eksplisit meng-abort', async () => {
  const prevFetch = globalThis.fetch;
  let capturedSignal: AbortSignal | undefined;
  let resolveAnalyze!: (res: Response) => void;

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/api/providers/status')) {
      return new Response(
        JSON.stringify({
          providers: [
            {
              id: 'mock',
              name: 'Mock',
              keyDetected: true,
              available: true,
              tested: true,
              statusNote: 'ok',
              capabilities: { jsonSchema: true, jsonObject: true, search: false, video: false, image: false },
              modelPolicy: { restricted: false, explicit: false, allowlist: [], allowFreeModels: true },
            },
          ],
          dailyCallsUsed: 0,
          dailyCallCap: 300,
          nousOAuthEnabled: false,
        }),
        { status: 200 }
      );
    }
    if (u.includes('/api/style/analyze/jobs/')) {
      const payload = FIXTURES.styleAnalyst as {
        name: string;
        attributes: Record<string, unknown>;
      };
      return new Response(
        JSON.stringify({
          jobId: 'job_v03',
          status: 'completed',
          startedAt: '2026-11-27T00:00:00Z',
          finishedAt: '2026-11-27T00:00:05Z',
          result: {
            profile: {
              id: 'sp_test_v03',
              name: payload.name,
              createdAt: '2026-11-27T00:00:00Z',
              sourceSummary: 'Deskripsi test',
              referenceIds: ['ref_1'],
              attributes: payload.attributes,
            },
            result: {
              agentId: 'style_analyst',
              output: FIXTURES.styleAnalyst,
              model: 'mock-sim-v1',
              providerId: 'mock',
              isMock: true,
              latencyMs: 5,
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('/api/style/analyze')) {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve, reject) => {
        resolveAnalyze = resolve;
        const sig = init?.signal;
        if (sig) {
          if (sig.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
          }
          sig.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true }
          );
        }
      });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  let savedProfileCount = 0;
  const StyleHost: React.FC = () => {
    const { state, dispatch } = useStore();
    savedProfileCount = state.styleProfiles.length;
    return React.createElement(
      AppShell,
      null,
      state.currentScreen === 'style'
        ? React.createElement(StyleReferenceAnalyzerForm, { initialType: 'description' })
        : React.createElement(SetupChannel)
    );
  };

  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(PipelineProvider, null, React.createElement(StyleHost))
      )
    ),
    {
      [STORAGE_KEY]: JSON.stringify({
        currentScreen: 'style',
        modelConfigs: createDefaultModelConfigs('mock'),
      }),
    }
  );

  try {
    act(() => {
      findButton(harness.rootEl, 'Referensi Gaya').click();
    });
    const descBox = harness.rootEl.querySelector('textarea') as HTMLTextAreaElement;
    act(() => {
      setReactInputValue(
        descBox,
        'Gaya visual edukasi cepat dengan teks putih tebal di tengah dan B-roll biru gelap.'
      );
    });

    await act(async () => {
      findButton(harness.rootEl, 'Analisis & Simpan Profil Gaya').click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.ok(capturedSignal);
    assert.equal(capturedSignal.aborted, false);
    assert.ok(harness.rootEl.textContent?.includes('Sedang berjalan: Analisis Referensi Gaya'));

    // Unmount form dengan berpindah tab ke Setup Channel
    act(() => {
      findButton(harness.rootEl, 'Setup Channel').click();
    });
    assert.equal(capturedSignal.aborted, false, 'Unmount form tidak boleh membatalkan analyzeStyle server');

    // Selesaikan analyzeStyle -> Store langsung menyimpan profil gaya
    await act(async () => {
      // POST job langsung balas id; hasil diambil polling GET status.
      resolveAnalyze(
        new Response(
          JSON.stringify({
            jobId: 'job_v03',
            status: 'running',
            startedAt: '2026-11-27T00:00:00Z',
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } }
        )
      );
      await new Promise((r) => setTimeout(r, 2300));
    });
    assert.equal(savedProfileCount, 1);
  } finally {
    harness.cleanup();
    globalThis.fetch = prevFetch;
  }
});

test('AgentTaskContext: reservasi tugas sinkron memblokir dua klik beruntun sebelum policy guard selesai (dan mengizinkan klik setelah selesai)', async () => {
  const prevFetch = globalThis.fetch;
  let runCalls = 0;
  let resolveStatus!: (res: Response) => void;
  let resolveRun!: (res: Response) => void;

  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes('/api/providers/status')) {
      return new Promise<Response>((resolve) => {
        resolveStatus = resolve;
      });
    }
    if (u.includes('/api/agent/run')) {
      runCalls += 1;
      return new Promise<Response>((resolve) => {
        resolveRun = resolve;
      });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const allowedConfigs = createDefaultModelConfigs('openrouter').map((cfg) => ({
    ...cfg,
    providerId: 'openrouter' as const,
    model: 'meta-llama/llama-3.3-70b:free',
    fallbackModels: [],
  }));

  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(AgentTaskProvider, null, React.createElement(Ideas))
    ),
    {
      [STORAGE_KEY]: JSON.stringify({
        profile: SAMPLE_PROFILE_FOR_TEST,
        profileConfigured: true,
        modelConfigs: allowedConfigs,
      }),
    }
  );

  try {
    const submitBtn = findButton(harness.rootEl, 'Hasilkan Ide & Kalender');
    // Dua klik beruntun dalam satu tick SEBELUM /api/providers/status selesai
    act(() => {
      submitBtn.click();
      submitBtn.click();
    });

    // Status UI harus langsung 'running' dan tombol nonaktif sebelum await policy guard selesai
    assert.equal(findButton(harness.rootEl, 'Sedang Meriset Ide').disabled, true);

    // Selesaikan fetch /api/providers/status lalu selesaikan /api/agent/run pertama
    await act(async () => {
      resolveStatus(
        new Response(JSON.stringify(RESTRICTED_OPENROUTER_STATUS), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(runCalls, 1, 'Dua klik beruntun hanya boleh menghasilkan SATU panggilan /api/agent/run');

    await act(async () => {
      resolveRun(
        new Response(
          JSON.stringify({
            agentId: 'researcher',
            output: FIXTURES.researcher,
            model: 'meta-llama/llama-3.3-70b:free',
            providerId: 'openrouter',
            isMock: false,
            latencyMs: 5,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    // Kontrol negatif: setelah selesai, klik kedua tetap memanggil /api/agent/run
    await act(async () => {
      findButton(harness.rootEl, 'Hasilkan Ide & Kalender').click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(runCalls, 2, 'Klik setelah tugas selesai harus memanggil /api/agent/run kembali');
    await act(async () => {
      resolveRun(
        new Response(
          JSON.stringify({
            agentId: 'researcher',
            output: FIXTURES.researcher,
            model: 'meta-llama/llama-3.3-70b:free',
            providerId: 'openrouter',
            isMock: false,
            latencyMs: 5,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
      await new Promise((r) => setTimeout(r, 20));
    });
  } finally {
    harness.cleanup();
    globalThis.fetch = prevFetch;
  }
});

test('modelPolicyGuard: menyegarkan cache saat Pengaturan Model dibuka, jendela fokus (>60d), dan respons "tidak termasuk dalam allowlist"', async () => {
  const prevFetch = globalThis.fetch;
  let serverRestricted = false;
  let statusFetchCount = 0;

  const permissiveStatus: ProvidersStatusResponse = {
    ...RESTRICTED_OPENROUTER_STATUS,
    providers: RESTRICTED_OPENROUTER_STATUS.providers.map((p) =>
      p.id === 'openrouter'
        ? {
            ...p,
            modelPolicy: { restricted: false, explicit: false, allowlist: [], allowFreeModels: true },
          }
        : p
    ),
  };

  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes('/api/providers/status')) {
      statusFetchCount += 1;
      return new Response(
        JSON.stringify(serverRestricted ? RESTRICTED_OPENROUTER_STATUS : permissiveStatus),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('/api/providers/openrouter/models')) {
      return new Response(
        JSON.stringify({ providerId: 'openrouter', fetchedAt: '2026-11-27T00:00:00Z', models: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('/api/agent/run')) {
      return new Response(
        JSON.stringify({
          error: {
            code: 'invalid_request',
            message:
              'Model "anthropic/claude-4-opus" untuk provider "openrouter" tidak termasuk dalam allowlist model server (meta-llama/llama-3.3-70b:free).',
          },
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const paidConfig = createDefaultModelConfigs('openrouter')[1];
  const paidCandidate = {
    ...paidConfig,
    providerId: 'openrouter' as const,
    model: 'anthropic/claude-4-opus',
    fallbackModels: [],
  };

  // (a) Halaman Pengaturan Model dibuka -> menyegarkan cache lama menjadi kebijakan server terbaru
  clearProviderStatusCacheForTests();
  setCachedProviderStatus(permissiveStatus, Date.now());
  assert.equal((await checkConfigAgainstServerPolicy(paidCandidate)).ok, true);

  serverRestricted = true;
  const msHarness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        PipelineProvider,
        null,
        React.createElement(ModelSettings)
      )
    ),
    { [STORAGE_KEY]: JSON.stringify({ modelConfigs: createDefaultModelConfigs('openrouter').map((c) => ({ ...c, providerId: 'openrouter', model: 'anthropic/claude-4-opus', fallbackModels: [], modelMigrationVersion: 2 })) }) }
  );
  try {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    assert.ok(statusFetchCount >= 1);
    const guardAfterOpen = await checkConfigAgainstServerPolicy(paidCandidate);
    assert.equal(guardAfterOpen.ok, false, 'Membuka ModelSettings harus menyegarkan cache ke kebijakan terbaru');
  } finally {
    msHarness.cleanup();
  }

  // (b) Jendela kembali fokus bila cache > 60 detik (dan kontrol negatif bila < 60 detik)
  clearProviderStatusCacheForTests();
  serverRestricted = false;
  statusFetchCount = 0;

  const focusHarness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(AgentTaskProvider, null, React.createElement('div'))
    )
  );
  try {
    // Cache baru (< 60 detik) -> fokus ulang TIDAK me-refresh cache
    setCachedProviderStatus(permissiveStatus, Date.now());
    serverRestricted = true;
    await act(async () => {
      focusHarness.dom.window.dispatchEvent(new focusHarness.dom.window.Event('focus'));
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(statusFetchCount, 0, 'Cache < 60 detik tidak boleh memicu refresh saat focus');
    assert.equal((await checkConfigAgainstServerPolicy(paidCandidate)).ok, true);

    // Cache basi (> 60 detik) -> fokus ulang menyegarkan cache dari server
    setCachedProviderStatus(permissiveStatus, Date.now() - 61_000);
    await act(async () => {
      focusHarness.dom.window.dispatchEvent(new focusHarness.dom.window.Event('focus'));
      await new Promise((r) => setTimeout(r, 25));
    });
    assert.equal(statusFetchCount, 1, 'Cache > 60 detik harus me-refresh saat focus');
    assert.equal(
      (await checkConfigAgainstServerPolicy(paidCandidate)).ok,
      false,
      'Setelah focus refresh, panggilan berikutnya harus memakai kebijakan baru'
    );
  } finally {
    focusHarness.cleanup();
  }

    // (c) Respons server memuat "tidak termasuk dalam allowlist" -> invalidate cache + catalogFree lalu fetch ulang
  clearProviderStatusCacheForTests();
  statusFetchCount = 0;
  setCachedProviderStatus(permissiveStatus, Date.now());
  recordClientCatalogFreeModels('openrouter', [{ id: 'some/free-model:free', name: 'Free', isFree: true }]);
  assert.deepEqual(getClientCatalogFreeModels('openrouter'), ['some/free-model:free']);
  serverRestricted = true;
  assert.equal((await checkConfigAgainstServerPolicy(paidCandidate)).ok, true);

  await assert.rejects(
    () =>
      runAgent({
        agentId: 'researcher',
        mode: 'default',
        input: { targetPlatform: 'youtube_shorts', profile: SAMPLE_PROFILE_FOR_TEST },
        profile: SAMPLE_PROFILE_FOR_TEST,
        knowledge: [],
        config: paidCandidate,
      }),
    /tidak termasuk dalam allowlist/
  );
  assert.equal(statusFetchCount, 1, 'Respons allowlist error harus meng-invalidate cache dan fetch status ulang');
  assert.equal(
    getClientCatalogFreeModels('openrouter'),
    undefined,
    'W-03: cache catalogFree harus ikut dibersihkan saat status di-invalidate/refresh'
  );
  assert.equal(
    (await checkConfigAgainstServerPolicy(paidCandidate)).ok,
    false,
    'Panggilan setelah allowlist error harus memakai kebijakan baru'
  );

  // (d) W-03: Refresh focus > 60 detik juga membersihkan cachedFreeCatalog
  clearProviderStatusCacheForTests();
  setCachedProviderStatus(permissiveStatus, Date.now() - 61_000);
  recordClientCatalogFreeModels('openrouter', [{ id: 'stale/free:free', name: 'Stale', isFree: true }]);
  const focusCatalogHarness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(AgentTaskProvider, null, React.createElement('div'))
    )
  );
  try {
    await act(async () => {
      focusCatalogHarness.dom.window.dispatchEvent(new focusCatalogHarness.dom.window.Event('focus'));
      await new Promise((r) => setTimeout(r, 25));
    });
    assert.equal(
      getClientCatalogFreeModels('openrouter'),
      undefined,
      'W-03: focus refresh >60 detik harus membersihkan cachedFreeCatalog'
    );
  } finally {
    focusCatalogHarness.cleanup();
  }

  clearProviderStatusCacheForTests();
  globalThis.fetch = prevFetch;
});

test('W-01 DOM: saat policy guard menolak, status kembali idle sehingga tombol tidak macet dan klik valid berikutnya diizinkan', async () => {
  const prevFetch = globalThis.fetch;
  let runCalls = 0;
  let serverRestricted = true;

  const permissiveStatus: ProvidersStatusResponse = {
    ...RESTRICTED_OPENROUTER_STATUS,
    providers: RESTRICTED_OPENROUTER_STATUS.providers.map((p) =>
      p.id === 'openrouter'
        ? {
            ...p,
            modelPolicy: { restricted: false, explicit: false, allowlist: [], allowFreeModels: true },
          }
        : p
    ),
  };

  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes('/api/providers/status')) {
      return new Response(
        JSON.stringify(serverRestricted ? RESTRICTED_OPENROUTER_STATUS : permissiveStatus),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('/api/agent/run')) {
      runCalls += 1;
      return new Response(
        JSON.stringify({
          agentId: 'researcher',
          output: FIXTURES.researcher,
          model: 'anthropic/claude-4-opus',
          providerId: 'openrouter',
          isMock: false,
          latencyMs: 5,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const paidConfigs = createDefaultModelConfigs('openrouter').map((cfg) => ({
    ...cfg,
    providerId: 'openrouter' as const,
    model: 'anthropic/claude-4-opus',
    fallbackModels: [],
  }));

  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(AgentTaskProvider, null, React.createElement(Ideas))
    ),
    {
      [STORAGE_KEY]: JSON.stringify({
        profile: SAMPLE_PROFILE_FOR_TEST,
        profileConfigured: true,
        modelConfigs: paidConfigs,
        modelMigrationVersion: 2,
      }),
    }
  );

  try {
    await act(async () => {
      findButton(harness.rootEl, 'Hasilkan Ide & Kalender').click();
      await new Promise((r) => setTimeout(r, 25));
    });
    assert.equal(runCalls, 0);
    assert.ok(harness.rootEl.querySelector('[role="alert"]')?.textContent?.includes('ditolak server'));

    // Tombol harus kembali aktif (status 'idle', bukan macet)
    const submitAfterReject = findButton(harness.rootEl, 'Hasilkan Ide & Kalender');
    assert.equal(submitAfterReject.disabled, false);

    // Setelah kebijakan menjadi permisif & cache di-invalidate, klik berikutnya diizinkan dan memanggil /api/agent/run
    serverRestricted = false;
    clearProviderStatusCacheForTests();
    await act(async () => {
      submitAfterReject.click();
      await new Promise((r) => setTimeout(r, 25));
    });
    assert.equal(runCalls, 1);
  } finally {
    harness.cleanup();
    globalThis.fetch = prevFetch;
  }
});

test('W-02 DOM (ComplianceView & AgentOutput): label Tidak ada temuan (heuristik), chip bukti, serta tone hijau vs kuning untuk 4 kombinasi', () => {
  const passData: ComplianceOutput = {
    verdict: 'pass',
    issues: [],
    similarityRisks: [],
    notes: 'Naskah hook, visual shot, dan packaging judul thumbnail diperiksa; tidak ada pelanggaran.',
  };

  // 1. Pencarian aktif + 3 sumber + 0 blok usang -> hijau, tanpa peringatan
  const freshBlocks = DEFAULT_KNOWLEDGE.map((b) => ({
    ...b,
    verifiedAt: new Date().toISOString().slice(0, 10),
  }));
  const hGreen = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(ComplianceView, {
        data: passData,
        searchUsed: true,
        groundedSourceCount: 3,
        staleKnowledgeCount: 0,
      })
    ),
    { [STORAGE_KEY]: JSON.stringify({ knowledge: freshBlocks }) }
  );
  try {
    const text = hGreen.rootEl.textContent ?? '';
    assert.ok(text.includes('Tidak ada temuan (heuristik)'));
    assert.equal(text.includes('Layak'), false);
    assert.equal(text.includes('Lolos'), false);
    assert.ok(text.includes('Pencarian web: aktif'));
    assert.ok(text.includes('Sumber grounding: 3'));
    assert.ok(text.includes('Blok pengetahuan usang: 0'));
    assert.equal(text.includes('Verdict ini belum didukung data pencarian terbaru'), false);
    assert.equal(
      hGreen.rootEl.querySelector('[data-verdict-icon="green"]')?.getAttribute('data-verdict-icon'),
      'green'
    );
    assert.equal(
      hGreen.rootEl.querySelector('[data-badge-tone="green"]')?.getAttribute('data-badge-tone'),
      'green'
    );
  } finally {
    hGreen.cleanup();
  }

  // 2. Tanpa pencarian (searchUsed=false) -> kuning + peringatan
  const hNoSearch = renderInDom(
    React.createElement(ComplianceView, {
      data: passData,
      searchUsed: false,
      groundedSourceCount: 3,
      staleKnowledgeCount: 0,
    })
  );
  try {
    const text = hNoSearch.rootEl.textContent ?? '';
    assert.ok(text.includes('Pencarian web: tidak aktif'));
    assert.ok(text.includes('Verdict ini belum didukung data pencarian terbaru'));
    assert.equal(
      hNoSearch.rootEl.querySelector('[data-verdict-icon="yellow"]')?.getAttribute('data-verdict-icon'),
      'yellow'
    );
    assert.equal(
      hNoSearch.rootEl.querySelector('[data-badge-tone="amber"]')?.getAttribute('data-badge-tone'),
      'amber'
    );
  } finally {
    hNoSearch.cleanup();
  }

  // 3. Pencarian aktif tetapi 0 sumber grounding -> kuning + chip "Sumber grounding: 0"
  const hZeroSources = renderInDom(
    React.createElement(ComplianceView, {
      data: passData,
      searchUsed: true,
      groundedSourceCount: 0,
      staleKnowledgeCount: 0,
    })
  );
  try {
    const text = hZeroSources.rootEl.textContent ?? '';
    assert.ok(text.includes('Pencarian web: aktif'));
    assert.ok(text.includes('Sumber grounding: 0'));
    assert.ok(text.includes('Verdict ini belum didukung data pencarian terbaru'));
    assert.equal(
      hZeroSources.rootEl.querySelector('[data-verdict-icon="yellow"]')?.getAttribute('data-verdict-icon'),
      'yellow'
    );
  } finally {
    hZeroSources.cleanup();
  }

  // 4. Pencarian aktif + 2 sumber, tetapi ada 1 blok pengetahuan usang di Store -> kuning + chip "Blok pengetahuan usang: 1"
  const staleBlocks = freshBlocks.map((b, idx) =>
    idx === 0 ? { ...b, verifiedAt: '2020-01-01' } : b
  );
  const hStale = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(AgentOutput, {
        result: {
          agentId: 'compliance',
          output: passData,
          model: 'gemini-4-hydrogen',
          providerId: 'gemini',
          isMock: false,
          searchUsed: true,
          groundedSourceCount: 2,
          staleKnowledgeCountAtRun: 1,
          sources: [
            { title: 'YouTube Policy', url: 'https://support.google.com/youtube/answer/1' },
            { title: 'TikTok Policy', url: 'https://www.tiktok.com/community-guidelines' },
          ],
          latencyMs: 120,
        },
      })
    ),
    { [STORAGE_KEY]: JSON.stringify({ knowledge: staleBlocks }) }
  );
  try {
    const text = hStale.rootEl.textContent ?? '';
    assert.ok(text.includes('Blok pengetahuan usang: 1'));
    assert.ok(text.includes('Verdict ini belum didukung data pencarian terbaru'));
    assert.equal(
      hStale.rootEl.querySelector('[data-badge-tone="amber"]')?.getAttribute('data-badge-tone'),
      'amber'
    );
  } finally {
    hStale.cleanup();
  }
});

test('W-05 DOM (HistoryPanel): menampilkan badge MOCK, Tanpa pencarian, Fallback model, Diperbaiki tanpa data pencarian, dan HISTORY_MAX', () => {
  const makeEntry = (
    id: string,
    title: string,
    overrides: Partial<{
      isMock: boolean;
      searchUsed: boolean;
      fallbackUsed: boolean;
      repairedWithoutGrounding: boolean;
    }> = {}
  ): HistoryEntry => ({
    id,
    createdAt: '2026-11-27T10:00:00Z',
    input: {
      topic: title,
      targetPlatform: 'youtube_shorts',
      includeResearch: true,
    },
    selection: { titleIndex: 0, hookIndex: 0 },
    profileSnapshot: SAMPLE_PROFILE_FOR_TEST,
    run: {
      id,
      input: {
        topic: title,
        targetPlatform: 'youtube_shorts',
        includeResearch: true,
      },
      status: 'completed',
      round: 0,
      complianceRounds: [{ verdict: 'pass', issues: [], similarityRisks: [], notes: 'Ok' }],
      steps: {
        researcher: {
          status: 'done',
          result: {
            agentId: 'researcher',
            output: FIXTURES.researcher,
            model: overrides.isMock ? 'mock-sim-v1' : 'gemini-4-hydrogen',
            providerId: overrides.isMock ? 'mock' : 'gemini',
            isMock: Boolean(overrides.isMock),
            searchUsed: overrides.searchUsed ?? true,
            fallbackUsed: Boolean(overrides.fallbackUsed),
            repairedWithoutGrounding: Boolean(overrides.repairedWithoutGrounding),
            latencyMs: 50,
          },
        },
        scriptwriter: { status: 'done' },
        visual: { status: 'done' },
        packaging: { status: 'done' },
        compliance: {
          status: 'done',
          result: {
            agentId: 'compliance',
            output: FIXTURES.compliance,
            model: overrides.isMock ? 'mock-sim-v1' : 'gemini-4-hydrogen',
            providerId: overrides.isMock ? 'mock' : 'gemini',
            isMock: Boolean(overrides.isMock),
            searchUsed: overrides.searchUsed ?? true,
            latencyMs: 40,
          },
        },
        orchestrator: { status: 'done' },
      },
    },
  });

  const entries: HistoryEntry[] = [
    makeEntry('run_clean', 'Video Gemini Bersih', { isMock: false, searchUsed: true }),
    makeEntry('run_mock', 'Video Simulasi Mock', { isMock: true, searchUsed: false }),
    makeEntry('run_nosearch', 'Video Tanpa Pencarian', { isMock: false, searchUsed: false }),
    makeEntry('run_fallback_repair', 'Video Fallback & Perbaikan', {
      isMock: false,
      searchUsed: true,
      fallbackUsed: true,
      repairedWithoutGrounding: true,
    }),
  ];

  const harness = renderInDom(
    React.createElement(HistoryPanel, {
      entries,
      onOpenEntry: () => {},
      onDuplicateEntry: () => {},
    })
  );

  try {
    assert.ok(harness.rootEl.textContent?.includes(`Riwayat Run (${entries.length}/${HISTORY_MAX})`));
    const cards = Array.from(harness.rootEl.querySelectorAll('.space-y-2 > div'));
    assert.equal(cards.length, 4);

    // Kontrol negatif: run penuh Gemini dengan pencarian aktif tidak menampilkan badge peringatan
    assert.equal(cards[0].querySelector('[data-history-badges]'), null);

    // Mock
    assert.ok(cards[1].querySelector('[data-history-badges]')?.textContent?.includes('MOCK'));
    // Tanpa pencarian
    assert.ok(
      cards[2].querySelector('[data-history-badges]')?.textContent?.includes('Tanpa pencarian')
    );
    // Fallback model + Diperbaiki tanpa data pencarian
    const badgeText3 = cards[3].querySelector('[data-history-badges]')?.textContent ?? '';
    assert.ok(badgeText3.includes('Fallback model'));
    assert.ok(badgeText3.includes('Diperbaiki tanpa data pencarian'));
  } finally {
    harness.cleanup();
  }
});

test('W-06 DOM (SetupChannel): melindungi suntingan lokal saat state.profile berubah dari luar dan memuat saat form bersih', () => {
  const Host: React.FC = () => {
    const { dispatch } = useStore();
    return React.createElement(
      'div',
      null,
      React.createElement(
        'button',
        {
          type: 'button',
          onClick: () =>
            dispatch({
              type: 'SET_PROFILE',
              profile: {
                ...SAMPLE_PROFILE_FOR_TEST,
                customPlatformNote: 'Catatan Eksternal V2',
              },
            }),
        },
        'Trigger External Profile'
      ),
      React.createElement(SetupChannel)
    );
  };

  // 1. Dirty form -> tidak ditimpa, banner muncul, "Pertahankan Suntingan" menjaga editan, "Muat Versi Baru" memuat versi baru
  const dirtyHarness = renderInDom(
    React.createElement(StoreProvider, null, React.createElement(Host)),
    {
      [STORAGE_KEY]: JSON.stringify({
        profile: SAMPLE_PROFILE_FOR_TEST,
        profileConfigured: true,
      }),
    }
  );
  try {
    const noteInput = dirtyHarness.rootEl.querySelector('#custom-platform-note') as HTMLInputElement;
    act(() => {
      setReactInputValue(noteInput, 'Suntingan Lokal Belum Disimpan');
    });
    assert.equal(noteInput.value, 'Suntingan Lokal Belum Disimpan');

    act(() => {
      findButton(dirtyHarness.rootEl, 'Trigger External Profile').click();
    });

    assert.equal(noteInput.value, 'Suntingan Lokal Belum Disimpan', 'Suntingan lokal tidak boleh tertimpa otomatis');
    assert.ok(
      dirtyHarness.rootEl.textContent?.includes(
        'Profil berubah dari luar. Muat versi baru atau pertahankan suntingan Anda'
      )
    );

    // Pertahankan Suntingan -> banner hilang, input tetap mempertahankan teks pengguna
    act(() => {
      findButton(dirtyHarness.rootEl, 'Pertahankan Suntingan').click();
    });
    assert.equal(noteInput.value, 'Suntingan Lokal Belum Disimpan');
    assert.equal(
      dirtyHarness.rootEl.textContent?.includes(
        'Profil berubah dari luar. Muat versi baru atau pertahankan suntingan Anda'
      ),
      false
    );
  } finally {
    dirtyHarness.cleanup();
  }

  // 2. Uji tombol "Muat Versi Baru"
  const loadNewHarness = renderInDom(
    React.createElement(StoreProvider, null, React.createElement(Host)),
    {
      [STORAGE_KEY]: JSON.stringify({
        profile: SAMPLE_PROFILE_FOR_TEST,
        profileConfigured: true,
      }),
    }
  );
  try {
    const noteInput = loadNewHarness.rootEl.querySelector('#custom-platform-note') as HTMLInputElement;
    act(() => {
      setReactInputValue(noteInput, 'Edit Sementara');
    });
    act(() => {
      findButton(loadNewHarness.rootEl, 'Trigger External Profile').click();
    });
    act(() => {
      findButton(loadNewHarness.rootEl, 'Muat Versi Baru').click();
    });
    assert.equal(noteInput.value, 'Catatan Eksternal V2');
  } finally {
    loadNewHarness.cleanup();
  }

  // 3. Kontrol negatif: form bersih (tanpa suntingan lokal) langsung diperbarui tanpa banner
  const cleanHarness = renderInDom(
    React.createElement(StoreProvider, null, React.createElement(Host)),
    {
      [STORAGE_KEY]: JSON.stringify({
        profile: SAMPLE_PROFILE_FOR_TEST,
        profileConfigured: true,
      }),
    }
  );
  try {
    const noteInput = cleanHarness.rootEl.querySelector('#custom-platform-note') as HTMLInputElement;
    act(() => {
      findButton(cleanHarness.rootEl, 'Trigger External Profile').click();
    });
    assert.equal(noteInput.value, 'Catatan Eksternal V2');
    assert.equal(
      cleanHarness.rootEl.textContent?.includes(
        'Profil berubah dari luar. Muat versi baru atau pertahankan suntingan Anda'
      ),
      false
    );
  } finally {
    cleanHarness.cleanup();
  }
});

test('W-07 DOM: radiogroup pada SetupChannel dan StyleReferenceAnalyzerForm memiliki aria-checked, roving tabIndex, dan navigasi ArrowLeft/ArrowRight', () => {
  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          'div',
          null,
          React.createElement(SetupChannel),
          React.createElement(StyleReferenceAnalyzerForm, { initialType: 'description' })
        )
      )
    ),
    {
      [STORAGE_KEY]: JSON.stringify({
        profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_long' },
        profileConfigured: true,
      }),
    }
  );

  try {
    const radiogroups = Array.from(harness.rootEl.querySelectorAll('[role="radiogroup"]'));
    assert.equal(radiogroups.length, 4, 'Harus ada 4 radiogroup (Platform, Mode Konten, Gaya Visual, Sumber Referensi)');

    for (const rg of radiogroups) {
      const labelId = rg.getAttribute('aria-labelledby');
      assert.ok(labelId && harness.dom.window.document.getElementById(labelId), 'aria-labelledby harus menunjuk elemen valid');
      const radios = Array.from(rg.querySelectorAll('[role="radio"]')) as HTMLButtonElement[];
      assert.ok(radios.length >= 2);
      const tabZeroRadios = radios.filter((r) => r.tabIndex === 0);
      assert.equal(tabZeroRadios.length, 1, 'Tepat satu radio pada radiogroup harus memiliki tabIndex 0');
      const checkedRadios = radios.filter((r) => r.getAttribute('aria-checked') === 'true');
      assert.equal(checkedRadios.length, 1, 'Tepat satu radio harus memiliki aria-checked=true');
    }

    // Uji navigasi panah kanan/kiri pada Platform Utama Channel (radiogroups[0])
    const platformRadios = Array.from(
      radiogroups[0].querySelectorAll('[role="radio"]')
    ) as HTMLButtonElement[];
    assert.equal(platformRadios[0].getAttribute('aria-checked'), 'true');
    assert.equal(platformRadios[0].tabIndex, 0);

    act(() => {
      platformRadios[0].focus();
      platformRadios[0].dispatchEvent(
        new harness.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
      );
    });
    assert.equal(platformRadios[0].getAttribute('aria-checked'), 'false');
    assert.equal(platformRadios[0].tabIndex, -1);
    assert.equal(platformRadios[1].getAttribute('aria-checked'), 'true');
    assert.equal(platformRadios[1].tabIndex, 0);
    assert.equal(harness.dom.window.document.activeElement, platformRadios[1]);

    // Kontrol negatif: ArrowLeft kembali ke pilihan pertama dan memindahkan fokus
    act(() => {
      platformRadios[1].dispatchEvent(
        new harness.dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
      );
    });
    assert.equal(platformRadios[0].getAttribute('aria-checked'), 'true');
    assert.equal(harness.dom.window.document.activeElement, platformRadios[0]);

    // Uji navigasi panah pada Sumber Referensi (radiogroups[3])
    const refRadios = Array.from(
      radiogroups[3].querySelectorAll('[role="radio"]')
    ) as HTMLButtonElement[];
    assert.equal(refRadios[0].getAttribute('aria-checked'), 'true');
    act(() => {
      refRadios[0].focus();
      refRadios[0].dispatchEvent(
        new harness.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
      );
    });
    assert.equal(refRadios[1].getAttribute('aria-checked'), 'true');
    assert.equal(refRadios[1].tabIndex, 0);
    assert.equal(harness.dom.window.document.activeElement, refRadios[1]);
  } finally {
    harness.cleanup();
  }
});

test('REQ-NEW-01 s.d. 04: staleKnowledgeCountAtRun, History search unrecorded, Compliance unverifiedPass neutral box, dan OpenRouter compatDegraded', () => {
  const compHarness1 = renderInDom(
    React.createElement(ComplianceView, {
      data: { verdict: 'pass', issues: [], notes: 'Ok' },
      searchUsed: true,
      groundedSourceCount: 3,
      staleKnowledgeCount: undefined,
    })
  );
  try {
    assert.ok(compHarness1.rootEl.textContent?.includes('Blok pengetahuan usang: tidak diketahui'));
  } finally {
    compHarness1.cleanup();
  }

  const compHarness2 = renderInDom(
    React.createElement(ComplianceView, {
      data: { verdict: 'pass', issues: [], notes: 'Ok' },
      searchUsed: false,
      groundedSourceCount: 0,
      staleKnowledgeCount: 0,
    })
  );
  try {
    assert.ok(compHarness2.rootEl.textContent?.includes('Tidak ada temuan pada pemeriksaan heuristik ini'));
    assert.equal(compHarness2.rootEl.textContent?.includes('Tidak ada pelanggaran atau catatan revisi'), false);
  } finally {
    compHarness2.cleanup();
  }

  const unrecordedEntry: HistoryEntry = {
    id: 'unrec_1',
    createdAt: '2026-11-30T00:00:00.000Z',
    input: { topic: 'Test Topic', targetPlatform: 'youtube_shorts', includeResearch: false },
    run: {
      id: 'r1',
      input: { topic: 'Test Topic', targetPlatform: 'youtube_shorts', includeResearch: false },
      round: 0,
      complianceRounds: [],
      status: 'completed',
      steps: {
        researcher: {
          status: 'done',
          result: {
            agentId: 'researcher',
            output: {},
            model: 'gemini-4-hydrogen',
            isMock: false,
            searchUsed: undefined,
            latencyMs: 100,
          },
        },
        scriptwriter: { status: 'done' },
        visual: { status: 'done' },
        packaging: { status: 'done' },
        compliance: { status: 'done' },
        orchestrator: { status: 'done' },
      },
    },
    selection: { titleIndex: 0, hookIndex: 0 },
    profileSnapshot: {
      contentMode: 'faceless',
      niche: 'Misteri',
      sensitiveNiche: false,
      audience: { ageRange: '18-24', interests: ['test'], level: 'Pemula' },
      language: 'Indonesia',
      tone: 'Dramatis',
      platform: 'youtube_shorts',
      postingFrequency: 'Harian',
      targetDuration: '5-10 menit',
      voiceType: 'TTS',
      visualStyle: { mode: 'template' },
    },
  };

  const histHarness = renderInDom(
    React.createElement(HistoryPanel, {
      entries: [unrecordedEntry],
      onOpenEntry: () => {},
      onDuplicateEntry: () => {},
    })
  );
  try {
    assert.ok(histHarness.rootEl.textContent?.includes('Data pencarian tidak tercatat'));
    assert.equal(histHarness.rootEl.textContent?.includes('Tanpa pencarian'), false);
  } finally {
    histHarness.cleanup();
  }

  const agentOutHarness = renderInDom(
    React.createElement(AgentOutput, {
      result: {
        agentId: 'researcher',
        output: { overview: 'test', points: ['a'] },
        model: 'openrouter/gpt-4o',
        providerId: 'openrouter',
        isMock: false,
        searchUsed: true,
        groundedSourceCount: 1,
        latencyMs: 200,
        compatDegraded: ['response_format', 'reasoning'],
      },
      mode: 'default',
    })
  );
  try {
    assert.ok(agentOutHarness.rootEl.textContent?.includes('Parameter dibuang: response_format, reasoning'));
  } finally {
    agentOutHarness.cleanup();
  }
});



