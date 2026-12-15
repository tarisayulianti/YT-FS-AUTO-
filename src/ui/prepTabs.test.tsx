import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { AgentTaskProvider } from '../state/agentTaskContext';
import { STORAGE_KEY } from '../state/persistence';
import {
  appReducer,
  buildDefaultState,
  extractPersistedSnapshot,
  StoreProvider,
  type AppState,
} from '../state/store';
import { clearProviderStatusCacheForTests } from '../state/modelPolicyGuard';
import App from '../App';
import type { ChannelProfile } from '../../shared/schemas';
import { SAMPLE_PROFILE_FOR_TEST } from '../../shared/agentInputs';
import { ContentPackage, CONTENT_PACKAGE_STORAGE_KEY } from './pages/ContentPackage';
import { Ideas } from './pages/Ideas';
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

function renderInDom(
  element: React.ReactElement,
  options: { url?: string; seedStorage?: Record<string, string> } = {}
): DomHarness {
  assert.ok(createRootImpl, 'react-dom/client createRoot harus sudah terinisialisasi');
  clearProviderStatusCacheForTests();
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of GLOBAL_KEYS) {
    saved.set(key, g[key]);
  }
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: options.url ?? 'http://localhost:3000/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  for (const [k, v] of Object.entries(options.seedStorage ?? {})) {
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

function summaries(rootEl: HTMLElement): string[] {
  return Array.from(rootEl.querySelectorAll('details > summary')).map(
    (el) => (el.textContent ?? '').trim()
  );
}

test('PREP-TABS Sidebar: nomor 1-11 semua tab, urutan Persiapan 1-3, Ide & Rencana 4-5, Editor Video 6-7, Audit 8, Analitik 9, Pengaturan 10-11', () => {
  const h = renderInDom(React.createElement(App));
  try {
    const nav = h.rootEl.querySelector('#main-nav-sidebar nav');
    assert.ok(nav, 'Sidebar nav harus ada');
    // Tombol tooltip tidak punya teks; tombol nav berisi label + angka langkah.
    const navButtons = Array.from(nav.querySelectorAll('button')).filter((b) =>
      (b.textContent ?? '').trim()
    );
    const labels = navButtons
      .map((b) => (b.textContent ?? '').replace(/\d+$/, '').trim())
      .filter(Boolean);
    assert.deepEqual(labels, [
      'Paket Konten',
      'Setup Channel',
      'Referensi Gaya',
      'Ide & Kalender',
      'Rencana Video',
      'Aktor',
      'Rakit Video',
      'Audit Konten',
      'Analitik',
      'Pengetahuan',
      'Pengaturan Model',
    ]);
    // Angka langkah 1-11 tampil di samping tombol (bukan di dalam tombol),
    // supaya teks tombol tetap persis nama tabnya.
    const steps = Array.from(nav.querySelectorAll('span[data-step]')).map((s) =>
      Number(s.getAttribute('data-step'))
    );
    assert.deepEqual(
      steps,
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      'Semua tab harus bernomor 1-11 sesuai urutan sidebar'
    );
    const text = h.rootEl.textContent ?? '';
    assert.ok(labels.includes('Aktor'), 'Tab Aktor harus ada di sidebar (tidak yatim)');
    assert.ok(
      labels.indexOf('Aktor') > labels.indexOf('Rencana Video') &&
        labels.indexOf('Aktor') < labels.indexOf('Rakit Video'),
      'Tab Aktor harus ada di kelompok Editor Video, sebelum Rakit Video'
    );
    assert.ok(text.includes('— PERSIAPAN —'), 'Kelompok PERSIAPAN harus ada');
    assert.ok(text.includes('— IDE & RENCANA —'), 'Kelompok IDE & RENCANA harus ada');
    assert.ok(text.includes('— EDITOR VIDEO —'), 'Kelompok EDITOR VIDEO harus ada');
    assert.ok(text.includes('— PENGATURAN —'), 'Kelompok PENGATURAN harus ada');
    // Urutan tampil: label kelompok + tab di dalam nav, sesuai urutan DOM.
    const sequence = Array.from(nav.querySelectorAll('p, button'))
      .map((el) => (el.textContent ?? '').replace(/\d+$/, '').trim())
      .filter(Boolean);
    assert.deepEqual(sequence, [
      '— PERSIAPAN —',
      'Paket Konten',
      'Setup Channel',
      'Referensi Gaya',
      '— IDE & RENCANA —',
      'Ide & Kalender',
      'Rencana Video',
      '— EDITOR VIDEO —',
      'Aktor',
      'Rakit Video',
      'Audit Konten',
      'Analitik',
      '— PENGATURAN —',
      'Pengetahuan',
      'Pengaturan Model',
    ]);
  } finally {
    h.cleanup();
  }
});

