import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { FIXTURES } from '../../server/providers/mockFixtures';
import { SAMPLE_PROFILE_FOR_TEST } from '../../shared/agentInputs';
import type { VisualOutput } from '../../shared/agentSchemas';
import App from '../App';
import { DEFAULT_KNOWLEDGE } from '../knowledge/blocks';
import { AgentTaskProvider } from '../state/agentTaskContext';
import { createDefaultModelConfigs } from '../state/defaults';
import { PipelineProvider } from '../state/pipelineContext';
import { STORAGE_KEY, clearLocalData } from '../state/persistence';
import { ACTORS_STORAGE_KEY } from '../state/actors';
import { StoreProvider } from '../state/store';
import { clearTimelineState, addClip, createEmptyEdl, loadTimelineState, saveTimelineState, TIMELINE_STORAGE_KEY, upsertEdlInTimelineState } from '../state/timelineEngine';
import { clearProviderStatusCacheForTests, setCachedProviderStatus } from '../state/modelPolicyGuard';
import { saveAsset, listAssetsForProject } from '../state/assetManager';
import { buildMockProductionPlan, type ActorProfile, type ProductionScriptSource } from '../../shared/production';
import {
  KEYFRAME_ASSET_PROJECT_ID,
  keyframeAssetClipId,
} from '../../shared/keyframeRequest';
import { resolveTargetRenderDimensions, EdlProjectSchema } from '../../shared/edl';
import { runRenderedVideoQc, validateRenderedOutput } from '../../shared/renderQc';
import type { RenderRunnerFn } from '../render/ffmpegRenderer';
import { AppShell } from './components/AppShell';
import { ModelSettings } from './pages/ModelSettings';
import { RakitVideo } from './pages/RakitVideo';
import { VideoStudio, SELECTED_ACTORS_STORAGE_KEY } from './pages/VideoStudio';

async function waitForCondition(
  checkFn: () => boolean,
  timeoutMs = 5000,
  intervalMs = 30,
  message = 'Condition timeout'
): Promise<void> {
  const start = Date.now();
  while (!checkFn()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timeout (${timeoutMs}ms): ${message}`);
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, intervalMs));
    });
  }
}

const GLOBAL_KEYS = [
  'window',
  'document',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLCanvasElement',
  'HTMLImageElement',
  'Image',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'getComputedStyle',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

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
) {
  assert.ok(createRootImpl, 'react-dom/client createRoot harus siap');
  const g = globalThis as unknown as Record<string, unknown>;
  const prevGlobals: Record<string, unknown> = {};
  for (const key of GLOBAL_KEYS) {
    prevGlobals[key] = g[key];
  }

  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/',
  });

  // Stub minimal 2D canvas context pada JSDOM
  const proto = dom.window.HTMLCanvasElement.prototype as unknown as {
    getContext: (type: string) => unknown;
  };
  proto.getContext = () => ({
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'center',
    filter: 'none',
    save: () => {},
    restore: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    fillText: () => {},
    strokeText: () => {},
    drawImage: () => {},
    measureText: (txt: string) => ({ width: txt.length * 7 }),
  });

  for (const [k, v] of Object.entries(seedStorage)) {
    dom.window.localStorage.setItem(k, v);
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.HTMLCanvasElement = dom.window.HTMLCanvasElement;
  g.HTMLImageElement = dom.window.HTMLImageElement;
  g.Image = dom.window.Image;
  g.Event = dom.window.Event;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 16) as unknown as number;
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const rootEl = dom.window.document.getElementById('root')!;
  const root = createRootImpl(rootEl);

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
      dom.window.close();
      for (const key of GLOBAL_KEYS) {
        if (prevGlobals[key] === undefined) delete g[key];
        else g[key] = prevGlobals[key];
      }
    },
  };
}

function setFormControlValue(el: HTMLInputElement | HTMLSelectElement, val: string) {
  const win = el.ownerDocument.defaultView!;
  const proto =
    el.tagName === 'SELECT'
      ? win.HTMLSelectElement.prototype
      : win.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(el, val);
  el.dispatchEvent(new win.Event('input', { bubbles: true }));
  el.dispatchEvent(new win.Event('change', { bubbles: true }));
}

test('RakitVideo terintegrasi di AppShell, menampilkan modelConfigs + Pengetahuan, mengimpor EDL, mengedit timeline, tanpa tombol Render palsu', () => {
  clearTimelineState();
  const customModels = createDefaultModelConfigs().map((cfg) =>
    cfg.agentId === 'visual'
      ? { ...cfg, providerId: 'openrouter' as const, model: 'qwen/custom-visual-test:free' }
      : cfg
  );

  const historyEntry = {
    id: 'run_ui_1',
    createdAt: '2026-11-30T09:00:00.000Z',
    input: {
      topic: 'Rahasia Efisiensi Panel Surya',
      targetPlatform: 'youtube_shorts' as const,
      includeResearch: false,
    },
    run: {
      id: 'run_ui_1',
      input: {
        topic: 'Rahasia Efisiensi Panel Surya',
        targetPlatform: 'youtube_shorts' as const,
        includeResearch: false,
      },
      round: 0 as const,
      complianceRounds: [],
      status: 'completed' as const,
      steps: {
        researcher: { status: 'skipped' as const },
        scriptwriter: {
          status: 'done' as const,
          result: {
            agentId: 'scriptwriter' as const,
            providerId: 'gemini' as const,
            model: 'gemini-custom-script-check',
            latencyMs: 100,
            output: FIXTURES.scriptwriter,
          },
        },
        visual: {
          status: 'done' as const,
          result: {
            agentId: 'visual' as const,
            providerId: 'openrouter' as const,
            model: 'qwen/custom-visual-test:free',
            latencyMs: 120,
            output: FIXTURES.visual,
          },
        },
        packaging: {
          status: 'done' as const,
          result: {
            agentId: 'packaging' as const,
            providerId: 'mock' as const,
            model: 'mock-sim-v1',
            latencyMs: 10,
            output: FIXTURES.packaging,
          },
        },
        compliance: { status: 'done' as const },
        orchestrator: { status: 'done' as const },
      },
    },
    selection: { titleIndex: 0, hookIndex: 0 },
    profileSnapshot: {
      ...SAMPLE_PROFILE_FOR_TEST,
      platform: 'youtube_shorts' as const,
    },
  };

  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: customModels,
    knowledge: DEFAULT_KNOWLEDGE,
    history: [historyEntry],
    activeRun: null,
    changesSinceExport: 0,
  };

  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(AppShell, null, React.createElement(RakitVideo))
        )
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persisted) }
  );

  try {
    const text = harness.rootEl.textContent ?? '';
    // Menu sidebar memuat Rakit Video
    assert.ok(text.includes('Rakit Video'), 'Sidebar harus menampilkan menu Rakit Video');
    // Menampilkan status EDL/Export belum tersedia sebelum render & tidak melakukan render otomatis
    assert.ok(text.includes('belum tersedia'));
    const initialButtons = Array.from(harness.rootEl.querySelectorAll('button')).map(
      (b) => b.textContent?.trim() ?? ''
    );
    assert.equal(
      initialButtons.some((btnLabel) => btnLabel.includes('Unduh Video (.mp4)')),
      false,
      'Tombol Unduh Video (.mp4) belum muncul sebelum proyek EDL dibuat'
    );

    // Menampilkan model terpakai dari Pengaturan Model dan blok Pengetahuan
    assert.ok(text.includes('qwen/custom-visual-test:free'));
    assert.ok(text.includes('Sinyal & Pembaruan YouTube Shorts'));

    // Klik "Impor Paket ke EDL"
    const importBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    );
    assert.ok(importBtn, 'Tombol Impor Paket ke EDL harus tersedia');
    act(() => {
      importBtn.click();
    });

    const visualFixture = FIXTURES.visual as VisualOutput;
    const afterImportText = harness.rootEl.textContent ?? '';
    assert.ok(afterImportText.includes(visualFixture.shotList[0].assetSource));
    assert.ok(afterImportText.includes(visualFixture.voiceDirection));
    assert.ok(afterImportText.includes('Aset media belum tersedia'));
    assert.ok(harness.rootEl.querySelector('canvas'), 'Harus merender <canvas> preview');
    assert.ok(harness.rootEl.querySelector('video'), 'Harus merender elemen <video> preview');

    // Tambah klip musik via form Tambah Klip
    const trackSelect = harness.dom.window.document.getElementById(
      'new-clip-track'
    ) as HTMLSelectElement;
    const labelInput = harness.dom.window.document.getElementById(
      'new-clip-label'
    ) as HTMLInputElement;
    const assetInput = harness.dom.window.document.getElementById(
      'new-clip-assetsource'
    ) as HTMLInputElement;
    const addBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tambah Klip')
    );
    assert.ok(trackSelect && labelInput && assetInput && addBtn);

    act(() => {
      setFormControlValue(trackSelect, 'music');
      setFormControlValue(labelInput, 'Musik Latar Uji');
      setFormControlValue(assetInput, 'Track ambient lo-fi');
    });
    act(() => {
      addBtn.click();
    });

    assert.ok(
      (harness.rootEl.textContent ?? '').includes('Musik Latar Uji'),
      'Klip musik baru harus tampil di timeline'
    );

    // Pastikan seluruh kontrol form punya label aksesibel
    const controls = Array.from(
      harness.rootEl.querySelectorAll('input, select, textarea')
    ) as HTMLElement[];
    for (const ctrl of controls) {
      const id = ctrl.getAttribute('id');
      const ariaLabel = ctrl.getAttribute('aria-label');
      const hasLabel = Boolean(
        ariaLabel || (id && harness.dom.window.document.querySelector(`label[for="${id}"]`))
      );
      assert.equal(hasLabel, true, `Kontrol form ${ctrl.tagName}#${id ?? ''} wajib berlabel`);
    }
  } finally {
    harness.cleanup();
    clearTimelineState();
  }
});

