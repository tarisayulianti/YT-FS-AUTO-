import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_KNOWLEDGE } from '../knowledge/blocks';
import { validateMediaFile } from './assetManager';
import { createDefaultModelConfigs } from './defaults';
import {
  addClip,
  clearTimelineState,
  createEmptyEdl,
  loadTimelineState,
  moveClip,
  removeClip,
  reorderClip,
  setClipLayer,
  setEdlTtsAttribution,
  TIMELINE_STORAGE_KEY,
  trimClip,
  updateClip,
  updateClipDuration,
  updateTrackAudio,
  upsertEdlInTimelineState,
  type StorageLike,
} from './timelineEngine';

function makeMockStorage(): StorageLike & { dump: Map<string, string> } {
  const dump = new Map<string, string>();
  return {
    dump,
    getItem(key) {
      return dump.get(key) ?? null;
    },
    setItem(key, val) {
      dump.set(key, val);
    },
    removeItem(key) {
      dump.delete(key);
    },
  };
}

test('timelineEngine: tambah, pindah, trim, ubah durasi, atur layer/urutan, hapus klip, dan validasi Zod setiap perubahan', () => {
  let edl = createEmptyEdl({
    projectId: 'proj_tl_1',
    title: 'Uji Timeline Engine',
    targetPlatform: 'youtube_long',
    voiceDirection: 'Formal tenang',
    knowledge: DEFAULT_KNOWLEDGE,
    modelConfigs: createDefaultModelConfigs(),
  });

  assert.equal(edl.clips.length, 0);
  assert.equal(edl.totalDurationSec, 0);

  // 1. Tambah klip video + klip text
  edl = addClip(edl, {
    id: 'v_1',
    track: 'video',
    startSec: 0,
    durationSec: 8,
    assetSource: 'B-roll ruang studio',
    label: 'Shot pembuka',
  });
  edl = addClip(edl, {
    id: 't_1',
    track: 'text',
    startSec: 1,
    durationSec: 5,
    text: 'Selamat Datang',
    textPosition: 'top',
  });
  assert.equal(edl.clips.length, 2);
  assert.equal(edl.totalDurationSec, 8);

  // 2. Pindah klip v_1 ke detik 4 -> durasi total menjadi 12
  edl = moveClip(edl, 'v_1', 4);
  assert.equal(edl.clips.find((c) => c.id === 'v_1')?.startSec, 4);
  assert.equal(edl.totalDurationSec, 12);

  // 3. Trim awal +1.5s & trim akhir -1.5s -> start 5.5, duration 5
  edl = trimClip(edl, 'v_1', { startDeltaSec: 1.5, endDeltaSec: -1.5 });
  const trimmed = edl.clips.find((c) => c.id === 'v_1');
  assert.equal(trimmed?.startSec, 5.5);
  assert.equal(trimmed?.durationSec, 5);
  assert.equal(edl.totalDurationSec, 10.5);

  // 4. Ubah durasi secara langsung
  edl = updateClipDuration(edl, 'v_1', 10);
  assert.equal(edl.clips.find((c) => c.id === 'v_1')?.durationSec, 10);
  assert.equal(edl.totalDurationSec, 15.5);

  // 5. Atur layer & urutan
  edl = setClipLayer(edl, 'v_1', 3);
  assert.equal(edl.clips.find((c) => c.id === 'v_1')?.layer, 3);
  edl = reorderClip(edl, 't_1', 'front');
  assert.equal(edl.clips[edl.clips.length - 1].id, 't_1');
  assert.ok((edl.clips[edl.clips.length - 1].layer ?? 0) >= 4);

  // 6. Update patch teks & posisi
  edl = updateClip(edl, 't_1', { text: 'Teks Diperbarui', textPosition: 'bottom' });
  const updatedText = edl.clips.find((c) => c.id === 't_1');
  assert.equal(updatedText?.text, 'Teks Diperbarui');
  assert.equal(updatedText?.textPosition, 'bottom');

  // 7. Kontrol negatif: mutasi tidak valid ditolak oleh validasi Zod / engine
  assert.throws(() => moveClip(edl, 'v_1', -1), /negatif|tidak valid/i);
  assert.throws(() => updateClipDuration(edl, 'v_1', 0));
  assert.throws(() => setClipLayer(edl, 'v_1', 99));
  assert.throws(() => updateClip(edl, 't_1', { text: '   ' }));

  // 8. Hapus klip
  edl = removeClip(edl, 'v_1');
  assert.equal(edl.clips.length, 1);
  assert.equal(edl.totalDurationSec, 6);
  assert.throws(() => removeClip(edl, 'tidak_ada'), /tidak ditemukan/);
});

