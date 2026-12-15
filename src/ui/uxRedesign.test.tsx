import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { AgentTaskProvider } from '../state/agentTaskContext';
import { PipelineProvider } from '../state/pipelineContext';
import { StoreProvider } from '../state/store';
import { clearProviderStatusCacheForTests } from '../state/modelPolicyGuard';
import { Actors } from './pages/Actors';
import { Analytics } from './pages/Analytics';
import { Audit } from './pages/Audit';
import { Ideas } from './pages/Ideas';
import { Knowledge } from './pages/Knowledge';
import { ModelSettings } from './pages/ModelSettings';
import { SetupChannel } from './pages/SetupChannel';
import { StyleReferences } from './pages/StyleReferences';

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

function renderInDom(element: React.ReactElement): DomHarness {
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

test('UX-REDESIGN SetupChannel: ada status simpan, preset dilipat, tombol utama tetap ada', () => {
  const h = renderInDom(withStore(React.createElement(SetupChannel)));
  try {
    act(() => { Array.from(h.rootEl.querySelectorAll('button')).find((b) => (b.textContent ?? '').includes('Buat Profil Channel pertama'))?.click(); });
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Status setup:'), 'Harus ada baris status setup');
    assert.ok(
      summaries(h.rootEl).includes('Lihat preset cepat'),
      'Preset cepat harus dilipat di "Lihat preset cepat"'
    );
    assert.ok(text.includes('Simpan Setup Channel'), 'Tombol utama Simpan harus tetap ada');
  } finally {
    h.cleanup();
  }
});

test('UX-REDESIGN Ideas: ada status riset, provider & ide lama dilipat, tombol utama tetap ada', () => {
  const h = renderInDom(withAgentTask(React.createElement(Ideas)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Status riset:'), 'Harus ada baris status riset');
    const s = summaries(h.rootEl);
    assert.ok(s.includes('Lihat detail teknis'), 'Provider/model harus dilipat');
    assert.ok(
      s.includes('Ide lama yang sudah dibuat (opsional)'),
      'Daftar ide lama harus dilipat'
    );
    assert.ok(text.includes('Hasilkan Ide & Kalender'), 'Tombol utama riset harus tetap ada');
  } finally {
    h.cleanup();
  }
});

test('UX-REDESIGN Actors: tombol utama Simpan Aktor tetap ada', () => {
  const h = renderInDom(withStore(React.createElement(Actors)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Perpustakaan Aktor'), 'Judul halaman harus ada');
    assert.ok(text.includes('Simpan Aktor'), 'Tombol utama Simpan Aktor harus tetap ada');
  } finally {
    h.cleanup();
  }
});

test('UX-REDESIGN Audit: ada status pilihan video, tambah manual dilipat, tombol utama tetap ada', () => {
  const h = renderInDom(withAgentTask(React.createElement(Audit)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Status audit:'), 'Harus ada baris status audit');
    assert.ok(
      summaries(h.rootEl).includes('Tambah video manual / eksternal'),
      'Tambah video manual harus dilipat'
    );
    assert.ok(text.includes('Jalankan Audit'), 'Tombol utama audit harus tetap ada');
  } finally {
    h.cleanup();
  }
});

test('UX-REDESIGN Analytics: ada status, ambang & JSON mentah dilipat, tombol utama tetap ada', () => {
  const h = renderInDom(withAgentTask(React.createElement(Analytics)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Status:'), 'Harus ada baris status analitik');
    const s = summaries(h.rootEl);
    assert.ok(
      s.includes('Atur ambang validasi niche'),
      'Ambang validasi niche harus dilipat'
    );
    assert.ok(s.includes('Lihat detail teknis'), 'JSON mentah harus dilipat');
    assert.ok(text.includes('Analisis Performa'), 'Tombol utama analisis harus tetap ada');
  } finally {
    h.cleanup();
  }
});

test('UX-REDESIGN Knowledge: ada status, transparansi & isi blok dilipat', () => {
  const h = renderInDom(withStore(React.createElement(Knowledge)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Status:'), 'Harus ada baris status pengetahuan');
    const s = summaries(h.rootEl);
    assert.ok(s.includes('Lihat detail teknis'), 'Transparansi harus dilipat');
    assert.ok(s.includes('Lihat isi blok'), 'Isi tiap blok harus dilipat');
  } finally {
    h.cleanup();
  }
});

test('UX-REDESIGN StyleReferences: ada status, form tambah & editor tetap terlihat', () => {
  const h = renderInDom(withAgentTask(React.createElement(StyleReferences)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Status:'), 'Harus ada baris status gaya');
    assert.ok(text.includes('Tambah Referensi Gaya'), 'Form tambah referensi harus terlihat');
    assert.ok(text.includes('Profil Gaya Tersimpan'), 'Editor profil gaya harus terlihat');
  } finally {
    h.cleanup();
  }
});

test('DUA LAYAR ModelSettings: Koneksi provider, Model 14 tugas, tanpa borongan/dropdown', async () => {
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
    assert.ok(text.includes('Koneksi') && text.includes('Model'), 'Dua layar Koneksi + Model harus ada');
    for (const prov of ['Gemini','Claude (login)','ElevenLabs','Mock']) {
      assert.ok(text.includes(prov), `Provider ${prov} harus ada di layar Koneksi`);
    }
    assert.ok(!text.includes('OpenRouter') && !text.includes('Nous'), 'OpenRouter & Nous harus hilang dari Koneksi');
    assert.ok(!text.includes('Atur Semua'), 'Atur borongan harus hilang');
    assert.ok(!text.includes('Seimbang'), 'Mode borongan harus hilang');
    const modelTab = Array.from(h.rootEl.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').trim() === 'Model'
    ) as HTMLButtonElement;
    assert.ok(modelTab, 'Tab Model harus ada');
    act(() => { modelTab.click(); });
    text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Teks') && text.includes('Produksi'), 'Kelompok tugas harus tampil di layar Model'); assert.ok(!text.includes('Alur teks'), 'Peta alur besar harus hilang');
    const rows = Array.from(h.rootEl.querySelectorAll('button')).filter((b) =>
      (b.getAttribute('aria-label') ?? '').startsWith('Buka pengaturan ')
    );
    assert.equal(rows.length, 14, 'Daftar harus berisi 8 agent + 5 slot produksi + Narasi');
    assert.ok(rows.every((b) => b.getAttribute('data-task-status')), 'Tiap baris harus punya titik status');
    assert.deepEqual(
      rows.map((b) => b.getAttribute('aria-label')),
      [
        'Buka pengaturan Periset',
        'Buka pengaturan Penulis Naskah',
        'Buka pengaturan Pengarah Visual',
        'Buka pengaturan Packaging & SEO',
        'Buka pengaturan Kepatuhan',
        'Buka pengaturan Orkestrator',
        'Buka pengaturan Analis Performa',
        'Buka pengaturan Analis Gaya Visual',
        'Buka pengaturan Gambar Kunci',
        'Buka pengaturan Image-to-Video',
        'Buka pengaturan Dialog',
        'Buka pengaturan SFX',
        'Buka pengaturan Musik',
        'Buka pengaturan Narasi',
      ],
      'Urutan baris tugas harus persis'
    );
    for (const hilang of [
      'Atur 8 Agent Sekaligus',
      'Gambar & Video',
      'Model aktif saat ini',
      'Tab ini buat apa?',
      'Preset Cepat',
      'Auto-Konfigurasi Model Cerdas',
      'Pakai untuk agent',
      'Pakai Semua Agent',
      'Katalog Model Live',
    ]) {
      assert.ok(!text.includes(hilang), `Susunan lama "${hilang}" harus hilang`);
    }
    assert.equal(h.rootEl.querySelectorAll('select').length, 0, 'Tidak boleh ada dropdown di daftar padat');
    assert.ok(rows.every((b) => b.className.includes('h-7')), 'Baris tugas harus tipis 28px (h-7), bukan kotak besar');
    assert.ok(!text.includes('Alur teks'), 'Peta simpul besar harus hilang');
  } finally {
    h.cleanup();
    if (prevFetch === undefined) delete g.fetch;
    else g.fetch = prevFetch;
  }
});

test('DUA LAYAR ModelSettings: hubungkan provider, ganti model langsung dites satu-satu, tanpa borongan', async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevFetch = g.fetch;
  const provider = (id: string, available: boolean) => ({
    id, name: id, keyDetected: available, available, tested: false,
    statusNote: available ? 'ok' : 'kunci belum ada',
    capabilities: { jsonSchema: true, jsonObject: true, search: true, video: false, image: true },
  });
  let modelTestCalls: string[] = [];
  let connectCalls: string[] = [];
  let orDisabled = false;
  let disconnectCalls: string[] = [];
  let reconnectCalls: string[] = [];
  g.fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/disconnect')) {
      disconnectCalls.push(u);
      orDisabled = true;
      return new Response(JSON.stringify({
        ok: true, providerId: 'openrouter', connectionSource: 'disabled',
        message: 'Koneksi diputus dari app. Klik Sambungkan ulang untuk menghidupkannya lagi.',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/reconnect')) {
      reconnectCalls.push(u);
      orDisabled = false;
      return new Response(JSON.stringify({
        ok: true, providerId: 'openrouter', connectionSource: 'server', latencyMs: 33,
        message: 'Koneksi OpenRouter berhasil.',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/connect')) {
      connectCalls.push(u);
      return new Response(JSON.stringify({
        ok: true, providerId: 'gemini', connectionSource: 'app', latencyMs: 42,
        message: 'Koneksi Gemini berhasil.',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/api/providers/test')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
      modelTestCalls.push(body.model ?? '');
      return new Response(JSON.stringify({
        ok: true, providerId: 'openrouter', model: body.model, latencyMs: 123,
        isMock: false, message: 'Model merespons OK.',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/api/providers/status')) {
      return new Response(JSON.stringify({
        providers: [
          { ...provider('mock', true), connectionSource: 'mock' },
          orDisabled ? { ...provider('gemini', false), connectionSource: 'disabled' } : orDisabled ? { ...provider('gemini', false), connectionSource: 'disabled' } : { ...provider('gemini', true), connectionSource: 'app' },
          orDisabled
            ? { ...provider('openrouter', false), connectionSource: 'disabled' }
            : { ...provider('openrouter', true), connectionSource: 'server' },
          { ...provider('nous', false), connectionSource: 'none' },
          { ...provider('claude-login', true), name: 'Claude (login)', connectionSource: 'login', statusNote: 'Terhubung via login langganan Claude (pro) di VM, tanpa API key.' },
        ],
        elevenLabs: { keyConfigured: false, connectionSource: 'none', available: false, statusNote: 'belum' },
        nousOAuthEnabled: false,
        dailyCallsUsed: 0, dailyCallCap: 300,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/api/providers/openrouter/models')) {
      return new Response(JSON.stringify({
        providerId: 'openrouter', fetchedAt: '2026-12-14T00:00:00.000Z',
        models: [
          { id: 'vendor/paid-model', name: 'Paid Model', isFree: false },
          { id: 'meta/muse-ember-1.1:free', name: 'Muse Ember', isFree: true, reasoningMandatory: true },
        ],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 404 });
  };
  const h = renderInDom(
    React.createElement(StoreProvider, null, React.createElement(PipelineProvider, null, React.createElement(ModelSettings)))
  );
  const clickByLabel = (aria: string) => {
    const btn = Array.from(h.rootEl.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') === aria
    ) as HTMLButtonElement;
    assert.ok(btn, `Tombol "${aria}" harus ada`);
    act(() => { btn.click(); });
  };
  const clickByText = (text: string) => {
    const btn = Array.from(h.rootEl.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes(text)
    ) as HTMLButtonElement;
    assert.ok(btn, `Tombol "${text}" harus ada`);
    act(() => { btn.click(); });
    return btn;
  };
  try {
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    let text = h.rootEl.textContent ?? '';
    // Layar 1 Koneksi: status per provider, tanpa borongan.
    assert.ok(text.includes('Gemini') && text.includes('Terhubung'), 'Layar Koneksi harus menyatakan Gemini terhubung');
    assert.ok(text.includes('Claude (login)'), 'Baris Claude (login) harus ada di Koneksi');
    assert.ok(!text.includes('OpenRouter') && !text.includes('Nous'), 'OpenRouter & Nous hilang dari Koneksi');
    assert.ok(text.includes('kunci dari app'), 'Sumber koneksi app harus jujur');
    assert.ok(!text.includes('Atur Semua') && !text.includes('Seimbang'), 'Borongan harus hilang');
    // Hubungkan Gemini: kolom kunci password + Simpan & Tes.
    clickByText('Hubungkan');
    const keyInput = h.rootEl.querySelector('input[aria-label="Kunci API ElevenLabs"]') as HTMLInputElement;
    assert.ok(keyInput, 'Kolom kunci ElevenLabs harus muncul di tempat');
    assert.equal(keyInput.type, 'password', 'Kolom kunci harus password');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(keyInput), 'value'
      )?.set;
      setter?.call(keyInput, 'kunci-tes-palsu-123');
      keyInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    clickByText('Simpan & Tes');
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    assert.equal(connectCalls.length, 1, 'Simpan & Tes harus memanggil endpoint connect sekali');
    text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Koneksi Gemini berhasil') || text.includes('Koneksi ElevenLabs berhasil'), 'Hasil tes koneksi harus tampil');

    // Putuskan Gemini: berhasil tanpa error, status berubah,
    // jalan Sambungkan ulang tampil, lalu pulih.
    clickByText('Putuskan');
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    assert.equal(disconnectCalls.length, 1, 'Putuskan harus memanggil endpoint disconnect sekali');
    text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Diputus dari app'), 'Status harus berubah jadi diputus dari app');
    assert.ok(!text.includes('tidak bisa diputus'), 'Tidak boleh ada lagi penolakan putus koneksi server');
    clickByText('Sambungkan ulang');
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    assert.equal(reconnectCalls.length, 1, 'Sambungkan ulang harus memanggil endpoint reconnect sekali');
    text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Terhubung'), 'Sesudah sambung ulang kembali terhubung');

    // Layar 2 Model.
    clickByText('Model');

    // Layar pilih model Orkestrator: gratis dulu, label Mikir dulu, klik = kepakai.
    clickByLabel('Buka pengaturan Orkestrator');
    text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Semua tugas'), 'Layar tugas harus punya tombol kembali');
    assert.ok(h.rootEl.querySelector('[role="dialog"]'), 'Panel kecil tugas harus terbuka');
    assert.ok((h.rootEl.querySelector('[role="dialog"]')?.innerHTML ?? '').includes('sm:w-[22rem]'), 'Panel tugas harus kecil 22rem, bukan panel raksasa');
    assert.equal(h.rootEl.querySelectorAll('select').length, 0, 'Panel tugas tidak boleh punya dropdown');
    assert.ok(h.rootEl.querySelector('input[aria-label="Cari model untuk Orkestrator"]'), 'Kolom cari harus ada');
    assert.ok(text.includes('Google Gemini'), 'Chip provider Gemini tampil di atas panel');
    assert.ok(!text.includes('OpenRouter') && !text.includes('Nous'), 'Chip OpenRouter/Nous hilang');
    clickByLabel('Pakai model claude-haiku-5-5 untuk Orkestrator');
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Claude Haiku') || text.includes('claude-haiku-5-5'), 'Model terpilih harus tampil di layar tugas');
    assert.deepEqual(modelTestCalls, ['claude-haiku-5-5'], 'Ganti model harus langsung dites satu model itu saja');
    assert.ok(text.includes('berhasil dites'), 'Hasil tes model harus tampil di tempat');
    assert.ok(h.rootEl.querySelector('[data-model-test="ok"]'), 'Banner tes model berhasil harus ada');
    clickByText('Semua tugas');
    text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Claude Haiku') || text.includes('claude-haiku-5-5'), 'Baris tugas harus menampilkan model baru Orkestrator');

    // Provider per slot dibatasi di layar masing-masing.
    clickByLabel('Buka pengaturan Gambar Kunci');
    const keyframeChips = Array.from(h.rootEl.querySelectorAll('button')).map((b) => b.textContent ?? '');
    assert.ok(keyframeChips.some((t) => t.includes('Google Gemini')), 'Chip provider gambar kunci harus kelihatan');
    assert.ok(!keyframeChips.some((t) => t.includes('OpenRouter') || t.trim().startsWith('Nous')), 'Chip OpenRouter/Nous hilang dari gambar kunci');
    assert.ok(
      !keyframeChips.some((t) => t.trim().startsWith('ElevenLabs')),
      'ElevenLabs tidak boleh muncul di slot gambar'
    );
    clickByText('Semua tugas');
    clickByLabel('Buka pengaturan Dialog');
    const dialogueChips = Array.from(h.rootEl.querySelectorAll('button'))
      .map((b) => (b.textContent ?? '').trim())
      .filter((t) => t.startsWith('ElevenLabs') || t.startsWith('Mock'));
    assert.ok(dialogueChips.some((t) => t.startsWith('ElevenLabs')), 'Slot dialog harus punya chip ElevenLabs');
    assert.ok(dialogueChips.some((t) => t.startsWith('Mock')), 'Slot dialog harus punya chip Mock');
    clickByText('Semua tugas');
    clickByLabel('Buka pengaturan Orkestrator');
    assert.ok(
      !Array.from(h.rootEl.querySelectorAll('button')).some((b) =>
        (b.textContent ?? '').includes('OpenRouter')
      ),
      'Chip OpenRouter harus hilang dari panel agent'
    );
  } finally {
    h.cleanup();
    if (prevFetch === undefined) delete g.fetch; else g.fetch = prevFetch;
  }
});

test('TOMBOL Pengaturan Model satu-satu: chip provider di atas, konfirmasi, cari, pilih, Tes, tutup, Koneksi', async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevFetch = g.fetch;
  const provider = (id: string, available: boolean) => ({
    id, name: id, keyDetected: available, available, tested: false,
    statusNote: available ? 'ok' : 'kunci belum ada',
    capabilities: { jsonSchema: true, jsonObject: true, search: true, video: true, image: true },
  });
  const calls: string[] = [];
  let orDisabled = false;
  g.fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const json = (obj: unknown) =>
      new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/disconnect')) { calls.push('disconnect'); orDisabled = true; return json({ ok: true, providerId: 'openrouter', connectionSource: 'disabled', message: 'Diputus dari app.' }); }
    if (u.includes('/reconnect')) { calls.push('reconnect'); orDisabled = false; return json({ ok: true, providerId: 'openrouter', connectionSource: 'server', latencyMs: 10, message: 'Koneksi OpenRouter berhasil.' }); }
    if (u.includes('/connect')) { calls.push('connect'); return json({ ok: true, providerId: 'elevenlabs', connectionSource: 'app', latencyMs: 10, message: 'Koneksi ElevenLabs berhasil.' }); }
    if (u.includes('/api/providers/test')) { calls.push(`test:${String(body.providerId)}:${String(body.model)}`); return json({ ok: true, providerId: body.providerId, model: body.model, latencyMs: 10, isMock: false, message: 'Model merespons OK.' }); }
    if (u.includes('/api/agent/test')) { calls.push('agent-test'); return json({ agentId: 'style_analyst', providerId: 'gemini', model: 'gemini-4-hydrogen', latencyMs: 10, output: { oneLineSummary: 'ok' } }); }
    if (u.includes('/api/providers/status')) {
      return json({
        providers: [
          { ...provider('mock', true), connectionSource: 'mock' },
          orDisabled ? { ...provider('gemini', false), connectionSource: 'disabled' } : { ...provider('gemini', true), connectionSource: 'app' },
          orDisabled
            ? { ...provider('openrouter', false), connectionSource: 'disabled' }
            : { ...provider('openrouter', true), connectionSource: 'server' },
          { ...provider('nous', false), connectionSource: 'none' },
          { ...provider('claude-login', true), name: 'Claude (login)', connectionSource: 'login', statusNote: 'Terhubung via login langganan Claude (pro) di VM, tanpa API key.' },
        ],
        elevenLabs: { keyConfigured: false, connectionSource: 'none', available: false, statusNote: 'belum' },
        nousOAuthEnabled: false, dailyCallsUsed: 0, dailyCallCap: 300,
      });
    }
    if (u.includes('/models')) {
      return json({ providerId: 'openrouter', fetchedAt: '2026-12-14T00:00:00.000Z', models: [
        { id: 'google/gemma-4-31b-it:free', name: 'Gemma 4 31B', isFree: true },
        { id: 'meta/muse-ember-1.1:free', name: 'Muse Ember', isFree: true },
      ] });
    }
    return new Response('{}', { status: 404 });
  };
  const h = renderInDom(
    React.createElement(StoreProvider, null, React.createElement(PipelineProvider, null, React.createElement(ModelSettings)))
  );
  const wait = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 150)); }); };
  const buttons = () => Array.from(h.rootEl.querySelectorAll('button')) as HTMLButtonElement[];
  const byText = (text: string) => {
    const b = buttons().find((x) => (x.textContent ?? '').trim() === text || (x.textContent ?? '').includes(text));
    assert.ok(b, `Tombol "${text}" harus ada`);
    return b;
  };
  const click = (b: HTMLButtonElement) => act(() => { b.click(); });
  const chip = (text: string) => {
    const b = buttons().find((x) => (x.textContent ?? '').trim().startsWith(text));
    assert.ok(b, `Chip "${text}" harus ada`);
    return b;
  };
  try {
    await wait();
    // Layar Koneksi: Hubungkan (ElevenLabs) -> Batal; Tes; Putuskan; Sambungkan ulang.
    assert.ok((h.rootEl.textContent ?? '').includes('Koneksi'), 'Layar Koneksi tampil');
    click(byText('Hubungkan'));
    assert.ok(h.rootEl.querySelector('input[type="password"]'), 'Hubungkan membuka kolom kunci');
    click(byText('Batal'));
    assert.ok(!h.rootEl.querySelector('input[type="password"]'), 'Batal menutup kolom kunci');
    click(byText('Tes'));
    await wait();
    assert.ok(calls.some((c) => c.startsWith('test:')), 'Tombol Tes Koneksi memanggil tes provider');
    click(byText('Putuskan'));
    await wait();
    assert.ok(calls.includes('disconnect'), 'Putuskan memanggil disconnect');
    assert.ok((h.rootEl.textContent ?? '').includes('Diputus dari app'), 'Status diputus tampil');
    click(byText('Segarkan'));
    await wait();
    click(byText('Sambungkan ulang'));
    await wait();
    assert.ok(calls.includes('reconnect'), 'Sambungkan ulang memanggil reconnect');

    // Layar Model -> Analis Gaya Visual (kasus user: masih OpenRouter Gemma).
    click(byText('Model'));
    const openBtn = buttons().find((b) => b.getAttribute('aria-label') === 'Buka pengaturan Analis Gaya Visual');
    assert.ok(openBtn, 'Baris Analis Gaya Visual ada');
    click(openBtn);
    const dialog = h.rootEl.querySelector('[role="dialog"]');
    assert.ok(dialog, 'Panel tugas terbuka');
    // Chip provider terlihat di atas, TIDAK di dalam Detail teknis.
    for (const name of ['Google Gemini', 'Claude (login)', 'Mock']) {
      const c = chip(name);
      assert.ok(!c.closest('details'), `Chip ${name} tidak boleh tersembunyi di Detail teknis`);
    }
    assert.ok((dialog.textContent ?? '').includes('Provider'), 'Label Provider jelas');
    assert.equal(chip('Google Gemini').getAttribute('aria-pressed'), 'true', 'Awalnya Gemini terpilih (default baru)');
    assert.ok(!buttons().some((b) => (b.textContent ?? '').includes('OpenRouter')), 'Chip OpenRouter hilang');
    assert.ok(!buttons().some((b) => (b.textContent ?? '').trim().startsWith('Nous')), 'Chip Nous hilang');

    // Klik Mock tanpa konfirmasi: tidak berganti; Batal: tetap Gemini.
    click(chip('Mock'));
    assert.ok((h.rootEl.textContent ?? '').includes('Lanjut ganti'), 'Konfirmasi Lanjut ganti tampil di tempat sama');
    assert.equal(chip('Google Gemini').getAttribute('aria-pressed'), 'true', 'Tanpa konfirmasi provider lama tetap terpilih');
    assert.equal(chip('Mock').getAttribute('aria-pressed'), 'false', 'Chip pending tidak tampak berganti');
    click(byText('Batal'));
    assert.ok(!(h.rootEl.textContent ?? '').includes('Lanjut ganti'), 'Batal menutup konfirmasi');
    assert.equal(chip('Google Gemini').getAttribute('aria-pressed'), 'true', 'Sesudah Batal tetap Gemini');

    // Klik Mock + Lanjut ganti, lalu kembali Gemini: model bawaan + tes otomatis.
    click(chip('Mock'));
    click(byText('Lanjut ganti'));
    await wait();
    assert.equal(chip('Mock').getAttribute('aria-pressed'), 'true', 'Sesudah konfirmasi Mock terpilih');
    click(chip('Google Gemini'));
    click(byText('Lanjut ganti'));
    await wait();
    assert.equal(chip('Google Gemini').getAttribute('aria-pressed'), 'true', 'Sesudah konfirmasi Gemini terpilih');
    assert.ok(calls.includes('test:gemini:gemini-4-hydrogen'), 'Ganti provider langsung mengetes model bawaan Gemini');
    // Ganti ke Claude (login): chip + model bawaan sonnet langsung dites.
    click(chip('Claude (login)'));
    click(byText('Lanjut ganti'));
    await wait();
    assert.equal(chip('Claude (login)').getAttribute('aria-pressed'), 'true', 'Chip Claude terpilih');
    assert.ok(calls.includes('test:claude-login:claude-sonnet-5-5'), 'Ganti ke Claude langsung mengetes model bawaan');
    assert.ok((h.rootEl.textContent ?? '').includes('Claude Opus 5.5'), 'Daftar model Claude tampil');
    click(chip('Google Gemini'));
    click(byText('Lanjut ganti'));
    await wait();
    assert.ok(h.rootEl.querySelector('[data-model-test="ok"]'), 'Banner tes model berhasil tampil');

    // Cari model + pilih model.
    const search = h.rootEl.querySelector('input[aria-label="Cari model untuk Analis Gaya Visual"]') as HTMLInputElement;
    assert.ok(search, 'Kolom cari model ada');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(search), 'value')?.set;
      setter?.call(search, 'flash');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const pick = buttons().find((b) => (b.getAttribute('aria-label') ?? '').includes('gemini-2.5-flash'));
    assert.ok(pick, 'Hasil cari menampilkan model flash');
    click(pick);
    await wait();
    assert.ok(calls.includes('test:gemini:gemini-2.5-flash'), 'Pilih model langsung dites');

    // Tombol Tes agent di header panel.
    click(byText('Tes'));
    await wait();
    assert.ok(calls.includes('agent-test'), 'Tombol Tes menjalankan tes agent');

    // Chip provider lain satu-satu: Mock, Nous, Kustom, kembali Gemini.
    for (const name of ['Mock', 'Google Gemini']) {
      click(chip(name));
      const confirm = buttons().find((b) => (b.textContent ?? '').includes('Lanjut ganti'));
      if (confirm) click(confirm);
      await wait();
      assert.equal(chip(name).getAttribute('aria-pressed'), 'true', `Chip ${name} terpilih sesudah konfirmasi`);
    }

    // Tutup panel.
    click(byText('Semua tugas'));
    assert.ok(!h.rootEl.querySelector('[role="dialog"]'), 'Tutup panel kembali ke daftar tugas');
    // Layar Koneksi lagi.
    click(byText('Koneksi'));
    assert.ok((h.rootEl.textContent ?? '').includes('Hubungkan'), 'Layar Koneksi tampil lagi');
    assert.equal(h.rootEl.querySelectorAll('select').length, 0, 'Dropdown 0');
  } finally {
    h.cleanup();
    if (prevFetch === undefined) delete g.fetch; else g.fetch = prevFetch;
  }
});