test('App terbuka langsung ke antarmuka utama tanpa AccessGate', async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevFetch = g.fetch;
  g.fetch = async () =>
    new Response(
      JSON.stringify({
        providers: [],
        dailyCallsUsed: 0,
        dailyCallCap: 300,
        nousOAuthEnabled: false,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  const harness = renderInDom(React.createElement(App));
  try {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    const gate = harness.rootEl.querySelector('[data-testid="access-gate"]');
    assert.equal(gate, null, 'AccessGate tidak boleh muncul karena sudah dihapus');
    assert.ok(harness.rootEl.querySelector('main'), 'Antarmuka utama harus langsung tampil');
    assert.equal(harness.rootEl.textContent?.includes('Masukkan kode akses studio'), false);
  } finally {
    harness.cleanup();
    g.fetch = prevFetch;
  }
});

function createMockIndexedDb(): IDBFactory {
  const storeData = new Map<string, Record<string, unknown>>();

  const makeReq = <T,>(run: () => T): IDBRequest<T> => {
    const req: {
      result: unknown;
      error: DOMException | null;
      onsuccess: ((ev: Event) => void) | null;
      onerror: ((ev: Event) => void) | null;
      onupgradeneeded?: ((ev: IDBVersionChangeEvent) => void) | null;
    } = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    setTimeout(() => {
      try {
        req.result = run();
        req.onsuccess?.(new Event('success'));
      } catch (err) {
        req.error = err as DOMException;
        req.onerror?.(new Event('error'));
      }
    }, 0);
    return req as unknown as IDBRequest<T>;
  };

  const dbObj = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => ({ createIndex: () => {} }),
    close: () => {},
    transaction: () => {
      const tx: {
        oncomplete: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
        onabort: ((ev: Event) => void) | null;
        objectStore: () => unknown;
      } = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: () => ({
          put: (record: Record<string, unknown>) => {
            storeData.set(String(record.id), record);
            setTimeout(() => tx.oncomplete?.(new Event('complete')), 0);
          },
          get: (id: string) => makeReq(() => storeData.get(id)),
          delete: (id: string) => {
            storeData.delete(id);
            setTimeout(() => tx.oncomplete?.(new Event('complete')), 0);
          },
          clear: () => {
            storeData.clear();
            setTimeout(() => tx.oncomplete?.(new Event('complete')), 0);
          },
          count: () => makeReq(() => storeData.size),
          getAll: () => makeReq(() => Array.from(storeData.values())),
          index: () => ({
            getAll: (projectId: string) =>
              makeReq(() =>
                Array.from(storeData.values()).filter((row) => row.projectId === projectId)
              ),
          }),
        }),
      };
      return tx as unknown as IDBTransaction;
    },
  };

  return {
    open: () => {
      const req: {
        result: unknown;
        error: DOMException | null;
        onsuccess: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
        onupgradeneeded: ((ev: IDBVersionChangeEvent) => void) | null;
      } = {
        result: dbObj,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };
      setTimeout(() => {
        req.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent);
        req.onsuccess?.(new Event('success'));
      }, 0);
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

test('RakitVideo Tahap 2: kontrol motion/warna/teks/audio, impor TTS OpenRouter (mock), error jujur TTS, dan unduh subtitle SRT/ASS', async () => {
  clearTimelineState();
  const g = globalThis as unknown as Record<string, unknown>;
  const prevIndexedDb = g.indexedDB;
  const prevFetch = g.fetch;
  const prevCreateObjectUrl = URL.createObjectURL;
  const prevRevokeObjectUrl = URL.revokeObjectURL;

  const mockIdb = createMockIndexedDb();
  g.indexedDB = mockIdb;
  let objectUrlSeq = 0;
  URL.createObjectURL = () => `blob:mock-${++objectUrlSeq}`;
  URL.revokeObjectURL = () => {};

  const historyEntry = {
    id: 'run_t2_ui',
    createdAt: '2026-11-30T11:00:00.000Z',
    input: {
      topic: 'Energi Surya Generasi Baru',
      targetPlatform: 'youtube_shorts' as const,
      includeResearch: false,
    },
    run: {
      id: 'run_t2_ui',
      input: {
        topic: 'Energi Surya Generasi Baru',
        targetPlatform: 'youtube_shorts' as const,
        includeResearch: false,
      },
      round: 0 as const,
      complianceRounds: [],
      status: 'completed' as const,
      steps: {
        researcher: { status: 'skipped' as const },
        scriptwriter: {
          status: 'done' as const,
          result: {
            agentId: 'scriptwriter' as const,
            providerId: 'mock' as const,
            model: 'mock-sim-v1',
            latencyMs: 50,
            output: FIXTURES.scriptwriter,
          },
        },
        visual: {
          status: 'done' as const,
          result: {
            agentId: 'visual' as const,
            providerId: 'mock' as const,
            model: 'mock-sim-v1',
            latencyMs: 50,
            output: FIXTURES.visual,
          },
        },
        packaging: {
          status: 'done' as const,
          result: {
            agentId: 'packaging' as const,
            providerId: 'mock' as const,
            model: 'mock-sim-v1',
            latencyMs: 10,
            output: FIXTURES.packaging,
          },
        },
        compliance: { status: 'done' as const },
        orchestrator: { status: 'done' as const },
      },
    },
    selection: { titleIndex: 0, hookIndex: 0 },
    profileSnapshot: {
      ...SAMPLE_PROFILE_FOR_TEST,
      platform: 'youtube_shorts' as const,
    },
  };

  // Uji 1: Model TTS masih kosong -> harus gagal jujur saat klik Buat Suara TTS
  const persistedNoTts = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    ttsConfig: {
      providerId: 'openrouter',
      model: '',
      voice: 'alloy',
      format: 'mp3',
    },
    knowledge: DEFAULT_KNOWLEDGE,
    history: [historyEntry],
    activeRun: null,
    changesSinceExport: 0,
  };

  let harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(AppShell, null, React.createElement(RakitVideo))
        )
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persistedNoTts) }
  );

  try {
    const importBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    );
    assert.ok(importBtn);
    act(() => {
      importBtn.click();
    });

    const ttsBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Buat Suara TTS')
    );
    assert.ok(ttsBtn);
    await act(async () => {
      ttsBtn.click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.ok(
      (harness.rootEl.textContent ?? '').includes('Model TTS OpenRouter belum diatur'),
      'Harus menampilkan error jujur saat model TTS belum dikonfigurasi'
    );
  } finally {
    harness.cleanup();
    clearTimelineState();
  }

  // Uji 2: Model TTS disetel di Pengaturan Model, parameter Tahap 2, mock TTS sukses + IndexedDB + Subtitle SRT/ASS
  let ttsShouldFail = false;
  g.fetch = async (url: string | URL | Request) => {
    if (String(url).includes('/api/tts/generate')) {
      if (ttsShouldFail) {
        return new Response(
          JSON.stringify({ error: { code: 'provider_error', message: 'Upstream OpenRouter TTS 502' } }),
          { status: 502, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          providerId: 'openrouter',
          model: 'openai/gpt-4o-mini-tts',
          voice: 'nova',
          format: 'mp3',
          mimeType: 'audio/mpeg',
          audioBase64: Buffer.from([0x49, 0x44, 0x33, 0x04, 0x01, 0x02]).toString('base64'),
          latencyMs: 42,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: { code: 'invalid_request', message: '404' } }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const persistedWithTts = {
    ...persistedNoTts,
    ttsConfig: {
      providerId: 'openrouter',
      model: 'openai/gpt-4o-mini-tts',
      voice: 'nova',
      format: 'mp3',
    },
  };

  harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(AppShell, null, React.createElement(RakitVideo))
        )
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persistedWithTts) }
  );

  try {
    const doc = harness.dom.window.document;
    assert.ok((harness.rootEl.textContent ?? '').includes('openai/gpt-4o-mini-tts'));

    const importBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    )!;
    act(() => {
      importBtn.click();
    });

    // Mixer track audio musik
    const musicVol = doc.getElementById('track-vol-music') as HTMLInputElement;
    assert.ok(musicVol);
    act(() => {
      setFormControlValue(musicVol, '0.6');
    });

    // Pilih klip visual untuk menguji kontrol Motion & Grading Warna
    const shotClipBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Shot #1:')
    );
    assert.ok(shotClipBtn);
    act(() => {
      shotClipBtn.click();
    });
    const motionSelect = doc.getElementById('edit-clip-motion') as HTMLSelectElement;
    const colorPresetSelect = doc.getElementById('edit-clip-color-preset') as HTMLSelectElement;
    assert.ok(motionSelect && colorPresetSelect, 'Kontrol Motion & Grading Warna harus tampil untuk klip visual');
    act(() => {
      setFormControlValue(motionSelect, 'zoom_in');
      setFormControlValue(colorPresetSelect, 'warm');
    });

    // Pilih klip text untuk menguji kontrol Gaya Teks
    const textClipBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Teks:')
    );
    assert.ok(textClipBtn);
    act(() => {
      textClipBtn.click();
    });
    const fontSizeInput = doc.getElementById('edit-text-fontsize') as HTMLInputElement;
    assert.ok(fontSizeInput, 'Kontrol ukuran font Gaya Teks harus tampil untuk klip text');
    act(() => {
      setFormControlValue(fontSizeInput, '24');
    });

    // Subtitle SRT & ASS tampil dan tombol unduh tersedia
    assert.ok((harness.rootEl.textContent ?? '').includes('Subtitle'));
    assert.ok((harness.rootEl.textContent ?? '').includes('00:00:00,000 -->'));
    const assTabBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Pratinjau ASS')
    )!;
    act(() => {
      assTabBtn.click();
    });
    assert.ok((harness.rootEl.textContent ?? '').includes('Dialogue: 0,0:00:00.00,'));

    // Unduh SRT tidak crash
    const downloadSrtBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Unduh Subtitle (.srt)')
    )!;
    assert.ok(downloadSrtBtn && !downloadSrtBtn.disabled);
    act(() => {
      downloadSrtBtn.click();
    });

    // Uji tampilan Estimasi Timestamp per Kalimat & sinkron visual terikat kalimat
    assert.ok((harness.rootEl.textContent ?? '').includes('Estimasi Timestamp per Kalimat'));
    assert.ok((harness.rootEl.textContent ?? '').includes('proporsional karakter, bukan pengukuran TTS'));
    assert.ok((harness.rootEl.textContent ?? '').includes('Sinkron visual terikat kalimat #'));

    // Uji panel Katalog Musik YouTube Audio Library & tambah klip musik rotasi berlisensi
    assert.ok((harness.rootEl.textContent ?? '').includes('Katalog Musik YouTube Audio Library'));
    assert.ok((harness.rootEl.textContent ?? '').includes('Klip musik EDL: belum tersedia'));
    const addLicensedMusicBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Pasang Musik (Rotasi)')
    )!;
    assert.ok(addLicensedMusicBtn, 'Tombol Pasang Musik (Rotasi) harus tersedia');
    act(() => {
      addLicensedMusicBtn.click();
    });
    assert.ok(
      (harness.rootEl.textContent ?? '').includes('File audio musik: belum tersedia'),
      'Status file audio musik belum tersedia harus tampil jujur sebelum file diunggah manual'
    );

    // Uji TTS sukses + mock AudioContext decodeAudioData mengukur durasi asli -> tersimpan di IndexedDB & terpasang ke <audio>
    (harness.dom.window as unknown as { AudioContext?: unknown }).AudioContext = class {
      async decodeAudioData() {
        return { duration: 9.0 };
      }
      async close() {}
    };
    const ttsBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Buat Suara TTS')
    )!;
    act(() => {
      ttsBtn.click();
    });
    await waitForCondition(
      () => (harness.rootEl.textContent ?? '').includes('Suara narasi TTS berhasil dibuat'),
      5000,
      30,
      'Waiting for TTS success banner in Stage 2'
    );
    assert.ok(
      (harness.rootEl.textContent ?? '').includes('Suara narasi TTS berhasil dibuat'),
      'Status sukses TTS harus tampil saat endpoint berhasil'
    );
    assert.ok(
      (harness.rootEl.textContent ?? '').includes('Durasi audio terukur: 9.00s'),
      'Durasi audio hasil decodeAudioData harus ditampilkan beserta label estimasi'
    );
    const audioEl = harness.rootEl.querySelector('audio');
    assert.ok(audioEl && audioEl.getAttribute('src')?.startsWith('blob:mock-'));

    // Uji TTS gagal -> error jujur
    ttsShouldFail = true;
    await act(async () => {
      ttsBtn.click();
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.ok(
      (harness.rootEl.textContent ?? '').includes('Upstream OpenRouter TTS 502'),
      'Harus menampilkan pesan error jujur saat server TTS gagal'
    );

    // Pastikan semua kontrol form Tahap 2 tetap berlabel aksesibel
    const controls = Array.from(
      harness.rootEl.querySelectorAll('input, select, textarea')
    ) as HTMLElement[];
    for (const ctrl of controls) {
      const id = ctrl.getAttribute('id');
      const ariaLabel = ctrl.getAttribute('aria-label');
      const hasLabel = Boolean(
        ariaLabel || (id && doc.querySelector(`label[for="${id}"]`))
      );
      assert.equal(hasLabel, true, `Kontrol form ${ctrl.tagName}#${id ?? ''} wajib berlabel`);
    }
  } finally {
    harness.cleanup();
    clearTimelineState();
    if (prevIndexedDb === undefined) delete g.indexedDB;
    else g.indexedDB = prevIndexedDb;
    g.fetch = prevFetch;
    URL.createObjectURL = prevCreateObjectUrl;
    URL.revokeObjectURL = prevRevokeObjectUrl;
  }
});


function openNarasiTask(rootEl: HTMLElement): void {
  // Dua layar: masuk layar Model dulu bila masih di layar Koneksi.
  const modelTab = Array.from(rootEl.querySelectorAll('button')).find(
    (b) => (b.textContent ?? '').trim() === 'Model'
  ) as HTMLButtonElement | undefined;
  if (modelTab && modelTab.getAttribute('aria-selected') !== 'true') {
    act(() => { modelTab.click(); });
  }
  const btn = Array.from(rootEl.querySelectorAll('button')).find((b) =>
    (b.getAttribute('aria-label') ?? '') === 'Buka pengaturan Narasi'
  ) as HTMLButtonElement;
  assert.ok(btn, 'Baris tugas Narasi harus ada');
  act(() => { btn.click(); });
}

/** Chip provider aktif (pengganti dropdown): tombol aria-pressed di panel tugas. */
function providerChipGroup(rootEl: HTMLElement): HTMLElement {
  const group = Array.from(rootEl.querySelectorAll('[role="group"]')).find((g) =>
    (g.getAttribute('aria-label') ?? '').startsWith('Provider')
  ) as HTMLElement;
  assert.ok(group, 'Grup chip provider harus ada di panel tugas');
  return group;
}
function activeProviderChip(rootEl: HTMLElement): string {
  const chip = Array.from(providerChipGroup(rootEl).querySelectorAll('button')).find(
    (b) => b.getAttribute('aria-pressed') === 'true'
  );
  return (chip?.textContent ?? '').trim();
}
function clickProviderChip(rootEl: HTMLElement, labelPrefix: string): void {
  const chip = Array.from(providerChipGroup(rootEl).querySelectorAll('button')).find((b) =>
    (b.textContent ?? '').trim().startsWith(labelPrefix)
  ) as HTMLButtonElement;
  assert.ok(chip, `Chip provider ${labelPrefix} harus ada`);
  act(() => { chip.click(); });
}

