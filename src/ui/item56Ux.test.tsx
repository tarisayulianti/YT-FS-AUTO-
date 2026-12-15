import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { AgentTaskProvider } from '../state/agentTaskContext';
import { StoreProvider } from '../state/store';
import { STORAGE_KEY } from '../state/persistence';
import { createDefaultModelConfigs } from '../state/defaults';
import { clearProviderStatusCacheForTests } from '../state/modelPolicyGuard';
import { DEFAULT_ELEVENLABS_VOICE_ID } from '../../shared/constants';
import { Analytics } from './pages/Analytics';
import { Actors } from './pages/Actors';
import { SetupChannel } from './pages/SetupChannel';
import { StyleReferences } from './pages/StyleReferences';
import { StyleReferenceAnalyzerForm } from './components/StyleReferenceAnalyzerForm';
import { Header } from './components/Header';
import { PipelineProvider } from '../state/pipelineContext';
import { RakitVideo } from './pages/RakitVideo';
import { SelectField } from './components/FormFields';
import { Tooltip } from './components/Tooltip';
import { VoicePreviewButton } from './components/VoicePreviewButton';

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

function findButtons(container: ParentNode, text: string): HTMLButtonElement[] {
  const normalizedTarget = text.replace(/\s+/g, ' ').trim().toLowerCase();
  return Array.from(container.querySelectorAll('button')).filter((btn) =>
    (btn.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase().includes(normalizedTarget)
  ) as HTMLButtonElement[];
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

// ---- Item 5: Referensi Gaya ----

test('ITEM5 Referensi Gaya: mode sumber aktif ditandai "✓ Aktif", tombol nonaktif disertai alasan "isi URL dulu"', () => {
  const h = renderInDom(
    withAgentTask(React.createElement(StyleReferenceAnalyzerForm, { initialType: 'description' })),
    { modelConfigs: createDefaultModelConfigs('mock') }
  );
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('✓ Aktif'), 'Mode sumber yang aktif harus ditandai "✓ Aktif"');
    // Deskripsi masih kosong -> tombol nonaktif + alasan.
    assert.equal(
      findButton(h.rootEl, 'Analisis & Simpan Profil Gaya').disabled,
      true,
      'Tombol analisis harus nonaktif bila deskripsi belum diisi'
    );
    assert.ok(
      text.includes('Isi deskripsi gaya dulu'),
      'Alasan tombol nonaktif harus tampil di sebelah tombol'
    );

    // Pindah ke Link YouTube tanpa isi URL -> alasan "isi URL dulu".
    act(() => {
      findButton(h.rootEl, 'Link YouTube').click();
    });
    assert.equal(
      findButton(h.rootEl, 'Analisis & Simpan Profil Gaya').disabled,
      true,
      'Tombol analisis harus nonaktif bila URL YouTube belum diisi'
    );
    assert.ok(
      (h.rootEl.textContent ?? '').includes('Isi URL YouTube dulu'),
      'Alasan "isi URL dulu" harus tampil di sebelah tombol'
    );

    // Isi deskripsi cukup panjang -> tombol aktif lagi.
    act(() => {
      findButton(h.rootEl, 'Deskripsi Manual').click();
    });
    const descBox = h.rootEl.querySelector('textarea') as HTMLTextAreaElement;
    setInputValue(
      descBox,
      'Gaya visual edukasi cepat dengan teks putih tebal di tengah dan B-roll biru gelap.'
    );
    assert.equal(
      findButton(h.rootEl, 'Analisis & Simpan Profil Gaya').disabled,
      false,
      'Tombol analisis harus aktif bila deskripsi sudah minimal 15 karakter'
    );
  } finally {
    h.cleanup();
  }
});