test('timelineEngine menyimpan dan memuat state timeline dengan validasi Zod & menolak state korup', () => {
  const storage = makeMockStorage();
  const edl = addClip(
    createEmptyEdl({
      projectId: 'proj_persist_1',
      title: 'Proyek Tersimpan',
      targetPlatform: 'tiktok',
    }),
    {
      id: 'c1',
      track: 'image',
      startSec: 0,
      durationSec: 4,
      assetSource: 'Infografik tren',
    }
  );

  upsertEdlInTimelineState(edl, storage);
  const loaded = loadTimelineState(storage);
  assert.equal(loaded.activeProjectId, 'proj_persist_1');
  assert.equal(loaded.projects.proj_persist_1.clips.length, 1);

  // Jika JSON tersimpan dirusak, loadTimelineState tetap aman dan tidak crash
  storage.setItem(TIMELINE_STORAGE_KEY, '{"activeProjectId":"x","projects":{"x":{"broken":true}}}');
  const corruptedLoaded = loadTimelineState(storage);
  assert.equal(corruptedLoaded.activeProjectId, null);
  assert.deepEqual(corruptedLoaded.projects, {});

  clearTimelineState(storage);
  assert.equal(storage.getItem(TIMELINE_STORAGE_KEY), null);
});

test('assetManager memvalidasi jenis/ukuran media dan tidak memakai localStorage', () => {
  assert.equal(
    validateMediaFile({ name: 'klip.mp4', type: 'video/mp4', size: 1024 }, 'video').ok,
    true
  );
  assert.equal(
    validateMediaFile({ name: 'foto.png', type: 'image/png', size: 1024 }, 'image').ok,
    true
  );
  assert.equal(
    validateMediaFile({ name: 'suara.mp3', type: 'audio/mpeg', size: 1024 }, 'audio').ok,
    true
  );

  // Tolak SVG, tipe tidak cocok, dan ukuran 0
  assert.equal(
    validateMediaFile({ name: 'vektor.svg', type: 'image/svg+xml', size: 512 }, 'image').ok,
    false
  );
  assert.equal(
    validateMediaFile({ name: 'audio.mp3', type: 'audio/mpeg', size: 512 }, 'video').ok,
    false
  );
  assert.equal(
    validateMediaFile({ name: 'kosong.mp4', type: 'video/mp4', size: 0 }, 'video').ok,
    false
  );

  // Pastikan source code eksekutif assetManager.ts bebas dari localStorage
  const assetMgrSrc = fs.readFileSync(path.resolve('src/state/assetManager.ts'), 'utf8');
  const codeOnly = assetMgrSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.equal(/\blocalStorage\b/.test(codeOnly), false);
  assert.equal(/\bindexedDB\b/.test(codeOnly), true);
});

test('timelineEngine Tahap 2 mengelola motion, grading warna, gaya teks, audio klip/track, dan atribusi TTS', () => {
  let edl = createEmptyEdl({
    projectId: 'proj_t2',
    title: 'Proyek Tahap 2',
    targetPlatform: 'youtube_shorts',
  });

  edl = addClip(edl, {
    id: 'img_1',
    track: 'image',
    startSec: 0,
    durationSec: 5,
    assetSource: 'Ilustrasi chip',
    motion: { preset: 'pan_left', intensity: 0.35 },
    colorGrading: { preset: 'cool', brightness: 102, contrast: 110, saturation: 95 },
  });
  edl = addClip(edl, {
    id: 'txt_1',
    track: 'text',
    startSec: 0,
    durationSec: 5,
    text: 'Chip Generasi Baru',
    textPosition: 'center',
    textStyle: {
      fontSize: 20,
      textColor: '#f8fafc',
      bgColor: '#020617',
      bgOpacity: 0.8,
      fontWeight: 'bold',
      outline: true,
    },
  });

  edl = updateClip(edl, 'img_1', {
    motion: { preset: 'zoom_out', intensity: 0.5 },
    colorGrading: { preset: 'bw', brightness: 100, contrast: 120, saturation: 0 },
  });
  assert.equal(edl.clips[0].motion?.preset, 'zoom_out');
  assert.equal(edl.clips[0].colorGrading?.preset, 'bw');

  edl = updateTrackAudio(edl, 'music', { volume: 0.2, muted: true });
  assert.equal(edl.trackAudio?.music?.volume, 0.2);
  assert.equal(edl.trackAudio?.music?.muted, true);

  edl = setEdlTtsAttribution(edl, {
    providerId: 'openrouter',
    model: 'openai/gpt-4o-mini-tts',
    voice: 'alloy',
  });
  assert.equal(edl.ttsModelRef?.providerId, 'openrouter');
  assert.equal(edl.ttsModelRef?.model, 'openai/gpt-4o-mini-tts');

  assert.throws(() => updateTrackAudio(edl, 'music', { volume: -0.5 }));
  assert.throws(() =>
    updateClip(edl, 'txt_1', {
      textStyle: {
        fontSize: 120,
        textColor: '#ffffff',
        bgColor: '#000000',
        bgOpacity: 0.5,
        fontWeight: 'bold',
        outline: false,
      },
    })
  );
});