test('ModelSettings layar Narasi: provider ElevenLabs/Mock, tanpa OpenRouter', async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevFetch = g.fetch;
  g.fetch = async (url: string | URL | Request) => {
    if (String(url).includes('/api/providers/status')) {
      return new Response(
        JSON.stringify({
          providers: [
            {
              id: 'openrouter',
              name: 'OpenRouter',
              keyDetected: true,
              available: true,
              tested: false,
              statusNote: 'Aktif',
              capabilities: {
                jsonSchema: true,
                jsonObject: true,
                search: true,
                video: false,
                image: true,
              },
            },
          ],
          dailyCallsUsed: 0,
          dailyCallCap: 300,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        providerId: 'openrouter',
        fetchedAt: '2026-11-30T11:00:00.000Z',
        models: [
          {
            id: 'openai/gpt-4o-mini-tts',
            isFree: false,
            outputModalities: ['audio'],
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const harness = renderInDom(
    React.createElement(StoreProvider, null, React.createElement(ModelSettings))
  );

  try {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    openNarasiTask(harness.rootEl);
    const ttsModelInput = harness.dom.window.document.getElementById(
      'ms-tts-model'
    ) as HTMLInputElement;
    assert.ok(ttsModelInput, 'Input model TTS harus tersedia di ModelSettings');
    assert.equal(ttsModelInput.value, 'eleven_v4', 'Default narasi ElevenLabs eleven_v4');
    act(() => {
      setFormControlValue(ttsModelInput, 'eleven_v3');
    });
    assert.equal(ttsModelInput.value, 'eleven_v3');
  } finally {
    harness.cleanup();
    g.fetch = prevFetch;
  }
});

function createTahap3HistoryEntry() {
  return {
    id: 'run_t3_ui',
    createdAt: '2026-11-30T12:00:00.000Z',
    input: {
      topic: 'Teknologi Hidrogen Hijau',
      targetPlatform: 'youtube_shorts' as const,
      includeResearch: false,
    },
    run: {
      id: 'run_t3_ui',
      input: {
        topic: 'Teknologi Hidrogen Hijau',
        targetPlatform: 'youtube_shorts' as const,
        includeResearch: false,
      },
      round: 0 as const,
      complianceRounds: [],
      status: 'completed' as const,
      steps: {
        researcher: { status: 'skipped' as const },
        scriptwriter: {
          status: 'done' as const,
          result: {
            agentId: 'scriptwriter' as const,
            providerId: 'mock' as const,
            model: 'mock-sim-v1',
            latencyMs: 25,
            output: FIXTURES.scriptwriter,
          },
        },
        visual: {
          status: 'done' as const,
          result: {
            agentId: 'visual' as const,
            providerId: 'mock' as const,
            model: 'mock-sim-v1',
            latencyMs: 25,
            output: FIXTURES.visual,
          },
        },
        packaging: {
          status: 'done' as const,
          result: {
            agentId: 'packaging' as const,
            providerId: 'mock' as const,
            model: 'mock-sim-v1',
            latencyMs: 10,
            output: FIXTURES.packaging,
          },
        },
        compliance: { status: 'done' as const },
        orchestrator: { status: 'done' as const },
      },
    },
    selection: { titleIndex: 0, hookIndex: 0 },
    profileSnapshot: {
      ...SAMPLE_PROFILE_FOR_TEST,
      platform: 'youtube_shorts' as const,
    },
  };
}

test('RakitVideo Tahap 3: render progress -> validasi -> QC PASS -> MP4 preview -> Export & status stale EDL', async () => {
  clearTimelineState();
  const prevCreateObjectUrl = URL.createObjectURL;
  const prevRevokeObjectUrl = URL.revokeObjectURL;
  let objectUrlSeq = 0;
  URL.createObjectURL = () => `blob:mock-t3-${++objectUrlSeq}`;
  URL.revokeObjectURL = () => {};

  let resolvePendingRender: ((val: Awaited<ReturnType<RenderRunnerFn>>) => void) | null = null;
  const mockRunner: RenderRunnerFn = async (params, options) => {
    options?.onProgress?.({ percent: 45, step: 'Mengodekan H.264/AAC (mock)...' });
    return await new Promise((resolve) => {
      resolvePendingRender = resolve;
      setTimeout(() => {
        const target = resolveTargetRenderDimensions(
          params.edl.targetPlatform,
          params.aspectRatio,
          params.tier
        );
        const probe = {
          sizeBytes: 128_400,
          containerFormat: 'mp4',
          durationSec: params.edl.totalDurationSec,
          videoStream: {
            present: true,
            codecName: 'h264',
            width: target.width,
            height: target.height,
            fps: target.fps,
            durationSec: params.edl.totalDurationSec,
          },
          audioStream: {
            present: true,
            codecName: 'aac',
            sampleRate: 44100,
            channels: 2,
            durationSec: params.edl.totalDurationSec,
            meanVolumeDb: -16.5,
            maxVolumeDb: -2.2,
          },
        };
        const validation = validateRenderedOutput(probe, params.edl, target);
        const qcReport = runRenderedVideoQc(probe, params.edl, target);
        resolvePendingRender?.({
          blob: new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], {
            type: 'video/mp4',
          }),
          mimeType: 'video/mp4',
          fileName: `${params.edl.projectId}_1x1_1080p.mp4`,
          target,
          probe,
          validation,
          qcReport,
          logs: [],
        });
      }, 30);
      void resolve;
    });
  };

  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    knowledge: DEFAULT_KNOWLEDGE,
    history: [createTahap3HistoryEntry()],
    activeRun: null,
    changesSinceExport: 0,
  };

  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(RakitVideo, { renderRunner: mockRunner })
        )
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persisted) }
  );

  try {
    const doc = harness.dom.window.document;
    const importBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    )!;
    act(() => {
      importBtn.click();
    });
    const aiLabelBox2 = doc.getElementById('ai-label-confirm-checkbox') as HTMLInputElement;
    const cpBox2 = doc.getElementById('content-policy-confirm-checkbox') as HTMLInputElement;
    if (aiLabelBox2 && cpBox2) {
      act(() => {
        aiLabelBox2.click();
        cpBox2.click();
      });
    }

    // Sebelum render, MP4 belum tersedia di Export Center dan tombol Unduh Video (.mp4) disabled
    const mp4DownloadBefore = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Unduh Video (.mp4)')
    ) as HTMLButtonElement;
    assert.ok(mp4DownloadBefore);
    assert.equal(mp4DownloadBefore.disabled, true);
    assert.ok((harness.rootEl.textContent ?? '').includes('belum tersedia — jalankan Render Video (MP4)'));

    // Pilih format 1:1 + 1080p -> target berubah menjadi 1080x1080
    const aspectSelect = doc.getElementById('render-aspect-ratio') as HTMLSelectElement;
    const tierSelect = doc.getElementById('render-resolution-tier') as HTMLSelectElement;
    act(() => {
      setFormControlValue(aspectSelect, '1:1');
      setFormControlValue(tierSelect, '1080p');
    });
    assert.ok((harness.rootEl.textContent ?? '').includes('1080x1080 · H.264/AAC · 24fps'));

    // Mulai render -> tampil progres jujur & tombol Batalkan Render
    const renderBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Render Video (MP4)')
    )!;
    await act(async () => {
      renderBtn.click();
      await new Promise((r) => setTimeout(r, 30));
    });
    assert.ok(
      (harness.rootEl.textContent ?? '').includes('%') ||
        Array.from(harness.rootEl.querySelectorAll('button')).some((b) =>
          b.textContent?.includes('Batalkan Render')
        )
    );

    // Tunggu render selesai -> validasi lolos, QC PASS, pemutar MP4 tampil, tombol Unduh MP4 aktif
    await act(async () => {
      await new Promise((r) => setTimeout(r, 90));
    });
    const badge = harness.rootEl.querySelector('[data-testid="qc-verdict-badge"]');
    assert.equal(badge?.textContent?.trim(), 'PASS');

    const renderedPlayer = doc.querySelector('video[aria-label="Pemutar hasil render MP4"]');
    assert.ok(renderedPlayer && renderedPlayer.getAttribute('src')?.startsWith('blob:mock-t3-'));

    const mp4DownloadAfter = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Unduh Video (.mp4)')
    ) as HTMLButtonElement;
    // Aset visual EDL impor belum terpasang (slate) -> final diblokir, draft berlabel boleh.
    assert.equal(mp4DownloadAfter.disabled, true);
    assert.ok((harness.rootEl.textContent ?? '').includes('export FINAL diblokir'));
    const draftDownload = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Unduh Draft (.mp4)')
    ) as HTMLButtonElement;
    assert.equal(draftDownload.disabled, false);

    // Export Center: unduh draft MP4 & EDL JSON berjalan tanpa error
    const edlJsonBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Unduh EDL (.json)')
    ) as HTMLButtonElement;
    assert.ok(edlJsonBtn && !edlJsonBtn.disabled);
    act(() => {
      draftDownload.click();
      edlJsonBtn.click();
    });

    // Memuat ulang EDL tersimpan (ganti proyek) setelah render = render basi,
    // final tidak boleh memakai file proyek sebelumnya.
    assert.ok(!(harness.rootEl.textContent ?? '').includes('EDL Berubah Setelah Render Terakhir'));
    const historySelect = doc.getElementById('rakit-history-select') as HTMLSelectElement;
    act(() => {
      setFormControlValue(historySelect, 'run_t3_ui');
    });
    assert.ok((harness.rootEl.textContent ?? '').includes('EDL Berubah Setelah Render Terakhir'));

    // Mengubah mixer EDL setelah render memicu peringatan render stale
    const musicVol = doc.getElementById('track-vol-music') as HTMLInputElement;
    act(() => {
      setFormControlValue(musicVol, '0.45');
    });
    assert.ok((harness.rootEl.textContent ?? '').includes('EDL Berubah Setelah Render Terakhir'));
  } finally {
    harness.cleanup();
    clearTimelineState();
    URL.createObjectURL = prevCreateObjectUrl;
    URL.revokeObjectURL = prevRevokeObjectUrl;
  }
});

test('RakitVideo Tahap 3: output gagal validasi (tanpa audio) QC REJECT, final dinonaktifkan, draft berlabel tetap boleh', async () => {
  clearTimelineState();
  const invalidRunner: RenderRunnerFn = async (params) => {
    const target = resolveTargetRenderDimensions(
      params.edl.targetPlatform,
      params.aspectRatio,
      params.tier
    );
    const badProbe = {
      sizeBytes: 64_000,
      containerFormat: 'mp4',
      durationSec: params.edl.totalDurationSec,
      videoStream: {
        present: true,
        codecName: 'h264',
        width: target.width,
        height: target.height,
        fps: 24,
        durationSec: params.edl.totalDurationSec,
      },
      audioStream: { present: false },
    };
    return {
      blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'video/mp4' }),
      mimeType: 'video/mp4',
      fileName: 'invalid.mp4',
      target,
      probe: badProbe,
      validation: validateRenderedOutput(badProbe, params.edl, target),
      qcReport: runRenderedVideoQc(badProbe, params.edl, target),
      logs: [],
    };
  };

  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    knowledge: DEFAULT_KNOWLEDGE,
    history: [createTahap3HistoryEntry()],
    activeRun: null,
    changesSinceExport: 0,
  };

  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(RakitVideo, { renderRunner: invalidRunner })
        )
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persisted) }
  );

  try {
    const doc = harness.dom.window.document;
    const importBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    )!;
    act(() => {
      importBtn.click();
    });
    const aiLabelBox3 = doc.getElementById('ai-label-confirm-checkbox') as HTMLInputElement;
    const cpBox3 = doc.getElementById('content-policy-confirm-checkbox') as HTMLInputElement;
    if (aiLabelBox3 && cpBox3) {
      act(() => {
        aiLabelBox3.click();
        cpBox3.click();
      });
    }

    const renderBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Render Video (MP4)')
    )!;
    await act(async () => {
      renderBtn.click();
      await new Promise((r) => setTimeout(r, 30));
    });

    const text = harness.rootEl.textContent ?? '';
    assert.ok(text.includes('Render ditolak') || text.includes('Validasi file output gagal'));
    assert.ok(text.includes('Audio stream tidak ditemukan'));
    assert.equal(harness.rootEl.querySelector('[data-testid="qc-verdict-badge"]')?.textContent?.trim(), 'REJECT');

    const mp4Btn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Unduh Video (.mp4)')
    ) as HTMLButtonElement;
    assert.equal(mp4Btn.disabled, true);
    const draftBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Unduh Draft (.mp4)')
    ) as HTMLButtonElement;
    assert.equal(draftBtn.disabled, false);
  } finally {
    harness.cleanup();
    clearTimelineState();
  }
});