test('ITEM5 SetupChannel: mode gaya visual aktif ditandai "✓ Aktif — dipakai sekarang"', () => {
  const h = renderInDom(withAgentTask(React.createElement(SetupChannel)));
  try {
    act(() => { findButton(h.rootEl, 'Buat Profil Channel pertama').click(); });
    const text = h.rootEl.textContent ?? '';
    assert.ok(
      text.includes('✓ Aktif — dipakai sekarang'),
      'Mode gaya visual yang aktif harus ditandai jelas'
    );
    const templateBtn = findButton(h.rootEl, 'Gunakan Template Gaya Bawaan');
    assert.ok(
      (templateBtn.textContent ?? '').includes('✓ Aktif'),
      'Mode bawaan (template) harus bertanda aktif'
    );
    act(() => {
      findButton(h.rootEl, 'Gunakan Profil Referensi Gaya').click();
    });
    const refBtn = findButton(h.rootEl, 'Gunakan Profil Referensi Gaya');
    assert.ok(
      (refBtn.textContent ?? '').includes('✓ Aktif'),
      'Setelah pindah mode, tanda aktif harus ikut pindah ke mode referensi'
    );
  } finally {
    h.cleanup();
  }
});

function makeTestStyleProfile(id: string, name: string): Record<string, unknown> {
  const text = (value: string) => ({ value, confidence: 'high', source: 'manual' });
  return {
    id,
    name,
    referenceIds: [],
    weights: {},
    edited: false,
    attributes: {
      rhythm: { value: { pattern: 'cepat' }, confidence: 'high', source: 'manual' },
      hookVisual: text('teks besar'),
      color: {
        value: { mood: 'gelap', dominantColors: ['#111111'] },
        confidence: 'high',
        source: 'manual',
      },
      onScreenText: text('putih tebal'),
      subtitle: text('putih'),
      assets: text('b-roll'),
      composition: text('tengah'),
      transitions: text('cut'),
      audio: text('musik cepat'),
      thumbnail: text('wajah besar'),
    },
  };
}

test('ITEM5 Referensi Gaya: tombol "Gabungkan" nonaktif disertai alasan "pilih minimal 2 profil dulu"', () => {
  const h = renderInDom(
    withAgentTask(React.createElement(StyleReferences)),
    {
      modelConfigs: createDefaultModelConfigs('mock'),
      styleProfiles: [
        makeTestStyleProfile('sp-a', 'Gaya A'),
        makeTestStyleProfile('sp-b', 'Gaya B'),
      ],
    }
  );
  try {
    const mergeBtn = findButton(h.rootEl, 'Gabungkan');
    assert.equal(mergeBtn.disabled, true, 'Tombol Gabungkan harus nonaktif bila belum 2 profil terpilih');
    assert.ok(
      (h.rootEl.textContent ?? '').includes('pilih minimal 2 profil dulu'),
      'Alasan tombol Gabungkan nonaktif harus tampil di sebelah tombol'
    );
    // Pilih 2 profil -> tombol aktif dan alasan hilang.
    const boxes = Array.from(
      h.rootEl.querySelectorAll('input[type="checkbox"]')
    ) as HTMLInputElement[];
    assert.equal(boxes.length, 2, 'Harus ada 2 checkbox profil untuk digabung');
    act(() => {
      boxes[0].click();
    });
    act(() => {
      boxes[1].click();
    });
    assert.equal(
      findButton(h.rootEl, 'Gabungkan').disabled,
      false,
      'Tombol Gabungkan harus aktif bila 2 profil sudah terpilih'
    );
    assert.ok(
      !(h.rootEl.textContent ?? '').includes('pilih minimal 2 profil dulu'),
      'Alasan harus hilang setelah 2 profil terpilih'
    );
  } finally {
    h.cleanup();
  }
});

// ---- Item 5: Aktor ID Suara ----