function findNavButton(rootEl: HTMLElement, label: string): HTMLButtonElement {
  const nav = rootEl.querySelector('#main-nav-sidebar nav');
  assert.ok(nav, 'Sidebar nav harus ada');
  const found = Array.from(nav.querySelectorAll('button')).find((b) =>
    (b.textContent ?? '').replace(/\d+$/, '').trim() === label
  );
  assert.ok(found, `Tombol nav "${label}" harus ada`);
  return found as HTMLButtonElement;
}

function headerTitle(rootEl: HTMLElement): string {
  const h1 = rootEl.querySelector('header h1');
  assert.ok(h1, 'Header h1 harus ada');
  return (h1.textContent ?? '').trim();
}

test('PREP-TABS Hash: klik tab mengubah hash URL, reload balik ke tab terakhir, hash tak dikenal diabaikan', () => {
  const h = renderInDom(React.createElement(App));
  try {
    assert.equal(headerTitle(h.rootEl), 'Setup Channel', 'Tab awal tanpa hash: Setup Channel');
    act(() => {
      findNavButton(h.rootEl, 'Analitik').click();
    });
    assert.equal(headerTitle(h.rootEl), 'Analitik', 'Klik Analitik harus pindah tab');
    assert.equal(
      h.dom.window.location.hash,
      '#/tab/analytics',
      'Hash URL harus ikut tab aktif'
    );
    // Simulasi tombol kembali: hash diubah manual + hashchange.
    h.dom.window.location.hash = '#/tab/audit';
    act(() => {
      h.dom.window.dispatchEvent(new h.dom.window.Event('hashchange'));
    });
    assert.equal(headerTitle(h.rootEl), 'Audit Konten', 'Hashchange harus pindah tab');
    assert.equal(
      h.dom.window.location.hash,
      '#/tab/audit',
      'Hash harus tetap sesuai tab setelah hashchange'
    );
    // Hash tak dikenal: tab tidak boleh berubah / navigasi tidak rusak.
    h.dom.window.location.hash = '#/tab/ngawur';
    act(() => {
      h.dom.window.dispatchEvent(new h.dom.window.Event('hashchange'));
    });
    assert.equal(
      headerTitle(h.rootEl),
      'Audit Konten',
      'Hash tak dikenal harus diabaikan, tab tetap'
    );
  } finally {
    h.cleanup();
  }
});

test('PREP-TABS Hash: reload dengan hash #/tab/models langsung buka Pengaturan Model', () => {
  const h = renderInDom(React.createElement(App), {
    url: 'http://localhost:3000/#/tab/models',
  });
  try {
    assert.equal(
      headerTitle(h.rootEl),
      'Pengaturan Model',
      'Reload dengan hash models harus buka Pengaturan Model'
    );
  } finally {
    h.cleanup();
  }
});

const dramaProfileForTest: ChannelProfile = {
  ...structuredClone(SAMPLE_PROFILE_FOR_TEST),
  contentMode: 'drama_percintaan',
  niche: 'Drama percintaan',
};
const sainsProfileForTest: ChannelProfile = {
  ...structuredClone(SAMPLE_PROFILE_FOR_TEST),
  contentMode: 'faceless',
  niche: 'Sains dan fakta unik',
};

/** Seed localStorage: cerminan atas masih niche lama, workspace aktif sudah niche baru. */
function seedStaleTopProfile(): Record<string, string> {
  let state: AppState = buildDefaultState();
  state = appReducer(state, { type: 'SET_PROFILE', profile: dramaProfileForTest });
  state = appReducer(state, {
    type: 'ADD_CHANNEL_PROFILE',
    workspace: {
      id: 'profile-sains',
      name: 'Sains',
      profile: sainsProfileForTest,
      configured: true,
    },
  });
  const snap = extractPersistedSnapshot(state);
  snap.profile = structuredClone(dramaProfileForTest);
  snap.profileConfigured = true;
  return { [STORAGE_KEY]: JSON.stringify(snap) };
}