test('RakitVideo Tahap 3: QC PASS WITH WARNINGS mendukung Auto-Fix temuan dan Batalkan Render membatalkan proses secara jujur', async () => {
  clearTimelineState();
  const prevCreateObjectUrl = URL.createObjectURL;
  const prevRevokeObjectUrl = URL.revokeObjectURL;
  URL.createObjectURL = () => 'blob:mock-warn-1';
  URL.revokeObjectURL = () => {};

  let mode: 'warn' | 'hang_cancel' = 'warn';
  let observedAbort = false;

  const runner: RenderRunnerFn = async (params, options) => {
    if (mode === 'hang_cancel') {
      return await new Promise((_resolve, reject) => {
        options?.onProgress?.({ percent: 25, step: 'Menunggu pembatalan...' });
        options?.signal?.addEventListener('abort', () => {
          observedAbort = true;
          const err = new Error('Proses render video dibatalkan oleh pengguna.');
          err.name = 'RenderCancelledError';
          reject(err);
        });
      });
    }

    const target = resolveTargetRenderDimensions(
      params.edl.targetPlatform,
      params.aspectRatio,
      params.tier
    );
    const probe = {
      sizeBytes: 98_000,
      containerFormat: 'mp4',
      durationSec: params.edl.totalDurationSec,
      videoStream: {
        present: true,
        codecName: 'h264',
        width: target.width,
        height: target.height,
        fps: 24,
        durationSec: params.edl.totalDurationSec,
      },
      audioStream: {
        present: true,
        codecName: 'aac',
        sampleRate: 44100,
        channels: 2,
        durationSec: params.edl.totalDurationSec,
        meanVolumeDb: -34.5,
        maxVolumeDb: -8.0,
      },
    };
    return {
      blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'video/mp4' }),
      mimeType: 'video/mp4',
      fileName: 'warn.mp4',
      target,
      probe,
      validation: validateRenderedOutput(probe, params.edl, target),
      qcReport: runRenderedVideoQc(probe, params.edl, target),
      logs: [],
    };
  };

  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    knowledge: DEFAULT_KNOWLEDGE,
    history: [createTahap3HistoryEntry()],
    activeRun: null,
    changesSinceExport: 0,
  };

  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(RakitVideo, { renderRunner: runner })
        )
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persisted) }
  );

  try {
    const doc = harness.dom.window.document;
    const importBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    )!;
    act(() => {
      importBtn.click();
    });
    const aiLabelBox4 = doc.getElementById('ai-label-confirm-checkbox') as HTMLInputElement;
    const cpBox4 = doc.getElementById('content-policy-confirm-checkbox') as HTMLInputElement;
    if (aiLabelBox4 && cpBox4) {
      act(() => {
        aiLabelBox4.click();
        cpBox4.click();
      });
    }

    // 1. Render menghasilkan PASS WITH WARNINGS (audio mean -34.5 dB -> autoFixable)
    const renderBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Render Video (MP4)')
    )!;
    await act(async () => {
      renderBtn.click();
      await new Promise((r) => setTimeout(r, 30));
    });

    assert.equal(
      harness.rootEl.querySelector('[data-testid="qc-verdict-badge"]')?.textContent?.trim(),
      'PASS WITH WARNINGS'
    );
    assert.ok((harness.rootEl.textContent ?? '').includes('Bisa Auto-Fix'));
    assert.ok((harness.rootEl.textContent ?? '').includes('@00:00.0'));

    const autoFixBtn = Array.from(harness.rootEl.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Auto-Fix'
    );
    assert.ok(autoFixBtn, 'Tombol Auto-Fix harus muncul pada temuan autoFixable');
    act(() => {
      autoFixBtn.click();
    });
    assert.ok((harness.rootEl.textContent ?? '').includes('diterapkan ke EDL'));

    // 2. Uji pembatalan render
    mode = 'hang_cancel';
    const reRenderBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Render Video (MP4)')
    )!;
    await act(async () => {
      reRenderBtn.click();
      await new Promise((r) => setTimeout(r, 15));
    });

    const cancelBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Batalkan Render')
    )!;
    assert.ok(cancelBtn);
    await act(async () => {
      cancelBtn.click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(observedAbort, true);
    assert.ok((harness.rootEl.textContent ?? '').includes('Render dibatalkan oleh pengguna'));
  } finally {
    harness.cleanup();
    clearTimelineState();
    URL.createObjectURL = prevCreateObjectUrl;
    URL.revokeObjectURL = prevRevokeObjectUrl;
  }
});

test('Hapus Data (CLEAR_LOCAL_DATA) membersihkan state timeline EDL dan seluruh aset IndexedDB', async () => {
  clearTimelineState();
  const g = globalThis as unknown as Record<string, unknown>;
  const prevIndexedDb = g.indexedDB;
  const mockIdb = createMockIndexedDb();
  g.indexedDB = mockIdb;

  const edl = {
    projectId: 'test_proj_clear',
    title: 'Proyek Uji Clear',
    targetPlatform: 'youtube_shorts' as const,
    totalDurationSec: 10,
    voiceTrack: { direction: 'Test' },
    clips: [{ id: 'c1', track: 'voice' as const, layer: 0, startSec: 0, durationSec: 10, sourceType: 'text' as const, text: 'Hai' }],
    knowledgeRefs: [],
    modelRefs: [],
    updatedAt: new Date().toISOString(),
  };
  upsertEdlInTimelineState(edl);
  await saveAsset({
    projectId: 'test_proj_clear',
    file: new Blob(['fake audio'], { type: 'audio/mp3' }),
    name: 'test.mp3',
    expectedKind: 'audio',
  }, mockIdb);

  assert.equal(loadTimelineState().activeProjectId, 'test_proj_clear');
  const beforeAssets = await listAssetsForProject('test_proj_clear', mockIdb);
  assert.equal(beforeAssets.length, 1);

  clearLocalData();

  assert.equal(loadTimelineState().activeProjectId, null);
  assert.deepEqual(loadTimelineState().projects, {});
  const afterAssets = await listAssetsForProject('test_proj_clear', mockIdb);
  assert.equal(afterAssets.length, 0);

  if (prevIndexedDb === undefined) delete g.indexedDB;
  else g.indexedDB = prevIndexedDb;
  clearTimelineState();
});

