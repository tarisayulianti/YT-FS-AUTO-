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
import { StoreProvider } from '../state/store';
import { clearTimelineState, loadTimelineState, saveTimelineState, upsertEdlInTimelineState } from '../state/timelineEngine';
import { saveAsset, listAssetsForProject } from '../state/assetManager';
import { resolveTargetRenderDimensions, EdlProjectSchema } from '../../shared/edl';
import { runRenderedVideoQc, validateRenderedOutput } from '../../shared/renderQc';
import type { RenderRunnerFn } from '../render/ffmpegRenderer';
import { AppShell } from './components/AppShell';
import { ModelSettings } from './pages/ModelSettings';
import { RakitVideo } from './pages/RakitVideo';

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
    assert.ok((harness.rootEl.textContent ?? '').includes('5. Subtitle (SRT & ASS)'));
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

test('ModelSettings menampilkan kartu Konfigurasi Model TTS OpenRouter tanpa default model hardcoded', async () => {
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
    const ttsModelInput = harness.dom.window.document.getElementById(
      'ms-tts-model'
    ) as HTMLInputElement;
    assert.ok(ttsModelInput, 'Input ID Model TTS OpenRouter harus tersedia di ModelSettings');
    assert.equal(ttsModelInput.value, '', 'Tidak boleh ada model TTS yang di-hardcode');
    act(() => {
      setFormControlValue(ttsModelInput, 'openai/gpt-4o-mini-tts');
    });
    assert.equal(ttsModelInput.value, 'openai/gpt-4o-mini-tts');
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

test('RakitVideo Tahap 3: render progress -> validasi -> QC PASS -> MP4 preview -> Export Center & status stale EDL', async () => {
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
    assert.equal(mp4DownloadAfter.disabled, false);

    // Export Center: unduh MP4 & EDL JSON berjalan tanpa error
    const edlJsonBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Unduh EDL (.json)')
    ) as HTMLButtonElement;
    assert.ok(edlJsonBtn && !edlJsonBtn.disabled);
    act(() => {
      mp4DownloadAfter.click();
      edlJsonBtn.click();
    });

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

test('RakitVideo Tahap 3: menolak output yang gagal validasi (tanpa audio), menampilkan QC REJECT, dan tetap menonaktifkan unduhan MP4', async () => {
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
    assert.equal(doc.querySelector('video[aria-label="Pemutar hasil render MP4"]'), null);

    const mp4Btn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Unduh Video (.mp4)')
    ) as HTMLButtonElement;
    assert.equal(mp4Btn.disabled, true);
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

test('ModelSettings: Semua Mock mengatur provider TTS ke mock, bertahan saat reload, dan kembali ke OpenRouter memulihkan model lama', async () => {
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
    return new Response(JSON.stringify({ error: { message: '404' } }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const harness = renderInDom(
    React.createElement(StoreProvider, null, React.createElement(ModelSettings))
  );

  let savedJsonAfterMock = '';
  try {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    const doc = harness.dom.window.document;
    const providerSelect = doc.getElementById('ms-tts-provider') as HTMLSelectElement;
    const modelInput = doc.getElementById('ms-tts-model') as HTMLInputElement;
    assert.ok(providerSelect && modelInput);
    assert.ok(
      Array.from(providerSelect.options).some((o) => o.value === 'mock'),
      'Pilihan provider Mock (Simulasi) harus tersedia di Konfigurasi TTS'
    );

    // 1. User isi model OpenRouter
    act(() => {
      setFormControlValue(modelInput, 'openai/gpt-4o-mini-tts');
    });
    assert.equal(modelInput.value, 'openai/gpt-4o-mini-tts');

    // 2. Klik preset "Semua Mock (Simulasi)" -> TTS provider menjadi 'mock', model lama tetap tersimpan
    const allMockBtn = Array.from(harness.rootEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Semua Mock (Simulasi)')
    )!;
    assert.ok(allMockBtn);
    await act(async () => {
      allMockBtn.click();
      await new Promise((r) => setTimeout(r, 580));
    });

    assert.equal(providerSelect.value, 'mock');
    assert.equal(modelInput.value, 'openai/gpt-4o-mini-tts');
    savedJsonAfterMock = harness.dom.window.localStorage.getItem(STORAGE_KEY) ?? '';
    assert.ok(savedJsonAfterMock.includes('"providerId":"mock"'));
    assert.ok(savedJsonAfterMock.includes('"model":"openai/gpt-4o-mini-tts"'));
  } finally {
    harness.cleanup();
  }

  // 3. Simulasi reload dari localStorage: tetap mock, lalu kembali ke openrouter -> model lama langsung pulih
  const reloadHarness = renderInDom(
    React.createElement(StoreProvider, null, React.createElement(ModelSettings)),
    { [STORAGE_KEY]: savedJsonAfterMock }
  );

  try {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    const doc2 = reloadHarness.dom.window.document;
    const providerSelect2 = doc2.getElementById('ms-tts-provider') as HTMLSelectElement;
    const modelInput2 = doc2.getElementById('ms-tts-model') as HTMLInputElement;
    assert.equal(providerSelect2.value, 'mock');
    assert.equal(modelInput2.value, 'openai/gpt-4o-mini-tts');

    act(() => {
      setFormControlValue(providerSelect2, 'openrouter');
    });
    assert.equal(providerSelect2.value, 'openrouter');
    assert.equal(modelInput2.value, 'openai/gpt-4o-mini-tts');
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
  g.fetch = async (url: string | URL | Request) => {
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
      await new Promise((r) => setTimeout(r, 120));
    });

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

    const doc = harness.dom.window.document;
    const providerSelect = doc.getElementById('ms-tts-provider') as HTMLSelectElement;
    const modelInput = doc.getElementById('ms-tts-model') as HTMLInputElement;
    const voiceInput = doc.getElementById('ms-tts-voice') as HTMLInputElement;
    assert.ok(providerSelect && modelInput && voiceInput);
    assert.ok(
      Array.from(providerSelect.options).some((o) => o.value === 'elevenlabs'),
      'Pilihan provider ElevenLabs harus tersedia di dropdown Provider TTS'
    );

    // Pastikan agent LLM TIDAK punya opsi elevenlabs
    const agentSelects = Array.from(doc.querySelectorAll('select')).filter(
      (sel) => sel.id !== 'ms-tts-provider' && sel.id !== 'ms-tts-format'
    );
    assert.equal(
      agentSelects.some((sel) => Array.from(sel.options).some((o) => o.value === 'elevenlabs')),
      false,
      'Agent LLM dilarang memilih elevenlabs'
    );

    // Pilih provider elevenlabs -> default Voice ID & model terisi, label berubah
    act(() => {
      setFormControlValue(providerSelect, 'elevenlabs');
    });
    assert.equal(providerSelect.value, 'elevenlabs');
    assert.equal(modelInput.value, 'eleven_multilingual_v2');
    assert.equal(voiceInput.value, 'zvwdXkM826FoslKWg6qW');

    const voiceLabel = doc.querySelector('label[for="ms-tts-voice"]');
    assert.equal(voiceLabel?.textContent?.trim(), 'Voice ID ElevenLabs');

    // User mengganti Voice ID & model -> tersimpan ke localStorage
    await act(async () => {
      setFormControlValue(voiceInput, 'customVoiceId98765432');
      setFormControlValue(modelInput, 'eleven_turbo_v2_5');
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
    await act(async () => {
      await waitForCondition(
        () => reloadHarness.dom.window.document.getElementById('ms-tts-provider') !== null,
        3000,
        20,
        'Waiting for ModelSettings provider select after reload'
      );
    });
    const doc2 = reloadHarness.dom.window.document;
    const providerSelect2 = doc2.getElementById('ms-tts-provider') as HTMLSelectElement;
    const modelInput2 = doc2.getElementById('ms-tts-model') as HTMLInputElement;
    const voiceInput2 = doc2.getElementById('ms-tts-voice') as HTMLInputElement;
    assert.equal(providerSelect2.value, 'elevenlabs');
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
      model: 'eleven_multilingual_v2',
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
      model: 'eleven_multilingual_v2',
      voice: '',
      format: 'mp3',
    },
  };
  let emptyVoiceFetchCalls = 0;
  g.fetch = async () => {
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

