import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { AgentTaskProvider } from '../state/agentTaskContext';
import { PipelineProvider } from '../state/pipelineContext';
import { STORAGE_KEY } from '../state/persistence';
import { StoreProvider } from '../state/store';
import { clearProviderStatusCacheForTests } from '../state/modelPolicyGuard';
import { Analytics } from './pages/Analytics';
import { Audit } from './pages/Audit';
import { Knowledge } from './pages/Knowledge';
import { ModelSettings } from './pages/ModelSettings';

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
  seed?: Record<string, unknown>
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
  if (seed) {
    w.localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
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

function summaries(rootEl: HTMLElement): string[] {
  return Array.from(rootEl.querySelectorAll('details > summary')).map(
    (el) => (el.textContent ?? '').trim()
  );
}

function withStore(page: React.ReactElement): React.ReactElement {
  return React.createElement(StoreProvider, null, page);
}

function withAgentTask(page: React.ReactElement): React.ReactElement {
  return React.createElement(
    StoreProvider,
    null,
    React.createElement(AgentTaskProvider, null, page)
  );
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

test('DUA LAYAR ModelSettings: Koneksi dulu lalu Model, tanpa borongan, autosave jujur', async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevFetch = g.fetch;
  g.fetch = (() =>
    Promise.resolve(new Response('{}', { status: 404 }))) as typeof fetch;
  const h = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(PipelineProvider, null, React.createElement(ModelSettings))
    )
  );
  try {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    let text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Pengaturan Model'), 'Judul tab harus ada');
    assert.ok(text.includes('Hubungkan provider dulu'), 'Layar pertama harus Koneksi');
    for (const prov of ['Gemini','ElevenLabs','Mock']) {
      assert.ok(text.includes(prov), `Baris provider ${prov} harus ada di layar Koneksi`);
    }
    assert.ok(text.includes('Hubungkan'), 'Tombol Hubungkan harus ada');
    assert.ok(!text.includes('Atur Semua'), 'Atur borongan harus hilang');
    assert.ok(!text.includes('Peta alur'), 'Peta besar harus hilang');
    assert.ok(!text.includes('Tab ini buat apa?'), 'Banner penjelas lama harus hilang');
    act(() => { findButton(h.rootEl, 'Model').click(); });
    text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Setiap model yang diganti langsung dites'), 'Layar Model harus menyatakan tes per model');
    assert.ok(text.includes('Teks') && text.includes('Pendukung') && text.includes('Produksi'), 'Daftar harus punya kelompok teks, pendukung, produksi');
    for (const tugas of ['Orkestrator','Periset','Penulis Naskah','Pengarah Visual','Packaging & SEO','Kepatuhan','Analis Performa','Analis Gaya Visual','Gambar Kunci','Image-to-Video','Dialog','SFX','Musik','Narasi']) {
      assert.ok(text.includes(tugas), `Baris ${tugas} harus ada di daftar`);
    }
    assert.ok(!text.includes('Atur 8 Agent Sekaligus'), 'Kotak atur sekaligus permanen harus hilang');
    assert.ok(!text.includes('Gambar & Video'), 'Lipatan Gambar & Video lama harus hilang');
    assert.ok(!text.includes('Model aktif saat ini'), 'Kotak ringkasan duplikat harus hilang');
    assert.ok(
      text.includes('Tersimpan otomatis'),
      'Layar Model harus menyatakan autosave jujur'
    );
    assert.equal(
      text.includes('Simpan semua pengaturan model'),
      false,
      'Tombol Simpan semua palsu harus sudah dihapus'
    );
    assert.equal(
      text.includes('Simpan suara narasi'),
      false,
      'Tombol Simpan TTS palsu harus sudah dihapus'
    );
    assert.equal(
      text.includes('Simpan Periset'),
      false,
      'Tombol Simpan per agent palsu harus sudah dihapus'
    );
    assert.ok(
      text.includes('belum ada eksekutor'),
      'Baris Image-to-Video harus berlabel jujur belum ada eksekutor'
    );
    assert.equal(h.rootEl.querySelectorAll('select').length, 0, 'Daftar padat tidak boleh punya dropdown');
    act(() => { findButton(h.rootEl, 'Koneksi').click(); });
    assert.ok(
      (h.rootEl.textContent ?? '').includes('bisa diputus dari app'),
      'Layar Koneksi harus menyatakan koneksi dari server bisa diputus dari app'
    );
    act(() => { findButton(h.rootEl, 'Model').click(); });
    // Klik baris tugas membuka layar pilih model khusus tugas itu.
    act(() => { findButton(h.rootEl, 'Orkestrator').click(); });
    const detailText = h.rootEl.textContent ?? '';
    assert.ok(detailText.includes('Semua tugas'), 'Layar tugas harus punya tombol kembali');
    assert.ok(h.rootEl.querySelector('input[aria-label="Cari model untuk Orkestrator"]'), 'Layar tugas harus punya kolom cari model');
    assert.ok(summaries(h.rootEl).includes('Detail teknis'), 'Teknis tugas harus dilipat di layar tugas');
    assert.ok(h.rootEl.querySelector('[role="dialog"]'), 'Klik baris harus membuka panel kecil');
  } finally {
    h.cleanup();
    if (prevFetch === undefined) delete g.fetch;
    else g.fetch = prevFetch;
  }
});