test('ModelSettings: provider TTS Mock per tugas, bertahan saat reload, dan kembali ke ElevenLabs memulihkan model lama', async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevFetch = g.fetch;
  g.fetch = async (url: string | URL | Request) => {
    if (String(url).includes('/api/providers/status')) {
      return new Response(
        JSON.stringify({
          providers: [
            {
              id: 'openrouter',
              name: 'OpenRouter',
              keyDetected: true,
              available: true,
              tested: false,
              statusNote: 'Aktif',
              capabilities: {
                jsonSchema: true,
                jsonObject: true,
                search: true,
                video: false,
                image: true,
              },
            },
          ],
          dailyCallsUsed: 0,
          dailyCallCap: 300,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({ ok: true, providerId: 'elevenlabs', model: 'eleven_v3', latencyMs: 1, message: 'OK' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const harness = renderInDom(
    React.createElement(StoreProvider, null, React.createElement(ModelSettings))
  );

  let savedJsonAfterMock = '';
  try {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    openNarasiTask(harness.rootEl);
    const doc = harness.dom.window.document;
    const modelInput = doc.getElementById('ms-tts-model') as HTMLInputElement;
    assert.ok(modelInput);
    assert.ok(
      Array.from(harness.rootEl.querySelectorAll('button')).some((b) =>
        (b.textContent ?? '').trim().startsWith('Mock')
      ),
      'Chip provider Mock (Simulasi) harus tersedia di panel Narasi'
    );

    // 1. User isi model ElevenLabs
    act(() => {
      setFormControlValue(modelInput, 'eleven_v3');
    });
    assert.equal(modelInput.value, 'eleven_v3');

    // 2. Ganti provider Narasi ke Mock langsung di panel tugas (tanpa
    //    borongan) -> TTS jadi 'mock', model lama tetap tersimpan.
    act(() => {
      clickProviderChip(harness.rootEl, 'Mock');
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 600));
    });

    const modelInputAfter = doc.getElementById('ms-tts-model') as HTMLInputElement;
    assert.ok(activeProviderChip(harness.rootEl).startsWith('Mock'));
    assert.equal(modelInputAfter.value, 'eleven_v3');
    savedJsonAfterMock = harness.dom.window.localStorage.getItem(STORAGE_KEY) ?? '';
    assert.ok(savedJsonAfterMock.includes('"providerId":"mock"'));
    assert.ok(savedJsonAfterMock.includes('"model":"eleven_v3"'));
  } finally {
    harness.cleanup();
  }

  // 3. Simulasi reload: tetap mock, lalu kembali ke ElevenLabs -> model lama pulih
  const reloadHarness = renderInDom(
    React.createElement(StoreProvider, null, React.createElement(ModelSettings)),
    { [STORAGE_KEY]: savedJsonAfterMock }
  );

  try {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    openNarasiTask(reloadHarness.rootEl);
    const doc2 = reloadHarness.dom.window.document;

    const modelInput2 = doc2.getElementById('ms-tts-model') as HTMLInputElement;
    assert.ok(activeProviderChip(reloadHarness.rootEl).startsWith('Mock'));
    assert.equal(modelInput2.value, 'eleven_v3');

    act(() => {
      clickProviderChip(reloadHarness.rootEl, 'ElevenLabs');
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    assert.ok(activeProviderChip(reloadHarness.rootEl).startsWith('ElevenLabs'));
    assert.equal(modelInput2.value, 'eleven_v3');
  } finally {
    reloadHarness.cleanup();
    g.fetch = prevFetch;
  }
});

test('RakitVideo: provider TTS mock berhasil membuat semua audio WAV sunyi lokal TANPA memanggil network (fetch 0x), menyimpan ke IndexedDB, dan menandai [SIMULASI MOCK]', async () => {
  clearTimelineState();
  const g = globalThis as unknown as Record<string, unknown>;
  const prevIndexedDb = g.indexedDB;
  const prevFetch = g.fetch;
  const prevCreateObjectUrl = URL.createObjectURL;
  const prevRevokeObjectUrl = URL.revokeObjectURL;

  const mockIdb = createMockIndexedDb();
  g.indexedDB = mockIdb;
  let objectUrlSeq = 0;
  URL.createObjectURL = () => `blob:mock-tts-local-${++objectUrlSeq}`;
  URL.revokeObjectURL = () => {};

  let fetchCallCount = 0;
  g.fetch = async (url: string | URL | Request, init?: RequestInit) => {
    // Sinkron profil ke server memang memanggil network; yang dilarang
    // di tes ini hanya network untuk TTS mock.
    if (String(url).includes('/api/profiles')) {
      const body = init?.body
        ? JSON.parse(String(init.body))
        : { channelProfiles: [], activeChannelProfileId: '', userProfilePresets: [] };
      return new Response(
        JSON.stringify({ ...body, exists: init?.method === 'PUT', updatedAt: null }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    fetchCallCount += 1;
    throw new Error(`Fetch tidak boleh dipanggil untuk TTS mock, tetapi memanggil: ${String(url)}`);
  };

  const persistedMockTts = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs('mock'),
    ttsConfig: {
      providerId: 'mock',
      model: '',
      voice: 'alloy',
      format: 'mp3',
    },
    knowledge: DEFAULT_KNOWLEDGE,
    history: [createTahap3HistoryEntry()],
    activeRun: null,
    changesSinceExport: 0,
  };

  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(RakitVideo)
        )
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persistedMockTts) }
  );

  try {
    const importBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    )!;
    assert.ok(importBtn);
    await act(async () => {
      importBtn.click();
      await new Promise((r) => setTimeout(r, 40));
    });

    const generateAllBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Buat Semua TTS Narasi')
    )!;
    assert.ok(generateAllBtn);

    await act(async () => {
      generateAllBtn.click();
    });
    // Tunggu banner suksesnya benar-benar muncul, jangan tidur tetap 120ms:
    // di mesin sibuk pembuatan WAV + simpan IndexedDB bisa lewat dari itu
    // dan tes ini gagal sesekali (flaky) padahal jalurnya benar.
    await waitForCondition(
      () => (harness.rootEl.textContent ?? '').includes('Berhasil membuat'),
      5000,
      30,
      'Banner sukses TTS mock tidak muncul'
    );

    assert.equal(fetchCallCount, 0, 'Jalur TTS mock dilarang memanggil jaringan/fetch');

    const textContent = harness.rootEl.textContent ?? '';
    assert.ok(textContent.includes('[SIMULASI MOCK]'));
    assert.ok(textContent.includes('Berhasil membuat'));
    assert.ok(textContent.includes('bukan suara narasi asli'));

    const savedAssets = await listAssetsForProject('edl_run_t3_ui', mockIdb);
    assert.ok(savedAssets.length >= 1, 'Aset audio WAV mock harus tersimpan di IndexedDB');
    assert.ok(
      savedAssets.every((a) => a.kind === 'audio' && a.name.startsWith('[SIMULASI MOCK]')),
      'Semua aset TTS mock wajib bertanda [SIMULASI MOCK]'
    );
    assert.ok(
      savedAssets.every((a) => a.sizeBytes > 44),
      'File WAV placeholder sunyi harus berisi header RIFF + sample PCM valid'
    );
  } finally {
    harness.cleanup();
    clearTimelineState();
    if (prevIndexedDb === undefined) delete g.indexedDB;
    else g.indexedDB = prevIndexedDb;
    g.fetch = prevFetch;
    URL.createObjectURL = prevCreateObjectUrl;
    URL.revokeObjectURL = prevRevokeObjectUrl;
  }
});

test('ModelSettings: memilih provider ElevenLabs mengisi default Voice ID & model, berlabel "Voice ID ElevenLabs", bisa diubah user, dan bertahan saat reload', async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevFetch = g.fetch;
  g.fetch = async (url: string | URL | Request) => {
    if (String(url).includes('/api/providers/status')) {
      return new Response(
        JSON.stringify({
          providers: [],
          dailyCallsUsed: 0,
          dailyCallCap: 300,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: { message: '404' } }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const harness = renderInDom(
    React.createElement(StoreProvider, null, React.createElement(ModelSettings))
  );

  let savedJsonAfterElevenLabs = '';
  try {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    openNarasiTask(harness.rootEl);
    const doc = harness.dom.window.document;
    const modelInput = doc.getElementById('ms-tts-model') as HTMLInputElement;
    const voiceInput = doc.getElementById('ms-tts-voice') as HTMLInputElement;
    assert.ok(modelInput && voiceInput);
    assert.ok(
      Array.from(harness.rootEl.querySelectorAll('button')).some((b) =>
        (b.textContent ?? '').trim().startsWith('ElevenLabs')
      ),
      'Chip provider ElevenLabs harus tersedia di panel Narasi'
    );

    // Pastikan agent LLM TIDAK punya opsi elevenlabs (cek di layar Orkestrator,
    // lalu kembali ke Narasi)
    act(() => {
      (Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes('Semua tugas')
      ) as HTMLButtonElement).click();
    });
    act(() => {
      (Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
        (b.getAttribute('aria-label') ?? '') === 'Buka pengaturan Orkestrator'
      ) as HTMLButtonElement).click();
    });
    assert.equal(
      Array.from(harness.rootEl.querySelectorAll('button')).some((b) =>
        (b.textContent ?? '').trim().startsWith('ElevenLabs')
      ),
      false,
      'Agent LLM dilarang memilih elevenlabs'
    );
    act(() => {
      (Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes('Semua tugas')
      ) as HTMLButtonElement).click();
    });
    openNarasiTask(harness.rootEl);

    // Pilih provider elevenlabs -> default Voice ID & model terisi, label berubah
    const modelInputNow = doc.getElementById('ms-tts-model') as HTMLInputElement;
    const voiceInputNow = doc.getElementById('ms-tts-voice') as HTMLInputElement;
    act(() => {
      clickProviderChip(harness.rootEl, 'ElevenLabs');
    });
    assert.ok(activeProviderChip(harness.rootEl).startsWith('ElevenLabs'));
    assert.ok(['eleven_v4','eleven_v3'].includes(modelInputNow.value));
    assert.equal(voiceInputNow.value, 'zvwdXkM826FoslKWg6qW');

    const voiceLabel = doc.querySelector('label[for="ms-tts-voice"]');
    assert.equal(voiceLabel?.textContent?.trim(), 'Voice ID ElevenLabs');

    // User mengganti Voice ID & model -> tersimpan ke localStorage
    await act(async () => {
      setFormControlValue(voiceInputNow, 'customVoiceId98765432');
      setFormControlValue(modelInputNow, 'eleven_turbo_v2_5');
      await new Promise((r) => setTimeout(r, 580));
    });

    savedJsonAfterElevenLabs = harness.dom.window.localStorage.getItem(STORAGE_KEY) ?? '';
    assert.ok(savedJsonAfterElevenLabs.includes('"providerId":"elevenlabs"'));
    assert.ok(savedJsonAfterElevenLabs.includes('"voice":"customVoiceId98765432"'));
    assert.ok(savedJsonAfterElevenLabs.includes('"model":"eleven_turbo_v2_5"'));
  } finally {
    harness.cleanup();
  }

  // Reload dari localStorage tetap ElevenLabs dengan label & nilai tersimpan
  const reloadHarness = renderInDom(
    React.createElement(StoreProvider, null, React.createElement(ModelSettings)),
    { [STORAGE_KEY]: savedJsonAfterElevenLabs }
  );

  try {
    openNarasiTask(reloadHarness.rootEl);
    await act(async () => {
      await waitForCondition(
        () => reloadHarness.dom.window.document.getElementById('ms-tts-model') !== null,
        3000,
        20,
        'Waiting for ModelSettings narration panel after reload'
      );
    });
    const doc2 = reloadHarness.dom.window.document;

    const modelInput2 = doc2.getElementById('ms-tts-model') as HTMLInputElement;
    const voiceInput2 = doc2.getElementById('ms-tts-voice') as HTMLInputElement;
    assert.ok(activeProviderChip(reloadHarness.rootEl).startsWith('ElevenLabs'));
    assert.equal(modelInput2.value, 'eleven_turbo_v2_5');
    assert.equal(voiceInput2.value, 'customVoiceId98765432');
    assert.equal(
      doc2.querySelector('label[for="ms-tts-voice"]')?.textContent?.trim(),
      'Voice ID ElevenLabs'
    );
  } finally {
    reloadHarness.cleanup();
    g.fetch = prevFetch;
  }
});

test('RakitVideo: mengizinkan TTS elevenlabs (sukses ke IndexedDB), error jujur saat voice ID kosong, dan meneruskan error server/upstream ke banner', async () => {
  clearTimelineState();
  const g = globalThis as unknown as Record<string, unknown>;
  const prevIndexedDb = g.indexedDB;
  const prevFetch = g.fetch;
  const prevCreateObjectUrl = URL.createObjectURL;
  const prevRevokeObjectUrl = URL.revokeObjectURL;

  const mockIdb = createMockIndexedDb();
  g.indexedDB = mockIdb;
  let objectUrlSeq = 0;
  URL.createObjectURL = () => `blob:el-tts-${++objectUrlSeq}`;
  URL.revokeObjectURL = () => {};

  const sampleMp3Base64 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x01, 0x02]).toString('base64');
  let ttsScenario: 'ok' | 'upstream_error' = 'ok';

  g.fetch = async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).includes('/api/tts/generate')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      assert.equal(body.providerId, 'elevenlabs');
      if (ttsScenario === 'upstream_error') {
        return new Response(
          JSON.stringify({
            error: {
              code: 'provider_error',
              message: 'ElevenLabs error (429): This request exceeds your character quota.',
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          providerId: 'elevenlabs',
          model: body.model,
          voice: body.voice,
          format: 'mp3',
          mimeType: 'audio/mpeg',
          audioBase64: sampleMp3Base64,
          latencyMs: 32,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: { message: '404' } }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  // 1. Sukses ElevenLabs
  const persistedElevenLabs = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    ttsConfig: {
      providerId: 'elevenlabs',
      model: 'eleven_v4',
      voice: 'zvwdXkM826FoslKWg6qW',
      format: 'mp3',
    },
    knowledge: DEFAULT_KNOWLEDGE,
    history: [createTahap3HistoryEntry()],
    activeRun: null,
    changesSinceExport: 0,
  };

  const okHarness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(PipelineProvider, null, React.createElement(RakitVideo))
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persistedElevenLabs) }
  );

  try {
    const importBtn = Array.from(okHarness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    )!;
    act(() => {
      importBtn.click();
    });
    await waitForCondition(
      () => okHarness.rootEl.querySelectorAll('button').length > 0,
      3000,
      20,
      'Waiting for import to EDL'
    );

    const generateAllBtn = Array.from(okHarness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Buat Semua TTS Narasi')
    )!;
    act(() => {
      generateAllBtn.click();
    });
    await waitForCondition(
      () => {
        const txt = okHarness.rootEl.textContent ?? '';
        return txt.includes('TTS ElevenLabs') && txt.includes('IndexedDB');
      },
      5000,
      30,
      'Waiting for ElevenLabs TTS generation success banner'
    );

    const okText = okHarness.rootEl.textContent ?? '';
    assert.ok(okText.includes('TTS ElevenLabs') && okText.includes('IndexedDB'));

    const savedAssets = await listAssetsForProject('edl_run_t3_ui', mockIdb);
    assert.ok(savedAssets.length >= 1);
    assert.ok(savedAssets.every((a) => a.kind === 'audio' && a.name.endsWith('.mp3')));

    // 2. Error upstream ElevenLabs diteruskan ke banner (tidak pernah pura-pura sukses)
    ttsScenario = 'upstream_error';
    act(() => {
      generateAllBtn.click();
    });
    await waitForCondition(
      () => (okHarness.rootEl.textContent ?? '').includes('exceeds your character quota'),
      5000,
      30,
      'Waiting for ElevenLabs upstream error banner'
    );
    const errText = okHarness.rootEl.textContent ?? '';
    assert.ok(errText.includes('exceeds your character quota'));
  } finally {
    okHarness.cleanup();
    clearTimelineState();
  }

  // 3. Voice ID kosong -> error jelas sebelum panggil server
  const persistedEmptyVoice = {
    ...persistedElevenLabs,
    ttsConfig: {
      providerId: 'elevenlabs',
      model: 'eleven_v4',
      voice: '',
      format: 'mp3',
    },
  };
  let emptyVoiceFetchCalls = 0;
  g.fetch = async (url: string | URL | Request, init?: RequestInit) => {
    // Sinkron profil bukan panggilan TTS; error Voice ID kosong harus
    // muncul sebelum network TTS apa pun.
    if (String(url).includes('/api/profiles')) {
      const body = init?.body
        ? JSON.parse(String(init.body))
        : { channelProfiles: [], activeChannelProfileId: '', userProfilePresets: [] };
      return new Response(
        JSON.stringify({ ...body, exists: init?.method === 'PUT', updatedAt: null }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    emptyVoiceFetchCalls += 1;
    return new Response('{}', { status: 500 });
  };

  const emptyVoiceHarness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(PipelineProvider, null, React.createElement(RakitVideo))
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persistedEmptyVoice) }
  );

  try {
    const importBtn2 = Array.from(emptyVoiceHarness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    )!;
    await act(async () => {
      importBtn2.click();
      await new Promise((r) => setTimeout(r, 30));
    });

    const generateAllBtn2 = Array.from(emptyVoiceHarness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Buat Semua TTS Narasi')
    )!;
    await act(async () => {
      generateAllBtn2.click();
      await new Promise((r) => setTimeout(r, 50));
    });

    assert.equal(emptyVoiceFetchCalls, 0);
    assert.ok(
      (emptyVoiceHarness.rootEl.textContent ?? '').includes('Voice ID ElevenLabs belum diisi')
    );
  } finally {
    emptyVoiceHarness.cleanup();
    clearTimelineState();
    if (prevIndexedDb === undefined) delete g.indexedDB;
    else g.indexedDB = prevIndexedDb;
    g.fetch = prevFetch;
    URL.createObjectURL = prevCreateObjectUrl;
    URL.revokeObjectURL = prevRevokeObjectUrl;
  }
});


test('RakitVideo: panduan 4 langkah tampil dengan status jujur sebelum/sesudah impor EDL', () => {
  clearTimelineState();
  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    knowledge: DEFAULT_KNOWLEDGE,
    history: [createTahap3HistoryEntry()],
    activeRun: null,
    changesSinceExport: 0,
  };
  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(RakitVideo)
        )
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persisted) }
  );
  try {
    const doc = harness.dom.window.document;
    const nav = doc.querySelector('nav[aria-label="Langkah Rakit Video"]');
    assert.ok(nav, 'Panduan 4 langkah harus tampil');
    for (const label of ['Cek Aset & Timeline', 'Preview', 'Render & Cek Kualitas', 'Export']) {
      assert.ok((nav.textContent ?? '').includes(label), `Langkah "${label}" harus tampil`);
    }
    const step1 = doc.querySelector('[data-testid="rakit-langkah-1"]');
    assert.ok(step1?.textContent?.includes('Belum'), 'Langkah 1 Belum sebelum impor');
    assert.ok(
      (harness.rootEl.textContent ?? '').includes('Langkah berikutnya'),
      'Harus ada petunjuk langkah berikutnya'
    );
    const importBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    )!;
    act(() => {
      importBtn.click();
    });
    const step1After = harness.dom.window.document.querySelector(
      '[data-testid="rakit-langkah-1"]'
    );
    assert.ok(step1After?.textContent?.includes('Selesai'), 'Langkah 1 Selesai setelah impor');
    assert.ok(
      step1After?.textContent?.includes('potongan'),
      'Langkah 1 harus menyebut jumlah potongan'
    );
  } finally {
    harness.cleanup();
    clearTimelineState();
  }
});