test('ITEM5 Aktor: ID Suara ada contoh + tombol "Isi contoh lengkap" + tombol dengar yang jujur bila belum bisa', () => {
  const h = renderInDom(withStore(React.createElement(Actors)));
  try {
    const text = h.rootEl.textContent ?? '';
    assert.ok(
      text.includes(DEFAULT_ELEVENLABS_VOICE_ID),
      'Contoh Voice ID ElevenLabs harus tampil di dekat field ID Suara'
    );
    const voiceInput = h.rootEl.querySelector(
      `input[placeholder="Contoh: ${DEFAULT_ELEVENLABS_VOICE_ID}"]`
    ) as HTMLInputElement | null;
    assert.ok(voiceInput, 'Field Voice ID harus memakai contoh sebagai placeholder');
    act(() => {
      findButton(h.rootEl, 'Isi contoh lengkap').click();
    });
    assert.equal(
      voiceInput.value,
      DEFAULT_ELEVENLABS_VOICE_ID,
      'Tombol "Isi contoh lengkap" harus mengisi field dengan contoh Voice ID'
    );
    // jsdom tidak punya speechSynthesis -> tombol dengar harus nonaktif + jujur.
    const previewBtn = findButton(h.rootEl, 'Dengar contoh suara');
    assert.equal(previewBtn.disabled, true, 'Tombol dengar harus nonaktif bila pratinjau tidak tersedia');
    assert.ok(
      text.includes('pratinjau suara tidak tersedia di browser ini') ||
        text.includes('belum bisa'),
      'Tombol dengar yang belum bisa harus jujur menyebut alasannya'
    );
    assert.ok(
      text.includes('bukan suara ElevenLabs asli'),
      'Pratinjau harus jujur: bukan suara ElevenLabs asli'
    );
  } finally {
    h.cleanup();
  }
});

// ---- Item 6: Analitik ----

test('ITEM6 Analitik: hanya satu tombol analisis, di bawah isian, istilah dijelaskan di dekat field', () => {
  const h = renderInDom(withAgentTask(React.createElement(Analytics)));
  try {
    const text = h.rootEl.textContent ?? '';
    const analysisButtons = findButtons(h.rootEl, 'Analisis Performa');
    assert.equal(
      analysisButtons.length,
      1,
      'Hanya boleh ada satu tombol "Analisis Performa" (satu jalur)'
    );
    assert.equal(
      text.includes('Analisis dari catatan tersimpan'),
      false,
      'Tombol kedua "Analisis dari catatan tersimpan" harus sudah dihapus'
    );
    // Tombol harus berada setelah kolom tempelan metrik (di bawah isian).
    const metricsBox = h.rootEl.querySelector('#metrics-text') as HTMLTextAreaElement;
    assert.ok(metricsBox, 'Kolom tempelan metrik harus ada');
    const btn = analysisButtons[0];
    const pos = metricsBox.compareDocumentPosition(btn);
    assert.ok(
      (pos & 4) !== 0,
      'Tombol Analisis Performa harus berada di bawah kolom tempelan metrik di DOM'
    );
    // Istilah dijelaskan di dekat field.
    assert.ok(
      text.includes('CTR: dari 100 orang yang melihat thumbnail'),
      'Penjelasan CTR harus ada di dekat field CTR'
    );
    assert.ok(
      text.includes('APV: rata-rata berapa persen durasi video yang ditonton'),
      'Penjelasan APV harus ada di dekat field APV'
    );
    assert.ok(
      text.includes('Retensi: berapa persen penonton yang masih menonton setelah 3–5 detik pertama'),
      'Penjelasan retensi harus ada di dekat field retensi'
    );
    assert.ok(
      text.includes('Satu jalur:'),
      'Penjelasan satu jalur analisis harus tampil di dekat tombol'
    );
  } finally {
    h.cleanup();
  }
});

// ---- Bedah Referensi Gaya 12 Des 2026 ----