test('REFACTOR Audit: banner "Tab ini buat apa", satu tombol utama, pengaturan lanjutan dilipat', () => {
  const h = renderInDom(withAgentTask(React.createElement(Audit)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Tab ini buat apa?'), 'Banner penjelas harus ada');
    assert.ok(text.includes('Jalankan Audit'), 'Tombol utama audit harus tetap ada');
    assert.ok(
      summaries(h.rootEl).includes('Pengaturan lanjutan (opsional)'),
      'Profil gaya pembanding harus dilipat di "Pengaturan lanjutan (opsional)"'
    );
    assert.ok(
      summaries(h.rootEl).includes('Tambah video manual / eksternal'),
      'Tambah video manual harus tetap dilipat'
    );
  } finally {
    h.cleanup();
  }
});

test('AUDIT-D6: hasil audit menampilkan video yang diaudit + tanggal, label jujur teks-bukan-video, dan riwayat audit lama', () => {
  const auditOutput = { findings: [], perVideo: [], variationScore: 90 };
  const lastAudit = {
    agentId: 'compliance',
    model: 'mock-sim-v1',
    latencyMs: 1,
    output: auditOutput,
  };
  const seed = {
    lastAudit,
    auditHistory: [
      {
        id: 'audit-baru',
        createdAt: '2026-12-11T10:00:00.000Z',
        videos: [
          {
            title: 'Video Baru Diaudit',
            summary: 'ringkasan video baru',
            platform: 'youtube_shorts',
            date: '2026-12-10',
          },
        ],
        result: lastAudit,
      },
      {
        id: 'audit-lama',
        createdAt: '2026-12-09T10:00:00.000Z',
        videos: [
          {
            title: 'Video Lama Diaudit',
            summary: 'ringkasan video lama',
            platform: 'youtube_shorts',
            date: '2026-12-08',
          },
        ],
        result: {
          agentId: 'compliance',
          model: 'mock-sim-v1',
          latencyMs: 1,
          output: auditOutput,
        },
      },
    ],
  };
  const h = renderInDom(withAgentTask(React.createElement(Audit)), seed);
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(
      text.includes('Video Baru Diaudit'),
      'Hasil cek terakhir harus menampilkan judul video yang diaudit'
    );
    assert.ok(
      text.includes('2026-12-10'),
      'Hasil cek terakhir harus menampilkan tanggal video yang diaudit'
    );
    assert.ok(
      text.includes('Diaudit: 2026-12-11'),
      'Hasil cek terakhir harus menampilkan tanggal audit'
    );
    assert.ok(
      text.includes('bukan video sungguhan'),
      'Hasil audit harus jujur: dinilai dari ringkasan teks, bukan video sungguhan'
    );
    assert.ok(
      text.includes('Riwayat audit (1)'),
      'Hasil audit lama harus tetap tampil di riwayat, bukan tertimpa tanpa jejak'
    );
    assert.ok(
      text.includes('Video Lama Diaudit') && text.includes('2026-12-08'),
      'Riwayat audit harus menampilkan judul + tanggal video audit lama'
    );
  } finally {
    h.cleanup();
  }
});