test('RakitVideo: info channel satu baris bisa ditutup; detail teknis terlipat default', () => {
  clearTimelineState();
  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: false,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    knowledge: DEFAULT_KNOWLEDGE,
    history: [],
    activeRun: null,
    changesSinceExport: 0,
  };
  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(RakitVideo)
        )
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persisted) }
  );
  try {
    const doc = harness.dom.window.document;
    // Ringkasan channel lengkap (Konteks Channel Standar) tidak tampil;
    // yang ada hanya satu baris kecil yang bisa ditutup.
    assert.ok(
      !(harness.rootEl.textContent ?? '').includes('Konteks Channel Standar'),
      'Ringkasan channel lengkap tidak boleh tampil di Rakit Video'
    );
    const closeBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.getAttribute('aria-label') === 'Tutup info channel'
    );
    assert.ok(closeBtn, 'Baris info channel harus punya tombol Tutup');
    act(() => {
      closeBtn.click();
    });
    assert.ok(
      !(harness.rootEl.textContent ?? '').includes('Ubah di Setup Channel'),
      'Baris info channel harus hilang setelah ditutup'
    );
    // Detail teknis terlipat default, judul kartu tetap ada.
    const details = doc.querySelector('[data-testid="rakit-detail-teknis"]');
    assert.ok(details, 'Detail teknis harus ada');
    assert.ok(!details.hasAttribute('open'), 'Detail teknis harus terlipat default');
    assert.ok(
      (details.textContent ?? '').includes('Lihat detail teknis'),
      'Harus ada judul "Lihat detail teknis"'
    );
    assert.ok(
      (details.textContent ?? '').includes('Provider & Model Terpakai'),
      'Judul Provider & Model Terpakai tetap ada'
    );
    assert.ok(
      (details.textContent ?? '').includes('Blok Pengetahuan yang Berlaku'),
      'Judul Blok Pengetahuan yang Berlaku tetap ada'
    );
  } finally {
    harness.cleanup();
    clearTimelineState();
  }
});

test('RakitVideo UX: preview besar di atas, aset + aktor di kiri, lalu timeline; data teknis terlipat', async () => {
  clearTimelineState();
  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    knowledge: DEFAULT_KNOWLEDGE,
    history: [createTahap3HistoryEntry()],
    activeRun: null,
    changesSinceExport: 0,
  };
  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(RakitVideo)
        )
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persisted) }
  );
  try {
    const doc = harness.dom.window.document;
    const importBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    )!;
    act(() => {
      importBtn.click();
    });

    // Urutan kartu seperti editor video ala CapCut: preview dulu, aset +
    // aktor di kiri (DOM setelah preview), timeline di bawah, baru subtitle.
    const headings = Array.from(harness.rootEl.querySelectorAll('h2')).map((h) =>
      h.textContent?.trim()
    );
    const order = ['Preview video', 'Aset per adegan', 'Timeline', 'Subtitle', 'Render & cek kualitas', 'Export'];
    let prevIdx = -1;
    for (const title of order) {
      const idx = headings.indexOf(title);
      assert.ok(idx > prevIdx, `Judul "${title}" harus muncul setelah judul sebelumnya (urutan: ${headings.join(' | ')})`);
      prevIdx = idx;
    }

    // Data teknis terlipat default tapi tetap ada di DOM.
    for (const testId of ['rakit-kalimat-detail', 'rakit-subtitle-preview', 'rakit-metadata-deskripsi']) {
      const details = doc.querySelector(`[data-testid="${testId}"]`);
      assert.ok(details, `Detail ${testId} harus ada`);
      assert.ok(!details.hasAttribute('open'), `Detail ${testId} harus terlipat default`);
    }
    assert.ok((harness.rootEl.textContent ?? '').includes('Lihat isi subtitle'));
    assert.ok((harness.rootEl.textContent ?? '').includes('Lihat kalimat & waktunya'));
  } finally {
    harness.cleanup();
    clearTimelineState();
  }
});

test('VideoStudio UX: panduan 4 langkah, satu tombol utama, detail teknis & riwayat terlipat', () => {
  clearTimelineState();
  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(PipelineProvider, null, React.createElement(VideoStudio))
      )
    )
  );
  try {
    const doc = harness.dom.window.document;
    const nav = doc.querySelector('nav[aria-label="Langkah Rencana Video"]');
    assert.ok(nav, 'Panduan 4 langkah Rencana Video harus tampil');
    for (const label of ['Pilih aktor', 'Jalankan pipeline', 'Lihat rencana produksi', 'Buat gambar kunci']) {
      assert.ok((nav.textContent ?? '').includes(label), `Langkah "${label}" harus tampil`);
    }
    const step1 = doc.querySelector('[data-testid="studio-langkah-1"]');
    assert.ok(step1?.textContent?.includes('Belum'), 'Langkah 1 Belum sebelum aktor dipilih');
    assert.ok(
      (harness.rootEl.textContent ?? '').includes('Langkah berikutnya'),
      'Harus ada petunjuk langkah berikutnya'
    );

    // Satu tombol utama.
    const mainButtons = Array.from(harness.rootEl.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Mulai Buat Paket Video')
    );
    assert.equal(mainButtons.length, 1, 'Tombol utama "Mulai Buat Paket Video" harus ada tepat 1');

    // Urutan kartu: aktor dulu, baru topik & pipeline.
    const headings = Array.from(harness.rootEl.querySelectorAll('h2')).map((h) =>
      h.textContent?.trim()
    );
    assert.ok(headings.indexOf('1. Pilih aktor') !== -1, 'Kartu "1. Pilih aktor" harus tampil');
    assert.ok(
      headings.indexOf('1. Pilih aktor') < headings.indexOf('2. Tulis topik & jalankan pipeline'),
      'Kartu aktor harus tampil sebelum kartu topik & pipeline'
    );

    // Detail teknis & riwayat terlipat default.
    const estimate = doc.querySelector('[data-testid="studio-detail-teknis"]');
    assert.ok(estimate, 'Detail teknis estimasi harus ada');
    assert.ok(!estimate.hasAttribute('open'), 'Detail teknis estimasi harus terlipat default');
    assert.ok((estimate.textContent ?? '').includes('Lihat detail teknis'));
    const history = doc.querySelector('[data-testid="studio-riwayat"]');
    assert.ok(history, 'Riwayat paket harus ada');
    assert.ok(!history.hasAttribute('open'), 'Riwayat paket harus terlipat default');
    assert.ok((history.textContent ?? '').includes('Lihat riwayat paket'));
  } finally {
    harness.cleanup();
    clearTimelineState();
  }
});

test('Editor vs Dokumen: Rakit Video tampil sebagai editor (toolbar + preview di atas), Rencana Video sebagai dokumen rencana', () => {
  clearTimelineState();
  const rakit = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(PipelineProvider, null, React.createElement(RakitVideo))
      )
    )
  );
  try {
    const editor = rakit.rootEl.querySelector('[data-testid="rakit-editor"]');
    assert.ok(editor, 'Rakit Video harus punya wadah editor');
    assert.ok((editor.textContent ?? '').includes('EDITOR VIDEO'), 'Toolbar EDITOR VIDEO harus tampil');
    const skyBadge = Array.from(editor.querySelectorAll('span')).find(
      (s) => (s.textContent ?? '').includes('EDITOR VIDEO')
    );
    assert.ok(
      skyBadge?.className.includes('bg-sky-500'),
      'Badge EDITOR VIDEO Rakit Video harus berlatar sky (biru)'
    );
    assert.ok((editor.textContent ?? '').includes('Putar'), 'Tombol Putar harus ada di toolbar editor');
    assert.ok((editor.textContent ?? '').includes('Export'), 'Tombol Export harus ada di toolbar editor');
    // Render hanya ada satu tombol, di Langkah 3 (bukan di toolbar) — lihat
    // tes Batch B yang menghitung tepat 1 tombol "Render Video (MP4)".
  } finally {
    rakit.cleanup();
    clearTimelineState();
  }

  const studio = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(PipelineProvider, null, React.createElement(VideoStudio))
      )
    )
  );
  try {
    const doc = studio.rootEl.querySelector('[data-testid="studio-dokumen"]');
    assert.ok(doc, 'Rencana Video harus punya wadah dokumen');
    assert.ok((doc.textContent ?? '').includes('DOKUMEN RENCANA'), 'Header DOKUMEN RENCANA harus tampil');
    const rencanaHeading = Array.from(doc.querySelectorAll('h2')).find(
      (h) => (h.textContent ?? '').includes('Rencana Video')
    );
    assert.ok(rencanaHeading, 'Judul "Rencana Video" harus tampil');
    assert.ok(
      rencanaHeading.parentElement?.className.includes('bg-amber-950/40') &&
        rencanaHeading.parentElement?.className.includes('border-amber-500/40'),
      'Header Rencana Video harus berlatar amber — beda jelas dari header sky Rakit Video'
    );
    assert.ok(
      (doc.textContent ?? '').includes('Rencana Video — susun rencana dulu'),
      'Judul lengkap "Rencana Video — susun rencana dulu" harus tampil'
    );
    assert.ok((doc.textContent ?? '').includes('Ini bukan editor video'), 'Studio harus menjelaskan dirinya bukan editor');
    assert.ok((doc.textContent ?? '').includes('Buka Rakit Video'), 'Studio harus punya jalan ke Rakit Video');
    assert.ok(!(doc.textContent ?? '').includes('EDITOR VIDEO'), 'Studio tidak boleh kelihatan seperti editor');
  } finally {
    studio.cleanup();
    clearTimelineState();
  }
});

test('RakitVideo: panel Aktor di kiri editor — kartu aktor, tambah aktor, ganti foto, pakai penyimpanan aktor yang sama', () => {
  clearTimelineState();
  const entry = createTahap3HistoryEntry();
  const seededActor = [
    {
      id: 'actor-yonk',
      characterName: 'Yonk',
      appearance: 'Rambut hitam pendek',
      wardrobe: 'Kaos putih polos',
      referencePhotos: [{ assetId: 'asset-yonk-1', role: 'primary', angle: 'front' }],
      consentConfirmed: true,
    },
  ];
  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    knowledge: DEFAULT_KNOWLEDGE,
    history: [entry],
    activeRun: null,
    changesSinceExport: 0,
  };
  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(RakitVideo)
        )
      )
    ),
    {
      [STORAGE_KEY]: JSON.stringify(persisted),
      [ACTORS_STORAGE_KEY]: JSON.stringify(seededActor),
    }
  );
  try {
    // Sebelum ada EDL, panel Aktor belum tampil (editor butuh proyek dulu).
    assert.ok(
      !harness.rootEl.querySelector('[data-testid="rakit-panel-pemeran"]'),
      'Panel Aktor belum tampil sebelum EDL diimpor'
    );
    const importBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    )!;
    act(() => {
      importBtn.click();
    });

    const panel = harness.rootEl.querySelector('[data-testid="rakit-panel-pemeran"]');
    assert.ok(panel, 'Panel Aktor harus tampil di editor setelah EDL diimpor');
    const panelText = panel.textContent ?? '';
    assert.ok(panelText.includes('Aktor — siapa yang main'), 'Judul panel Aktor harus ada');
    assert.ok(panelText.includes('Yonk'), 'Kartu aktor tersimpan (Yonk) harus tampil');
    assert.ok(panelText.includes('Rambut hitam pendek'), 'Penampilan tetap aktor harus tampil');
    assert.ok(panelText.includes('Ganti foto'), 'Tombol Ganti foto harus ada di kartu aktor');
    assert.ok(
      (harness.rootEl.textContent ?? '').includes('+ Tambah aktor'),
      'Tombol Tambah aktor harus ada'
    );

    // Panel memakai penyimpanan aktor yang sama — tidak ada kunci baru.
    const storedActors = harness.dom.window.localStorage.getItem(ACTORS_STORAGE_KEY);
    assert.equal(
      storedActors,
      JSON.stringify(seededActor),
      'Panel Aktor tidak boleh membuat penyimpanan aktor baru'
    );

    // Form tambah aktor bisa dibuka dari panel.
    const addBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('+ Tambah aktor')
    )!;
    act(() => {
      addBtn.click();
    });
    assert.ok(
      (panel.textContent ?? '').includes('Simpan aktor'),
      'Form tambah aktor harus terbuka dari panel'
    );
  } finally {
    harness.cleanup();
    clearTimelineState();
  }
});