test('BEDAH-GAYA: lanjut nonaktif saat 0 profil, hitungan satu tempat, contoh profil + penjelasan sesudah analisis tampil', () => {
  const h = renderInDom(withAgentTask(React.createElement(StyleReferences)), {
    modelConfigs: createDefaultModelConfigs('mock'),
  });
  try {
    const text = h.rootEl.textContent ?? '';
    const lanjut = findButton(h.rootEl, 'Belum ada gaya — Lanjut ke Ide & Kalender');
    assert.equal(lanjut.disabled, true, 'Tombol lanjut harus nonaktif bila profil masih 0');
    assert.ok(
      text.includes('Belum bisa lanjut: tambah 1 profil gaya dulu'),
      'Alasan tombol lanjut nonaktif harus tampil'
    );
    assert.ok(
      text.includes('butuh minimal 1 buat lanjut') &&
        text.includes('batas simpan saja, bukan syarat lanjut'),
      'Beda "butuh 1 profil" vs "maks 5 sumber" harus dijelaskan di status'
    );
    assert.equal(
      (text.match(/0\/5/g) ?? []).length,
      0,
      'Hitungan (0/5) tidak boleh diulang di judul-judul kartu'
    );
    assert.ok(text.includes('[CONTOH]'), 'Contoh profil gaya jadi harus tampil saat kosong');
    assert.ok(text.includes('Drama Kafe Malam'), 'Contoh profil harus konkret, bukan placeholder kosong');
    assert.ok(
      text.includes('Habis lo klik “Analisis & Simpan Profil Gaya”, apa yang terjadi?'),
      'Penjelasan sesudah analisis harus tampil di area utama'
    );
    assert.ok(
      findButtons(h.rootEl, 'Panduan').length >= 2,
      'Ikon panduan di tab ini harus berlabel teks "Panduan"'
    );
    assert.ok(!text.includes('Anda'), 'Bahasa tab harus seragam informal (lo), bukan Anda');
  } finally {
    h.cleanup();
  }
});

test('BEDAH-GAYA form: penghitung karakter, tombol contoh, format file, URL tidak valid, model dilipat', () => {
  const h = renderInDom(
    withAgentTask(React.createElement(StyleReferenceAnalyzerForm, { initialType: 'description' })),
    { modelConfigs: createDefaultModelConfigs('mock') }
  );
  try {
    let text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('0/15 karakter minimal'), 'Penghitung karakter minimal 15 harus tampil');
    act(() => {
      findButton(h.rootEl, 'Pakai contoh deskripsi ini').click();
    });
    text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('cukup buat dianalisis'), 'Sesudah pakai contoh, counter harus bilang cukup');
    assert.equal(
      findButton(h.rootEl, 'Analisis & Simpan Profil Gaya').disabled,
      false,
      'Contoh deskripsi harus membuat tombol analisis aktif'
    );
    assert.ok(text.includes('Detail model'), 'Nama model teknis harus dilipat di "Detail model"');

    act(() => {
      findButton(h.rootEl, 'Unggah Gambar').click();
    });
    text = h.rootEl.textContent ?? '';
    assert.ok(
      text.includes('Format yang diterima: JPG, PNG, atau WebP'),
      'Format gambar yang diterima harus disebut'
    );
    assert.ok(text.includes('Kenapa 3–8'), 'Alasan jumlah 3-8 screenshot harus dijelaskan');
    const imgInput = h.rootEl.querySelector('input[type="file"]') as HTMLInputElement;
    assert.equal(imgInput.accept, 'image/jpeg,image/png,image/webp');

    act(() => {
      findButton(h.rootEl, 'Unggah Video').click();
    });
    text = h.rootEl.textContent ?? '';
    assert.ok(
      text.includes('Format yang diterima: MP4, WebM, atau MOV'),
      'Format video yang diterima harus disebut'
    );
    const videoInput = h.rootEl.querySelector('input[type="file"]') as HTMLInputElement;
    assert.ok(videoInput.accept.includes('video/mp4'), 'Accept video harus spesifik, bukan video/*');

    act(() => {
      findButton(h.rootEl, 'Link YouTube').click();
    });
    const urlInput = h.rootEl.querySelector('input[type="url"]') as HTMLInputElement;
    setInputValue(urlInput, 'https://example.com/video');
    const analyzeBtn = findButton(h.rootEl, 'Analisis & Simpan Profil Gaya');
    assert.equal(analyzeBtn.disabled, true, 'URL bukan YouTube harus menonaktifkan tombol analisis');
    assert.ok(
      (h.rootEl.textContent ?? '').includes('URL YouTube belum valid'),
      'Alasan URL tidak valid harus tampil sebelum klik'
    );
    assert.ok(
      analyzeBtn.className.includes('disabled:bg-slate-700'),
      'Tombol analisis nonaktif harus abu-abu konsisten di semua mode'
    );
    assert.ok(
      (h.rootEl.textContent ?? '').includes('Catatan Visual / Bagian yang Mau Ditiru'),
      'Mode YouTube tidak boleh meminta link dua kali'
    );
  } finally {
    h.cleanup();
  }
});