test('REFACTOR Analytics: banner "Tab ini buat apa", satu tombol utama, teknis tetap dilipat', () => {
  const h = renderInDom(withAgentTask(React.createElement(Analytics)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Tab ini buat apa?'), 'Banner penjelas harus ada');
    assert.ok(text.includes('Data diisi manual'), 'Penjelasan data manual harus ada di banner');
    assert.ok(text.includes('Analisis Performa'), 'Tombol utama analisis harus tetap ada');
    const s = summaries(h.rootEl);
    assert.ok(
      s.includes('Atur ambang validasi niche'),
      'Ambang validasi niche harus tetap dilipat'
    );
    assert.ok(s.includes('Lihat detail teknis'), 'JSON mentah harus tetap dilipat');
  } finally {
    h.cleanup();
  }
});

test('REFACTOR Knowledge: banner "Tab ini buat apa", tombol utama per aturan tetap ada', () => {
  const h = renderInDom(withStore(React.createElement(Knowledge)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Tab ini buat apa?'), 'Banner penjelas harus ada');
    assert.ok(
      text.includes('Tandai Terverifikasi Hari Ini'),
      'Tombol utama per aturan harus tetap ada'
    );
    const s = summaries(h.rootEl);
    assert.ok(s.includes('Lihat detail teknis'), 'Transparansi harus tetap dilipat');
    assert.ok(s.includes('Lihat isi blok'), 'Isi tiap blok harus tetap dilipat');
  } finally {
    h.cleanup();
  }
});

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

test('Batch A item 8: Pengetahuan bisa tambah blok baru, hapus blok, dan tandai semua terverifikasi hari ini', () => {
  const h = renderInDom(withStore(React.createElement(Knowledge)));
  try {
    const today = new Date().toISOString().slice(0, 10);
    assert.ok(
      (h.rootEl.textContent ?? '').includes('8 blok pengetahuan'),
      'Status awal harus 8 blok'
    );

    // Tambah blok baru lewat form.
    act(() => {
      findButton(h.rootEl, 'Tambah blok baru').click();
    });
    const titleInput = h.rootEl.querySelector('#kb-new-title') as HTMLInputElement;
    const contentInput = h.rootEl.querySelector('#kb-new-content') as HTMLTextAreaElement;
    assert.ok(titleInput, 'Form tambah blok harus tampil');
    setInputValue(titleInput, 'Aturan hook baru');
    setInputValue(contentInput, 'Hook harus menyebut konflik di 3 detik pertama.');
    act(() => {
      findButton(h.rootEl, 'Simpan blok baru').click();
    });
    assert.ok(
      (h.rootEl.textContent ?? '').includes('9 blok pengetahuan'),
      'Setelah tambah, status harus 9 blok'
    );
    assert.ok(
      (h.rootEl.textContent ?? '').includes('Aturan hook baru'),
      'Judul blok baru harus tampil di daftar'
    );

    // Hapus blok baru: klik Hapus lalu konfirmasi.
    const deleteButtons = Array.from(h.rootEl.querySelectorAll('button')).filter((b) =>
      (b.textContent ?? '').trim() === 'Hapus'
    );
    assert.ok(deleteButtons.length > 0, 'Tombol Hapus per blok harus ada');
    act(() => {
      deleteButtons[deleteButtons.length - 1].click();
    });
    assert.ok(
      (h.rootEl.textContent ?? '').includes('Yakin hapus?'),
      'Klik Hapus harus minta konfirmasi dulu'
    );
    act(() => {
      findButton(h.rootEl, 'Yakin hapus?').click();
    });
    assert.ok(
      (h.rootEl.textContent ?? '').includes('8 blok pengetahuan'),
      'Setelah hapus, status kembali 8 blok'
    );
    assert.equal(
      (h.rootEl.textContent ?? '').includes('Aturan hook baru'),
      false,
      'Blok yang dihapus tidak boleh tampil lagi'
    );

    // Tandai semua terverifikasi hari ini.
    act(() => {
      findButton(h.rootEl, 'Tandai semua terverifikasi hari ini').click();
    });
    assert.ok(
      (h.rootEl.textContent ?? '').includes('0 perlu ditinjau ulang'),
      'Setelah tandai semua, tidak ada blok yang perlu ditinjau ulang'
    );
    assert.ok(
      (h.rootEl.textContent ?? '').includes(today),
      'Tanggal verifikasi hari ini harus tampil'
    );
  } finally {
    h.cleanup();
  }
});

function analyticsEntrySeed(id: string, title: string): Record<string, unknown> {
  return {
    id,
    recordedAt: '2026-12-11T00:00:00.000Z',
    title,
    platform: 'youtube_shorts',
    views: 15400,
    impressions: 5000,
    ctrPercent: 6,
    avgViewPercent: 25,
    retentionEarlyPercent: 45,
    durationSec: 45,
  };
}

test('ANALYTICS-7: tanpa data, satu tombol analisis nonaktif + alasan di sebelahnya', () => {
  const h = renderInDom(withAgentTask(React.createElement(Analytics)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.equal(
      findButton(h.rootEl, 'Analisis Performa').disabled,
      true,
      'Tombol Analisis Performa harus nonaktif bila tidak ada data tempelan maupun catatan'
    );
    assert.equal(
      text.includes('Analisis dari catatan tersimpan'),
      false,
      'Tidak boleh ada lagi tombol kedua "Analisis dari catatan tersimpan" — satu jalur saja'
    );
    assert.ok(
      text.includes('Belum bisa dianalisis'),
      'Alasan tombol nonaktif harus tampil di sebelah tombol'
    );
    assert.ok(
      text.includes('tombol Analisis Performa di bawah isian nonaktif'),
      'Status harus jujur menyebut tombol nonaktif'
    );
  } finally {
    h.cleanup();
  }
});

test('ANALYTICS-7: 1 catatan tersimpan — tombol aktif + label data tipis', () => {
  const h = renderInDom(
    withAgentTask(React.createElement(Analytics)),
    { analyticsEntries: [analyticsEntrySeed('m1', 'Video A')] }
  );
  try {
    const text = h.rootEl.textContent ?? '';
    assert.equal(
      findButton(h.rootEl, 'Analisis Performa').disabled,
      false,
      'Tombol Analisis Performa harus aktif bila ada catatan tersimpan'
    );
    assert.ok(
      text.includes('Data tipis: baru 1 dari minimal 3 video'),
      'Label jujur data tipis harus tampil untuk 1 catatan'
    );
    assert.ok(
      text.includes('hanya gambaran awal'),
      'Label harus jujur bahwa 1 video hanya gambaran awal, bukan pola'
    );
  } finally {
    h.cleanup();
  }
});

test('ANALYTICS-7: 3 catatan tersimpan — label cukup membandingkan', () => {
  const h = renderInDom(
    withAgentTask(React.createElement(Analytics)),
    {
      analyticsEntries: [
        analyticsEntrySeed('m1', 'Video A'),
        analyticsEntrySeed('m2', 'Video B'),
        analyticsEntrySeed('m3', 'Video C'),
      ],
    }
  );
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(
      text.includes('3 catatan performa tersimpan — cukup untuk membandingkan antar video.'),
      'Label harus jujur menyebut 3 catatan cukup untuk perbandingan'
    );
    assert.equal(
      text.includes('Data tipis'),
      false,
      'Label data tipis tidak boleh tampil bila sudah 3 catatan'
    );
  } finally {
    h.cleanup();
  }
});

async function clickAnalyticsButtonAndCaptureRun(
  harness: { rootEl: HTMLElement },
  buttonText: string
): Promise<Record<string, any> | null> {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevFetch = g.fetch;
  let captured: Record<string, any> | null = null;
  let resolveRun!: (res: Response) => void;
  g.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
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
      captured = JSON.parse(String(init?.body ?? '{}')) as Record<string, any>;
      return new Promise<Response>((resolve) => {
        resolveRun = resolve;
      });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  try {
    await act(async () => {
      findButton(harness.rootEl, buttonText).click();
      await new Promise((r) => setTimeout(r, 50));
    });
    // Selesaikan run yang tertunda SELAGI DOM masih hidup, supaya alur
    // task (termasuk gerbang Analis yang menolak output kosong) selesai
    // sebelum cleanup — kalau tidak, aktivitas async-nya jalan setelah
    // JSDOM ditutup dan memicu "window is not defined".
    if (resolveRun) {
      await act(async () => {
        resolveRun(
          new Response(
            JSON.stringify({
              agentId: 'analyst',
              output: {},
              model: 'mock',
              providerId: 'mock',
              isMock: true,
              latencyMs: 1,
            }),
            { status: 200 }
          )
        );
        await new Promise((r) => setTimeout(r, 50));
      });
    }
    return captured;
  } finally {
    if (prevFetch === undefined) delete g.fetch;
    else g.fetch = prevFetch;
  }
}

test('ANALYTICS-7: tombol utama tanpa tempelan memakai CSV catatan tersimpan (2 video)', async () => {
  const h = renderInDom(
    withAgentTask(React.createElement(Analytics)),
    {
      analyticsEntries: [
        analyticsEntrySeed('m1', 'Video A'),
        analyticsEntrySeed('m2', 'Video B'),
      ],
    }
  );
  try {
    const captured = await clickAnalyticsButtonAndCaptureRun(
      h,
      'Analisis Performa'
    );
    assert.ok(captured, 'Klik tombol harus memanggil /api/agent/run');
    assert.equal(captured?.agentId, 'analyst');
    const metricsText = String(captured?.input?.metricsText ?? '');
    assert.ok(
      metricsText.includes('Video A') && metricsText.includes('Video B'),
      'metricsText harus berisi judul catatan tersimpan'
    );
    assert.ok(
      metricsText.includes('45%') && metricsText.includes('25%') && metricsText.includes('6%'),
      'metricsText harus berisi angka catatan tersimpan (retensi/APV/CTR)'
    );
  } finally {
    h.cleanup();
  }
});

test('ANALYTICS-7: tombol utama tanpa tempelan memakai catatan tersimpan', async () => {
  const h = renderInDom(
    withAgentTask(React.createElement(Analytics)),
    { analyticsEntries: [analyticsEntrySeed('m1', 'Video A')] }
  );
  try {
    const captured = await clickAnalyticsButtonAndCaptureRun(h, 'Analisis Performa');
    assert.ok(captured, 'Klik tombol utama harus memanggil /api/agent/run');
    const metricsText = String(captured?.input?.metricsText ?? '');
    assert.ok(
      metricsText.includes('Video A') && metricsText.includes('45%'),
      'Tombol utama tanpa teks tempelan harus memakai CSV catatan tersimpan'
    );
  } finally {
    h.cleanup();
  }
});