test('VideoStudio: dokumen naskah — judul episode, kartu adegan bernomor, checklist Rencana oke, satu tombol besar ke Rakit Video', () => {
  clearTimelineState();
  const entry = createTahap3HistoryEntry();
  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    knowledge: DEFAULT_KNOWLEDGE,
    history: [entry],
    activeRun: entry.run,
    changesSinceExport: 0,
  };
  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(PipelineProvider, null, React.createElement(VideoStudio))
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persisted) }
  );
  try {
    const doc = harness.rootEl.querySelector('[data-testid="studio-naskah"]');
    assert.ok(doc, 'Dokumen naskah harus tampil saat ada run selesai');
    const docText = doc.textContent ?? '';
    // Judul episode di atas (judul packaging pertama).
    assert.ok(
      docText.includes('[SIMULASI MOCK] Cara Kerja Sistem di Balik Kebiasaan Sehari-hari'),
      'Judul episode harus tampil di atas dokumen'
    );
    assert.ok(
      docText.includes('Ini dokumen rencana, bukan editor video. Edit video ada di Rakit Video.'),
      'Dokumen harus menjelaskan dirinya bukan editor video'
    );
    assert.ok(docText.includes('Naskah per adegan'), 'Judul bagian naskah per adegan harus ada');

    // Kartu adegan bernomor dari naskah: adegan 1 = Hook, 4 detik, ada narasi.
    const scene1 = doc.querySelector('[data-testid="studio-adegan-1"]');
    assert.ok(scene1, 'Kartu adegan 1 harus ada');
    assert.ok((scene1.textContent ?? '').includes('Hook'), 'Adegan 1 berjudul Hook');
    assert.ok((scene1.textContent ?? '').includes('4 detik'), 'Adegan 1 menampilkan durasi 4 detik');
    assert.ok((scene1.textContent ?? '').includes('Durasi'), 'Kartu adegan menampilkan label Durasi');
    const sceneCount = doc.querySelectorAll('[data-testid^="studio-adegan-"]').length;
    assert.equal(sceneCount, 7, 'Naskah fixture punya 7 adegan');

    // Checklist "Rencana oke?" + satu tombol besar.
    assert.ok(docText.includes('Rencana oke?'), 'Checklist "Rencana oke?" harus ada');
    assert.ok(docText.includes('Naskahnya sudah enak dibaca'), 'Checklist naskah harus ada');
    const bigButtons = Array.from(doc.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Lanjut edit di Rakit Video')
    );
    assert.equal(bigButtons.length, 1, 'Tombol besar "Lanjut edit di Rakit Video" harus ada tepat 1');

    // Data teknis dokumen terlipat default.
    const details = harness.dom.window.document.querySelector(
      '[data-testid="studio-naskah-detail-teknis"]'
    );
    assert.ok(details, 'Detail teknis dokumen harus ada');
    assert.ok(!details.hasAttribute('open'), 'Detail teknis dokumen harus terlipat default');
    assert.ok((details.textContent ?? '').includes('Lihat detail teknis'));
  } finally {
    harness.cleanup();
    clearTimelineState();
  }
});

test('Batch A item 1: sidebar menampilkan menu Aktor dan bisa dibuka', () => {
  clearTimelineState();
  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    knowledge: DEFAULT_KNOWLEDGE,
    history: [],
    activeRun: null,
    changesSinceExport: 0,
  };
  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(AppShell, null, React.createElement('div', null, 'Isi halaman'))
        )
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persisted) }
  );
  try {
    const navButtons = Array.from(harness.rootEl.querySelectorAll('nav button'));
    const aktorBtn = navButtons.find((b) => (b.textContent ?? '').trim() === 'Aktor') as HTMLButtonElement | undefined;
    assert.ok(aktorBtn, 'Menu Aktor harus ada di sidebar');
    act(() => {
      aktorBtn.click();
    });
    assert.equal(
      aktorBtn.getAttribute('aria-current'),
      'page',
      'Setelah diklik, menu Aktor harus aktif'
    );
  } finally {
    harness.cleanup();
    clearTimelineState();
  }
});

test('Batch A item 9: pilihan aktor Rencana Video tersimpan di localStorage dan pulih saat dibuka lagi', () => {
  clearTimelineState();
  const seededActor = [
    {
      id: 'actor-yonk',
      characterName: 'Yonk',
      appearance: 'Rambut hitam pendek',
      wardrobe: 'Kaos putih polos',
      referencePhotos: [{ assetId: 'asset-yonk-1', role: 'primary', angle: 'front' }],
      consentConfirmed: true,
    },
  ];
  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    knowledge: DEFAULT_KNOWLEDGE,
    history: [],
    activeRun: null,
    changesSinceExport: 0,
  };
  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(VideoStudio)
        )
      )
    ),
    {
      [STORAGE_KEY]: JSON.stringify(persisted),
      [ACTORS_STORAGE_KEY]: JSON.stringify(seededActor),
      [SELECTED_ACTORS_STORAGE_KEY]: JSON.stringify(['actor-yonk']),
    }
  );
  try {
    const checkboxes = Array.from(
      harness.rootEl.querySelectorAll('input[type="checkbox"]')
    ) as HTMLInputElement[];
    const yonkBox = checkboxes.find((c) =>
      (c.closest('label')?.textContent ?? '').includes('Yonk')
    );
    assert.ok(yonkBox, 'Checkbox aktor Yonk harus tampil di Rencana Video');
    assert.equal(yonkBox.checked, true, 'Pilihan aktor dari localStorage harus pulih (tercentang)');
    assert.ok(
      (harness.rootEl.textContent ?? '').includes('Buka Perpustakaan Aktor'),
      'Tombol Buka Perpustakaan Aktor harus ada di Rencana Video'
    );
    // Hapus centang -> localStorage ikut berubah.
    act(() => {
      yonkBox.click();
    });
    assert.equal(
      harness.dom.window.localStorage.getItem(SELECTED_ACTORS_STORAGE_KEY),
      '[]',
      'Membatalkan pilihan aktor harus tersimpan di localStorage'
    );
  } finally {
    harness.cleanup();
    clearTimelineState();
  }
});

const BATCH_B_ACTOR: ActorProfile = {
  id: 'raka',
  characterName: 'Raka',
  appearance: 'Pria Indonesia dewasa, rambut hitam pendek',
  wardrobe: 'Kaos hitam dan jaket denim',
  voiceId: 'voice-raka-1',
  referencePhotos: [{ assetId: 'foto-raka-utama', role: 'primary', angle: 'front' }],
  consentConfirmed: true,
};

test('RakitVideo Batch B: gambar kunci masuk EDL, langkah 1 paling atas, satu tombol Render, Export toolbar, upload musik sendiri', async () => {
  clearTimelineState();
  const g = globalThis as unknown as Record<string, unknown>;
  const prevIndexedDb = g.indexedDB;
  const prevCreateObjectUrl = URL.createObjectURL;
  const prevRevokeObjectUrl = URL.revokeObjectURL;
  const mockIdb = createMockIndexedDb();
  g.indexedDB = mockIdb;
  let objectUrlSeq = 0;
  URL.createObjectURL = () => `blob:mock-b-${++objectUrlSeq}`;
  URL.revokeObjectURL = () => {};

  // Rencana produksi + gambar kunci adegan 1 sudah tersimpan di IndexedDB.
  const plan = buildMockProductionPlan([BATCH_B_ACTOR], {
    script: FIXTURES.scriptwriter as unknown as ProductionScriptSource,
    shotList: (FIXTURES.visual as VisualOutput).shotList,
  });
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const seededKeyframe = await saveAsset({
    projectId: KEYFRAME_ASSET_PROJECT_ID,
    clipId: keyframeAssetClipId(plan.title, 1),
    file: new Blob([pngBytes], { type: 'image/png' }),
    name: 'gambar-kunci-rencana-adegan-1.png',
    expectedKind: 'image',
  });

  const baseEntry = createTahap3HistoryEntry();
  const planEntry = {
    ...baseEntry,
    id: 'run_batchb_plan',
    run: {
      ...baseEntry.run,
      id: 'run_batchb_plan',
      steps: {
        ...baseEntry.run.steps,
        visual: {
          status: 'done' as const,
          result: {
            agentId: 'visual' as const,
            providerId: 'mock' as const,
            model: 'mock-sim-v1',
            latencyMs: 10,
            output: { ...(FIXTURES.visual as VisualOutput), productionPlan: plan },
          },
        },
      },
    },
  };
  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    knowledge: DEFAULT_KNOWLEDGE,
    history: [planEntry],
    activeRun: null,
    changesSinceExport: 0,
  };

  // Mock runner render (QC dari probe sehat) untuk cabang Export toolbar.
  const mockRunner: RenderRunnerFn = async (params, options) => {
    options?.onProgress?.({ percent: 45, step: 'Mengodekan H.264/AAC (mock)...' });
    const target = resolveTargetRenderDimensions(
      params.edl.targetPlatform,
      params.aspectRatio,
      params.tier
    );
    const probe = {
      sizeBytes: 128_400,
      containerFormat: 'mp4',
      durationSec: params.edl.totalDurationSec,
      videoStream: {
        present: true,
        codecName: 'h264',
        width: target.width,
        height: target.height,
        fps: target.fps,
        durationSec: params.edl.totalDurationSec,
      },
      audioStream: {
        present: true,
        codecName: 'aac',
        sampleRate: 44100,
        channels: 2,
        durationSec: params.edl.totalDurationSec,
        meanVolumeDb: -16.5,
        maxVolumeDb: -2.2,
      },
    };
    const validation = validateRenderedOutput(probe, params.edl, target);
    const qcReport = runRenderedVideoQc(probe, params.edl, target);
    return {
      blob: new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], { type: 'video/mp4' }),
      mimeType: 'video/mp4',
      fileName: `${params.edl.projectId}_mock.mp4`,
      target,
      probe,
      validation,
      qcReport,
      logs: [],
    };
  };

  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(RakitVideo, { renderRunner: mockRunner })
        )
      )
    ),
    { [STORAGE_KEY]: JSON.stringify(persisted) }
  );

  // Rekam tujuan scroll (JSDOM tidak punya scrollIntoView sungguhan).
  const scrollTargets: string[] = [];
  const win = harness.dom.window as unknown as {
    HTMLElement: { prototype: { scrollIntoView: (this: HTMLElement) => void } };
  };
  win.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrollTargets.push(this.id);
  };

  try {
    const doc = harness.dom.window.document;
    const importBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Impor Paket ke EDL')
    )!;
    act(() => {
      importBtn.click();
    });

    // Impor otomatis memasang gambar kunci adegan 1 yang sudah tersimpan.
    await waitForCondition(
      () => (harness.rootEl.textContent ?? '').includes('Gambar kunci: 1 dari'),
      5000,
      30,
      'Gambar kunci adegan 1 harus terpasang otomatis saat impor'
    );
    const text = harness.rootEl.textContent ?? '';
    assert.ok(text.includes('sebagai gambar diam'), 'Label jujur gambar diam harus tampil');
    assert.ok(
      text.includes('Gambar kunci adegan 1 terpasang (gambar diam'),
      'Adegan 1 harus tampil terpasang di daftar aset'
    );
    assert.ok(
      text.includes('bukan video AI bergerak'),
      'Label jujur "bukan video AI bergerak" harus tampil'
    );
    assert.ok(
      doc.querySelector('[data-testid="rakit-pasang-gambar-kunci"]'),
      'Tombol "Pasang Gambar Kunci ke EDL" harus ada untuk EDL rencana produksi'
    );
    assert.ok(
      doc.querySelector('[data-testid="rakit-buat-gambar-kunci-2"]'),
      'Tombol "Buat gambar kunci" harus ada untuk adegan tanpa gambar kunci'
    );
    // Klip adegan 1 terpasang memakai assetId gambar kunci yang di-seed.
    const savedTimeline = loadTimelineState();
    const edl = savedTimeline.projects[`edl_${planEntry.id}`];
    assert.ok(edl, 'EDL impor harus tersimpan');
    const shot1 = edl.clips.find((c) => c.productionShotNo === 1);
    assert.equal(shot1?.track, 'image', 'Klip adegan bergambar kunci harus jadi track image');
    assert.equal(shot1?.assetId, seededKeyframe.id);
    assert.ok(shot1?.assetSource?.includes('gambar diam'));

    // Urutan visual: Langkah 1 (Sumber proyek) paling atas.
    const sumber = doc.getElementById('langkah-1-aset');
    assert.ok(sumber, 'Kartu Sumber proyek harus ada');
    assert.ok(sumber.classList.contains('order-1'), 'Sumber proyek harus order-1 (paling atas)');
    assert.equal(
      doc.querySelectorAll('.order-1').length,
      1,
      'Hanya Sumber proyek yang boleh order-1'
    );
    const timelineHeading = Array.from(harness.rootEl.querySelectorAll('h2')).find(
      (h) => h.textContent?.trim() === 'Timeline'
    )!;
    assert.ok(
      timelineHeading.closest('section')?.classList.contains('order-3'),
      'Timeline harus order-3 (setelah Sumber proyek + Preview)'
    );
    assert.equal(
      doc.querySelectorAll('.order-2').length,
      1,
      'Hanya grid Preview yang boleh order-2'
    );

    // Satu tombol Render: hanya "Render Video (MP4)" di Langkah 3.
    const renderButtons = Array.from(harness.rootEl.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Render Video (MP4)')
    );
    assert.equal(renderButtons.length, 1, 'Tombol Render harus tepat 1');
    assert.equal(
      Array.from(harness.rootEl.querySelectorAll('button')).filter((b) =>
        b.textContent?.includes('▶ Render Video')
      ).length,
      0,
      'Tombol Render ganda di toolbar harus sudah dihapus'
    );

    // Toolbar Export: aktif setelah impor; tanpa render -> buka Langkah 3.
    const toolbarExport = Array.from(harness.rootEl.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Export'
    ) as HTMLButtonElement;
    assert.ok(toolbarExport, 'Tombol Export toolbar harus ada');
    assert.equal(toolbarExport.disabled, false, 'Export toolbar aktif setelah EDL diimpor');
    act(() => {
      toolbarExport.click();
    });
    assert.ok(
      scrollTargets.includes('langkah-3-render'),
      `Tanpa render, Export toolbar harus membuka Langkah 3 (tercatat: ${scrollTargets.join(',')})`
    );

    // Render mock -> final terblokir (dialog belum terpasang) -> Export
    // toolbar membuka bagian Export, bukan mengunduh diam-diam.
    const renderBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Render Video (MP4)')
    )!;
    await act(async () => {
      renderBtn.click();
      await new Promise((r) => setTimeout(r, 150));
    });
    await waitForCondition(
      () => Boolean(harness.rootEl.querySelector('[data-testid="qc-verdict-badge"]')),
      5000,
      30,
      'QC badge harus tampil setelah render mock'
    );
    scrollTargets.length = 0;
    act(() => {
      toolbarExport.click();
    });
    assert.ok(
      scrollTargets.includes('langkah-4-export'),
      `Final terblokir, Export toolbar harus membuka bagian Export (tercatat: ${scrollTargets.join(',')})`
    );

    // Musik: jalan upload sendiri di UI, tanpa suruh ubah file kode.
    assert.ok(
      (harness.rootEl.textContent ?? '').includes('Unggah file musik sendiri'),
      'Panel upload musik sendiri harus tampil'
    );
    assert.ok(
      !(harness.rootEl.textContent ?? '').includes('src/config/musicLibrary.ts'),
      'UI tidak boleh lagi menyuruh user mengisi file kode musik'
    );
    const attestation = doc.getElementById('own-music-attestation') as HTMLInputElement;
    const musicInput = doc.getElementById('upload-own-music') as HTMLInputElement;
    assert.ok(attestation, 'Checkbox pernyataan hak musik harus ada');
    assert.ok(musicInput, 'Input file musik sendiri harus ada');
    assert.equal(musicInput.disabled, true, 'Unggah musik terkunci sebelum pernyataan dicentang');
    act(() => {
      attestation.click();
    });
    assert.equal(attestation.checked, true);
    assert.equal(musicInput.disabled, false, 'Unggah musik terbuka setelah pernyataan dicentang');
  } finally {
    harness.cleanup();
    clearTimelineState();
    if (prevIndexedDb === undefined) delete g.indexedDB;
    else g.indexedDB = prevIndexedDb;
    URL.createObjectURL = prevCreateObjectUrl;
    URL.revokeObjectURL = prevRevokeObjectUrl;
  }
});