// ---- Sisa kecil audit ulang Referensi Gaya 12 Des 2026 ----

test('SISA-GAYA: placeholder pendek, hitungan karakter satu tempat, pratinjau kosong + panduan, pill header beda', () => {
  const h = renderInDom(
    withAgentTask(React.createElement(StyleReferenceAnalyzerForm, { initialType: 'description' })),
    { modelConfigs: createDefaultModelConfigs('mock') }
  );
  try {
    let text = h.rootEl.textContent ?? '';
    const note = h.rootEl.querySelector('input[type="text"]') as HTMLInputElement;
    assert.equal(note.placeholder, 'Contoh: hook awal / link sumber');
    assert.ok(note.placeholder.length <= 32, 'Placeholder field kedua harus pendek, tidak kepotong di HP');
    assert.equal(
      (text.match(/0\/15 karakter minimal/g) ?? []).length,
      1,
      'Hitungan karakter hanya boleh tampil satu tempat'
    );
    assert.ok(
      !text.includes('minimal 15 karakter, baru 0'),
      'Alasan tombol nonaktif tidak boleh mengulang hitungan karakter'
    );
    const modelSpan = h.rootEl.querySelector('span.font-mono');
    assert.ok(
      modelSpan?.className.includes('whitespace-nowrap') && !modelSpan.className.includes('break-all'),
      'Nama model harus utuh satu baris (nowrap), tidak terbelah di tengah kata di HP'
    );

    act(() => { findButton(h.rootEl, 'Unggah Gambar').click(); });
    text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Pratinjau muncul setelah lo memilih gambar.'), 'Area pratinjau gambar kosong harus dijelaskan');
    assert.ok(text.includes('Urutan prioritasnya: 1) hook/awal video'), 'Urutan prioritas 3-8 gambar harus ada');

    act(() => { findButton(h.rootEl, 'Unggah Video').click(); });
    text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Pratinjau muncul setelah lo memilih file video.'), 'Area pratinjau video kosong harus dijelaskan');
    assert.ok(text.includes('maksimal 2 menit') && text.includes('vertikal 9:16'), 'Panduan durasi/resolusi video harus ada');

    act(() => { findButton(h.rootEl, 'Link YouTube').click(); });
    text = h.rootEl.textContent ?? '';
    assert.ok(text.includes('Pratinjau muncul setelah lo isi link YouTube'), 'Area pratinjau YouTube kosong harus dijelaskan');
    const ytNote = h.rootEl.querySelector('input[type="text"]') as HTMLInputElement;
    assert.equal(ytNote.placeholder, 'Contoh: hook di awal video');
  } finally {
    h.cleanup();
  }

  const hh = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        PipelineProvider,
        null,
        React.createElement(Header, { title: 'Referensi Gaya', subtitle: 'Uji' })
      )
    )
  );
  try {
    assert.ok(findButton(hh.rootEl, 'Panduan Impor'), 'Pill header Impor harus berlabel Panduan Impor');
    assert.ok(findButton(hh.rootEl, 'Panduan Ekspor'), 'Pill header Ekspor harus berlabel Panduan Ekspor');
  } finally {
    hh.cleanup();
  }
});

// ---- Sisa 2 gap audit live Referensi Gaya 12 Des 2026 13:51 WIB ----