test('PREP-TABS Status profil satu suara: header niche ikut workspace aktif, bukan niche lama', async () => {
  const h = renderInDom(React.createElement(App), {
    seedStorage: seedStaleTopProfile(),
  });
  try {
    const header = h.rootEl.querySelector('header');
    assert.ok(header, 'Header harus ada');
    const headerText = header.textContent ?? '';
    assert.ok(
      headerText.includes('Sains dan fakta unik'),
      'Header harus tampil niche workspace aktif (Sains dan fakta unik)'
    );
    assert.ok(
      !headerText.includes('Drama percintaan'),
      'Header tidak boleh tampil niche lama dari cerminan atas'
    );
    // Halaman Rencana Video dimuat lazy: tunggu sampai kartu profil muncul.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    const card = h.rootEl.querySelector('section[aria-label="Konteks Channel Aktif"]');
    assert.ok(card, 'Kartu profil harus ada');
    const cardText = card.textContent ?? '';
    assert.ok(
      cardText.includes('Konteks Channel Aktif dari Setup Channel'),
      'Kartu harus menyatakan profil sudah disimpan'
    );
    assert.ok(
      cardText.includes('Sains dan fakta unik'),
      'Kartu harus tampil niche yang sama dengan header'
    );
    const text = h.rootEl.textContent ?? '';
    assert.ok(
      !text.includes('Profil Channel Belum Disimpan'),
      'Banner belum-disimpan tidak boleh muncul saat profil aktif sudah tersimpan'
    );
  } finally {
    h.cleanup();
  }
});

test('PREP-TABS Status profil satu suara: belum disimpan, header jujur Profil: Belum diatur', () => {
  const h = renderInDom(React.createElement(App));
  try {
    // Banner belum-disimpan memang disembunyikan di tab Setup Channel
    // sendiri: pindah dulu ke tab lain untuk memeriksanya.
    act(() => {
      findNavButton(h.rootEl, 'Ide & Kalender').click();
    });
    const text = h.rootEl.textContent ?? '';
    assert.ok(
      text.includes('Belum Ada Profil Channel'),
      'Banner belum-ada-profil harus muncul saat belum ada profil'
    );
    const header = h.rootEl.querySelector('header');
    assert.ok(header, 'Header harus ada');
    const headerText = header.textContent ?? '';
    assert.ok(
      headerText.includes('Profil: Belum diatur'),
      'Header harus jujur Profil: Belum diatur (soal profil, bukan model), bukan niche bawaan lama'
    );
    assert.ok(
      !headerText.includes('Sains dan fakta unik'),
      'Header tidak boleh tampil niche bawaan saat profil belum disimpan'
    );
  } finally {
    h.cleanup();
  }
});

test('PREP-TABS Status profil satu suara: Setup Channel belum disimpan tidak boleh bilang Sudah disimpan', () => {
  const h = renderInDom(withStore(React.createElement(SetupChannel)));
  try {
    const statusText = h.rootEl.textContent ?? '';
    assert.ok(
      statusText.includes('Belum ada profil channel'),
      'Install baru harus tampil keadaan kosong, bukan profil bawaan'
    );
    assert.ok(
      statusText.includes('Buat Profil Channel pertama'),
      'Tombol buat profil pertama harus ada'
    );
    assert.ok(
      !statusText.includes('Sains dan fakta unik'),
      'Profil bawaan Sains tidak boleh tampil'
    );
  } finally {
    h.cleanup();
  }
});

test('PREP-TABS Status profil satu suara: Setup Channel bilang Sudah disimpan setelah profil disimpan', () => {
  let state: AppState = buildDefaultState();
  state = appReducer(state, { type: 'SET_PROFILE', profile: dramaProfileForTest });
  const seed = { [STORAGE_KEY]: JSON.stringify(extractPersistedSnapshot(state)) };
  const h = renderInDom(withStore(React.createElement(SetupChannel)), {
    seedStorage: seed,
  });
  try {
    const statusLine = h.rootEl.querySelector('p[role="status"]');
    assert.ok(statusLine, 'Baris status setup harus ada');
    const statusText = statusLine.textContent ?? '';
    assert.ok(
      statusText.includes('Sudah disimpan'),
      'Status setup harus "Sudah disimpan" setelah profil disimpan'
    );
    assert.ok(
      !statusText.includes('Belum disimpan'),
      'Status setup tidak boleh bilang "Belum disimpan" setelah profil disimpan'
    );
  } finally {
    h.cleanup();
  }
});