test('RakitVideo Item 4: tab kosong menampilkan proyek contoh 1 klip, tombol "Coba contoh ini" membuat proyek [CONTOH] yang bisa diganti', () => {
  clearTimelineState();
  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(RakitVideo)
        )
      )
    )
  );
  try {
    const text = () => harness.rootEl.textContent ?? '';
    assert.ok(text().includes('Proyek contoh — 1 klip'), 'Kartu proyek contoh harus tampil saat belum ada proyek');
    assert.ok(text().includes('[CONTOH] Adegan 1 — Chat yang Dihapus'), 'Label klip contoh harus tampil');
    const sampleBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Coba contoh ini')
    );
    assert.ok(sampleBtn, 'Tombol "Coba contoh ini" harus ada');
    act(() => {
      sampleBtn.click();
    });
    assert.ok(
      text().includes('[CONTOH] Dia Bilang Cuma Teman'),
      'Setelah ditekan, proyek berjudul [CONTOH] harus tampil'
    );
    assert.ok(
      text().includes('Proyek CONTOH dibuat: 1 klip adegan drama'),
      'Pesan harus jujur bahwa ini proyek CONTOH, bukan proyek nyata'
    );
    assert.ok(text().includes('1 klip'), 'Proyek contoh harus berisi tepat 1 klip');
    assert.ok(
      !text().includes('Proyek contoh — 1 klip'),
      'Kartu contoh hilang setelah proyek contoh dibuat (sudah jadi proyek aktif)'
    );
  } finally {
    harness.cleanup();
    clearTimelineState();
  }
});

test('RakitVideo: opsi sumber suara per episode — radio Video/ElevenLabs, tersimpan per EDL, label timeline, gerbang menolak bila kunci kosong', async () => {
  clearTimelineState();
  clearProviderStatusCacheForTests();
  setCachedProviderStatus({
    providers: [],
    dailyCallsUsed: 0,
    dailyCallCap: 100,
    elevenLabs: {
      keyConfigured: false,
      available: false,
      statusNote: 'ELEVENLABS_API_KEY belum terkonfigurasi di environment server.',
    },
  });
  const g = globalThis as unknown as Record<string, unknown>;
  const prevFetch = g.fetch;
  g.fetch = async (url: string | URL | Request) => {
    if (String(url).includes('/api/providers/status')) {
      return new Response(
        JSON.stringify({
          providers: [],
          dailyCallsUsed: 0,
          dailyCallCap: 100,
          elevenLabs: {
            keyConfigured: false,
            available: false,
            statusNote: 'ELEVENLABS_API_KEY belum terkonfigurasi di environment server.',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: { code: 'invalid_request', message: '404' } }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const seededEdl = addClip(
    createEmptyEdl({
      projectId: 'edl_voice_test',
      title: 'Episode Tes Suara',
      targetPlatform: 'youtube_shorts',
      voiceDirection: '',
      voiceType: 'Narator',
      knowledge: DEFAULT_KNOWLEDGE,
      modelConfigs: createDefaultModelConfigs(),
    }),
    { track: 'voice', startSec: 0, durationSec: 5, text: 'Halo, ini narasi tes.' }
  );
  const persisted = {
    profile: { ...SAMPLE_PROFILE_FOR_TEST, platform: 'youtube_shorts' },
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: createDefaultModelConfigs(),
    ttsConfig: {
      providerId: 'elevenlabs',
      model: 'eleven_v4',
      voice: 'voice-test-1',
      format: 'mp3',
    },
    knowledge: DEFAULT_KNOWLEDGE,
    history: [],
    activeRun: null,
    changesSinceExport: 0,
  };

  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(
          PipelineProvider,
          null,
          React.createElement(AppShell, null, React.createElement(RakitVideo))
        )
      )
    ),
    {
      [STORAGE_KEY]: JSON.stringify(persisted),
      [TIMELINE_STORAGE_KEY]: JSON.stringify({
        activeProjectId: seededEdl.projectId,
        projects: { [seededEdl.projectId]: seededEdl },
      }),
    }
  );

  try {
    const text = () => harness.rootEl.textContent ?? '';
    const radios = () =>
      Array.from(
        harness.rootEl.querySelectorAll('input[name="rakit-voice-source"]')
      ) as HTMLInputElement[];
    assert.equal(radios().length, 2, 'Dua opsi radio sumber suara harus tampil di Rakit Video');
    assert.ok(text().includes('Pakai suara dari video generate'), 'Opsi suara video harus tampil');
    assert.ok(text().includes('Pakai suara ElevenLabs'), 'Opsi suara ElevenLabs harus tampil');
    // Kunci tidak ada -> default otomatis jatuh ke video (terkunci karena status diketahui).
    assert.equal(radios()[0].checked, true, 'Default otomatis harus suara video bila kunci tidak ada');
    assert.equal(radios()[1].checked, false);
    assert.ok(text().includes('Suara: Video'), 'Label timeline harus menunjukkan Suara: Video');

    // Pilih ElevenLabs -> tersimpan per episode (EDL), label timeline berubah.
    act(() => {
      radios()[1].click();
    });
    assert.equal(radios()[1].checked, true, 'Radio ElevenLabs harus aktif setelah dipilih');
    const saved = loadTimelineState();
    assert.equal(
      saved.projects['edl_voice_test']?.voiceSource,
      'elevenlabs',
      'Pilihan suara harus tersimpan di EDL episode ini, bukan global'
    );
    assert.ok(text().includes('Suara: ElevenLabs'), 'Label timeline harus menunjukkan Suara: ElevenLabs');

    // Gerbang ElevenLabs: kunci kosong -> ditolak jujur SEBELUM generate, tanpa memanggil TTS.
    const ttsBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Buat Semua TTS Narasi')
    );
    assert.ok(ttsBtn, 'Tombol Buat Semua TTS Narasi harus ada');
    await act(async () => {
      ttsBtn.click();
      await new Promise((r) => setTimeout(r, 50));
    });
    await waitForCondition(
      () => text().includes('Kunci ElevenLabs belum terdeteksi'),
      5000,
      30,
      'Gerbang harus menolak ElevenLabs bila kunci kosong'
    );

    // Kembali ke suara video -> TTS narasi diblokir jujur (suara ikut video).
    act(() => {
      radios()[0].click();
    });
    assert.equal(
      loadTimelineState().projects['edl_voice_test']?.voiceSource,
      'video',
      'Pilihan kembali ke video harus tersimpan per episode'
    );
    await act(async () => {
      ttsBtn.click();
      await new Promise((r) => setTimeout(r, 50));
    });
    await waitForCondition(
      () => text().includes('suara dari video generate'),
      5000,
      30,
      'TTS harus ditolak jujur bila episode memakai suara video'
    );
  } finally {
    harness.cleanup();
    clearTimelineState();
    clearProviderStatusCacheForTests();
    g.fetch = prevFetch;
  }
});

test('VideoStudio: opsi sumber suara per episode tampil — default otomatis ke video bila status kunci belum diperiksa', () => {
  clearTimelineState();
  clearProviderStatusCacheForTests();
  const harness = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        AgentTaskProvider,
        null,
        React.createElement(PipelineProvider, null, React.createElement(VideoStudio))
      )
    )
  );
  try {
    const text = () => harness.rootEl.textContent ?? '';
    const radios = () =>
      Array.from(
        harness.rootEl.querySelectorAll('input[name="studio-voice-source"]')
      ) as HTMLInputElement[];
    assert.equal(radios().length, 2, 'Dua opsi radio sumber suara harus tampil di Rencana Video');
    assert.ok(text().includes('Pakai suara dari video generate'), 'Opsi suara video harus tampil');
    assert.ok(text().includes('Pakai suara ElevenLabs'), 'Opsi suara ElevenLabs harus tampil');
    assert.equal(radios()[0].checked, true, 'Default otomatis harus suara video bila kunci belum diperiksa');
    assert.ok(
      text().includes('status kunci ElevenLabs belum diperiksa'),
      'UI harus jujur bahwa status kunci belum diperiksa, bukan diam-diam'
    );

    act(() => {
      radios()[1].click();
    });
    assert.equal(radios()[1].checked, true, 'Radio ElevenLabs harus aktif setelah dipilih');
    assert.ok(
      text().includes('Kembali ke otomatis'),
      'Pilihan eksplisit harus bisa dikembalikan ke otomatis'
    );
  } finally {
    harness.cleanup();
    clearTimelineState();
    clearProviderStatusCacheForTests();
  }
});
