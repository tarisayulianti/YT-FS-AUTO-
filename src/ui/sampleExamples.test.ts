import test from 'node:test';
import assert from 'node:assert/strict';
import { ResearchResultSchema } from '../../shared/researchContext';
import { VideoAnalyticsEntrySchema } from '../../shared/analyticsLoop';
import { EdlClipSchema } from '../../shared/edl';
import {
  SAMPLE_IDEAS_CALENDAR_7_DAYS,
  SAMPLE_RESEARCH_RESULT,
  SAMPLE_SCRIPT_SCENE,
  buildSampleAnalyticsEntries,
  SAMPLE_EDL_CLIP,
} from './sampleExamples';

test('Contoh Ide: kalender 7 hari + hasil riset lolos skema dan semua berlabel [CONTOH]', () => {
  assert.equal(SAMPLE_IDEAS_CALENDAR_7_DAYS.length, 7);
  for (const slot of SAMPLE_IDEAS_CALENDAR_7_DAYS) {
    assert.ok(slot.topic.startsWith('[CONTOH]'), slot.topic);
  }
  const parsed = ResearchResultSchema.safeParse(SAMPLE_RESEARCH_RESULT);
  assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues));
  assert.equal(SAMPLE_RESEARCH_RESULT.ideas.length, 5);
  for (const idea of SAMPLE_RESEARCH_RESULT.ideas) {
    assert.ok(idea.title.startsWith('[CONTOH]'), idea.title);
  }
});

test('Contoh Rencana Video: naskah contoh tepat 1 adegan', () => {
  assert.equal(SAMPLE_SCRIPT_SCENE.durationSec, 12);
  assert.equal(SAMPLE_SCRIPT_SCENE.dialogues.length, 2);
  assert.ok(SAMPLE_SCRIPT_SCENE.title.startsWith('[CONTOH]'));
});

test('Contoh Analitik: 3 entri lolos skema dan semua berlabel [CONTOH]', () => {
  const entries = buildSampleAnalyticsEntries(undefined);
  assert.equal(entries.length, 3);
  for (const entry of entries) {
    const parsed = VideoAnalyticsEntrySchema.safeParse(entry);
    assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues));
    assert.ok(entry.title.startsWith('[CONTOH]'), entry.title);
  }
});

test('Contoh Rakit Video: 1 klip contoh berlabel [CONTOH] dan lolos EdlClipSchema (tombol contoh tidak boleh melempar)', () => {
  assert.equal(SAMPLE_EDL_CLIP.durationSec, 12);
  assert.ok(SAMPLE_EDL_CLIP.label.startsWith('[CONTOH]'));
  // addClip() memvalidasi klip lewat skema yang sama — klip video wajib
  // sourceType "asset" + assetSource/assetId, kalau tidak tombol contoh
  // di Rakit Video melempar ZodError dan proyek tidak dibuat.
  const parsed = EdlClipSchema.safeParse({ ...SAMPLE_EDL_CLIP, id: 'contoh_clip_1' });
  assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues));
});