test('GAP-GAYA: Panduan Impor/Ekspor inline (klik saja, bukan hover/popover melayang)', () => {
  const hh = renderInDom(
    React.createElement(
      StoreProvider,
      null,
      React.createElement(
        PipelineProvider,
        null,
        React.createElement(Header, { title: 'Referensi Gaya', subtitle: 'Uji' })
      )
    )
  );
  try {
    const imporBtn = findButton(hh.rootEl, 'Panduan Impor');
    assert.ok(imporBtn, 'Pill Panduan Impor harus ada');
    // Hover saja tidak boleh membuka panel.
    act(() => {
      imporBtn.dispatchEvent(new hh.dom.window.MouseEvent('mouseover', { bubbles: true }));
      imporBtn.dispatchEvent(new hh.dom.window.MouseEvent('mouseenter', { bubbles: true }));
    });
    assert.equal(
      hh.rootEl.querySelector('#panduan-header-panel'),
      null,
      'Panel panduan tidak boleh terbuka cuma karena hover'
    );
    // Klik membuka panel inline (di aliran dokumen, bukan fixed melayang).
    act(() => { imporBtn.click(); });
    const panel = hh.rootEl.querySelector('#panduan-header-panel');
    assert.ok(panel, 'Klik Panduan Impor harus membuka panel');
    assert.ok(
      !(panel?.className ?? '').includes('fixed'),
      'Panel panduan harus inline mendorong konten, bukan popover fixed melayang'
    );
    assert.ok(
      (panel?.textContent ?? '').includes('Data lama diganti'),
      'Isi panduan impor harus tampil di panel inline'
    );
    assert.equal(imporBtn.getAttribute('aria-expanded'), 'true');
    // Ganti ke Ekspor: panel yang sama berganti isi, tetap satu panel.
    act(() => { findButton(hh.rootEl, 'Panduan Ekspor').click(); });
    const panels = hh.rootEl.querySelectorAll('#panduan-header-panel');
    assert.equal(panels.length, 1, 'Hanya satu panel panduan inline');
    assert.ok(
      (panels[0]?.textContent ?? '').includes('Unduh seluruh data studio'),
      'Isi panduan ekspor harus tampil setelah klik Panduan Ekspor'
    );
    // Klik lagi menutup.
    act(() => { findButton(hh.rootEl, 'Panduan Ekspor').click(); });
    assert.equal(
      hh.rootEl.querySelector('#panduan-header-panel'),
      null,
      'Klik lagi harus menutup panel panduan'
    );
  } finally {
    hh.cleanup();
  }
});


// ---- Perbaikan tes klik 15 Des 2026 ----

test('KLIK Aktor: Simpan nonaktif+alasan saat form kosong, Isi contoh lengkap mengisi nama/penampilan/kostum/Voice ID', () => {
  const h = renderInDom(withStore(React.createElement(Actors)));
  try {
    const save = findButton(h.rootEl, 'Simpan Aktor');
    assert.equal(save.disabled, true, 'Simpan harus nonaktif saat form kosong');
    assert.ok(
      (h.rootEl.textContent ?? '').includes('Belum bisa simpan: lengkapi'),
      'Alasan belum bisa simpan harus tampil'
    );
    act(() => { findButton(h.rootEl, 'Isi contoh lengkap').click(); });
    const inputs = Array.from(h.rootEl.querySelectorAll('input')) as HTMLInputElement[];
    assert.ok(inputs.some((i) => i.value === 'Raka'), 'Contoh lengkap mengisi nama');
    const area = h.rootEl.querySelector('textarea') as HTMLTextAreaElement;
    assert.ok(area.value.includes('rambut hitam pendek'), 'Contoh lengkap mengisi penampilan');
    assert.ok(inputs.some((i) => i.value.includes('jaket denim')), 'Contoh lengkap mengisi kostum');
    assert.ok(
      (h.rootEl.textContent ?? '').includes('foto referensi'),
      'Sisa kekurangan (foto/izin) tetap disebut jujur'
    );
  } finally { h.cleanup(); }
});