test('PREP-TABS Paket Konten: banner tujuan, 3 kartu, pilih kartu tersimpan', () => {
  const h = renderInDom(withStore(React.createElement(ContentPackage)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Tab ini buat apa'), 'Banner "Tab ini buat apa" harus ada');
    assert.ok(
      text.includes('Pilih paket / jenis video yang mau lo buat.'),
      'Judul banner Paket Konten harus ada'
    );
    assert.ok(text.includes('Selesai kalau:'), 'Kriteria selesai harus ada');
    assert.ok(
      text.includes('Sudah pilih? Lanjut ke Setup Channel'),
      'Tombol utama lanjut ke Setup Channel harus ada'
    );
    for (const title of [
      'Shorts Drama Percintaan',
      'Shorts Fakta & Cerita',
      'Video Panjang Dokumenter',
    ]) {
      assert.ok(text.includes(title), `Kartu ${title} harus ada`);
    }
    assert.ok(
      summaries(h.rootEl).includes('Lihat detail teknis'),
      'Detail teknis harus dilipat'
    );

    // Pilih kartu kedua: tombolnya berubah jadi terpilih + tersimpan.
    const buttons = Array.from(h.rootEl.querySelectorAll('button'));
    const pickSecond = buttons.find(
      (b) => (b.textContent ?? '').trim() === 'Pilih paket ini'
    );
    assert.ok(pickSecond, 'Tombol "Pilih paket ini" harus ada');
    act(() => {
      pickSecond.click();
    });
    assert.equal(
      h.dom.window.localStorage.getItem(CONTENT_PACKAGE_STORAGE_KEY),
      'shorts-fakta',
      'Pilihan paket harus tersimpan di localStorage'
    );
    const afterText = h.rootEl.textContent ?? '';
    assert.ok(afterText.includes('Paket ini dipilih ✓'), 'Kartu terpilih harus bertanda ✓');
  } finally {
    h.dom.window.localStorage.removeItem(CONTENT_PACKAGE_STORAGE_KEY);
    h.cleanup();
  }
});

test('PREP-TABS SetupChannel: banner tujuan + tombol utama besar, tombol simpan bawah tetap ada', () => {
  const h = renderInDom(withStore(React.createElement(SetupChannel)));
  try {
    const createBtn = Array.from(h.rootEl.querySelectorAll('button')).find(
      (b) => (b.textContent ?? '').includes('Buat Profil Channel pertama')
    );
    assert.ok(createBtn, 'Tombol buat profil pertama harus ada');
    act(() => { createBtn.click(); });
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Tab ini buat apa'), 'Banner "Tab ini buat apa" harus ada');
    assert.ok(text.includes('Isi data channel lo.'), 'Judul banner Setup Channel harus ada');
    assert.ok(
      text.includes('Simpan data channel'),
      'Tombol utama besar di banner harus ada'
    );
    assert.ok(text.includes('Simpan Setup Channel'), 'Tombol simpan bawah harus tetap ada');
    assert.ok(
      summaries(h.rootEl).includes('Lihat detail teknis'),
      'Detail teknis harus dilipat'
    );
  } finally {
    h.cleanup();
  }
});

test('PREP-TABS Referensi Gaya: banner tujuan + tombol utama lanjut ke Ide & Kalender', () => {
  const h = renderInDom(withAgentTask(React.createElement(StyleReferences)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Tab ini buat apa'), 'Banner "Tab ini buat apa" harus ada');
    assert.ok(
      text.includes('Simpan contoh gaya video yang lo suka.'),
      'Judul banner Referensi Gaya harus ada'
    );
    assert.ok(
      text.includes('Belum ada gaya — Lanjut ke Ide & Kalender'),
      'Tombol utama lanjut harus ada'
    );
    assert.ok(
      summaries(h.rootEl).includes('Lihat detail teknis'),
      'Detail teknis harus dilipat'
    );
    assert.ok(text.includes('Tambah Referensi Gaya'), 'Form tambah referensi harus terlihat');
  } finally {
    h.cleanup();
  }
});

test('PREP-TABS Ide & Kalender: banner tujuan + tombol utama riset di banner', () => {
  const h = renderInDom(withAgentTask(React.createElement(Ideas)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Tab ini buat apa'), 'Banner "Tab ini buat apa" harus ada');
    assert.ok(
      text.includes('Pilih ide dan atur jadwal upload.'),
      'Judul banner Ide & Kalender harus ada'
    );
    const mainButtons = Array.from(h.rootEl.querySelectorAll('button')).filter(
      (b) => (b.textContent ?? '').trim() === 'Hasilkan Ide & Kalender'
    );
    assert.ok(mainButtons.length >= 1, 'Tombol utama riset harus ada');
    assert.ok(
      mainButtons.some((b) => b.getAttribute('form') === 'ideas-research-form'),
      'Tombol utama di banner harus terhubung ke form riset'
    );
  } finally {
    h.cleanup();
  }
});