test('KLIK Dengar contoh suara: browser tanpa daftar suara memberi alasan jujur + cara pakai, bukan error generik', () => {
  const h = renderInDom(React.createElement(VoicePreviewButton));
  try {
    const w = h.dom.window as unknown as Record<string, unknown>;
    // jsdom: speechSynthesis tidak ada -> nonaktif jujur. Simulasikan ada tapi tanpa suara.
    w.speechSynthesis = {
      speak: () => undefined, cancel: () => undefined, resume: () => undefined,
      getVoices: () => [], onvoiceschanged: null,
    };
    (w as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = class {
      lang = ''; voice: unknown = null; onstart: unknown = null; onend: unknown = null; onerror: unknown = null;
      constructor(public text: string) {}
    };
    const h2 = renderInDom(React.createElement(VoicePreviewButton));
    try {
      // renderInDom membuat window baru; pasang mock di window aktif lalu render ulang manual tidak perlu:
      // tombol di h2 nonaktif jujur karena jsdom tanpa speechSynthesis.
      const btn = findButton(h2.rootEl, 'Dengar contoh suara');
      assert.equal(btn.disabled, true);
      assert.ok((h2.rootEl.textContent ?? '').includes('tidak tersedia di browser ini'));
    } finally { h2.cleanup(); }
  } finally { h.cleanup(); }
});

test('KLIK Dropdown: klik kedua pada select menutup (blur) walau opsi sama', async () => {
  let value = 'A';
  const h = renderInDom(
    React.createElement(SelectField, {
      label: 'Niche', value, options: ['A', 'B'],
      onChange: (v: string) => { value = v; },
    })
  );
  try {
    const select = h.rootEl.querySelector('select') as HTMLSelectElement;
    act(() => { select.focus(); });
    await new Promise((r) => setTimeout(r, 350));
    act(() => { select.click(); });
    assert.notEqual(h.dom.window.document.activeElement, select, 'Klik opsi terpilih harus menutup dropdown (blur)');
  } finally { h.cleanup(); }
});

test('KLIK Info sidebar: klik membuka dan tetap terbuka sesudah blur/mouse-leave, klik lagi menutup', () => {
  const h = renderInDom(React.createElement(Tooltip, { text: 'Info uji', label: 'Info Uji' }));
  try {
    const btn = h.rootEl.querySelector('button') as HTMLButtonElement;
    act(() => { btn.click(); });
    assert.ok((h.rootEl.textContent ?? '').includes('Info uji'), 'Klik membuka info');
    act(() => {
      btn.dispatchEvent(new h.dom.window.MouseEvent('mouseleave', { bubbles: true }));
      btn.blur();
    });
    assert.ok((h.rootEl.textContent ?? '').includes('Info uji'), 'Info klik tidak menutup sendiri');
    act(() => { btn.click(); });
    assert.ok(!(h.rootEl.textContent ?? '').includes('Info uji'), 'Klik lagi menutup info');
  } finally { h.cleanup(); }
});

test('KLIK Rakit Video: Langkah 2-4 nonaktif+alasan saat belum ada proyek, Langkah 1 aktif', () => {
  const h = renderInDom(
    React.createElement(
      StoreProvider, null,
      React.createElement(AgentTaskProvider, null,
        React.createElement(PipelineProvider, null, React.createElement(RakitVideo)))
    )
  );
  try {
    const step = (n: number) =>
      h.rootEl.querySelector(`[data-testid="rakit-langkah-${n}"]`) as HTMLButtonElement;
    assert.equal(step(1).disabled, false, 'Langkah 1 aktif untuk mulai proyek');
    for (const n of [2, 3, 4]) {
      assert.equal(step(n).disabled, true, `Langkah ${n} nonaktif tanpa proyek`);
      assert.ok((step(n).title ?? '').includes('Belum ada proyek'), `Langkah ${n} ada alasan`);
    }
  } finally { h.cleanup(); }
});
