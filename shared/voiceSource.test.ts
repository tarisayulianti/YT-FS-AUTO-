import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isVoiceSourceLocked,
  resolveVoiceSource,
  validateElevenLabsVoiceChoice,
  voiceSourceFallbackNote,
  voiceSourceLabel,
} from './voiceSource';

test('voiceSource: label sumber suara untuk timeline & metadata', () => {
  assert.equal(voiceSourceLabel('video'), 'Suara: Video');
  assert.equal(voiceSourceLabel('elevenlabs'), 'Suara: ElevenLabs');
});

test('voiceSource: pilihan eksplisit selalu menang atas status kunci', () => {
  assert.equal(
    resolveVoiceSource('video', { elevenLabsKeyConfigured: true, elevenLabsVoiceId: 'v1' }),
    'video'
  );
  assert.equal(
    resolveVoiceSource('elevenlabs', { elevenLabsKeyConfigured: false }),
    'elevenlabs'
  );
});

test('voiceSource: default ElevenLabs hanya bila kunci ada DAN Voice ID terisi', () => {
  assert.equal(
    resolveVoiceSource(undefined, { elevenLabsKeyConfigured: true, elevenLabsVoiceId: 'v1' }),
    'elevenlabs'
  );
  assert.equal(
    resolveVoiceSource(null, { elevenLabsKeyConfigured: true, elevenLabsVoiceId: '' }),
    'video'
  );
  assert.equal(
    resolveVoiceSource(null, { elevenLabsKeyConfigured: true, elevenLabsVoiceId: '   ' }),
    'video'
  );
  assert.equal(
    resolveVoiceSource(undefined, { elevenLabsKeyConfigured: false, elevenLabsVoiceId: 'v1' }),
    'video'
  );
  assert.equal(
    resolveVoiceSource(undefined, { elevenLabsKeyConfigured: null, elevenLabsVoiceId: 'v1' }),
    'video'
  );
});

test('voiceSource: catatan fallback jujur soal kunci', () => {
  assert.equal(voiceSourceFallbackNote({ elevenLabsKeyConfigured: true }), null);
  assert.match(
    voiceSourceFallbackNote({ elevenLabsKeyConfigured: false }) ?? '',
    /belum terdeteksi/
  );
  assert.match(
    voiceSourceFallbackNote({ elevenLabsKeyConfigured: null }) ?? '',
    /belum diperiksa/
  );
});

test('voiceSource: terkunci bila eksplisit atau status kunci diketahui', () => {
  assert.equal(isVoiceSourceLocked('video', { elevenLabsKeyConfigured: null }), true);
  assert.equal(
    isVoiceSourceLocked(undefined, { elevenLabsKeyConfigured: false }),
    true
  );
  assert.equal(
    isVoiceSourceLocked(undefined, { elevenLabsKeyConfigured: null }),
    false
  );
});

test('voiceSource: validasi ElevenLabs menolak sebelum generate bila kunci/Voice ID/model kosong', () => {
  const noKey = validateElevenLabsVoiceChoice({
    elevenLabsKeyConfigured: false,
    voiceId: 'v1',
    model: 'eleven_v4',
  });
  assert.equal(noKey.ok, false);
  assert.match(noKey.ok ? '' : noKey.message, /Kunci ElevenLabs belum terdeteksi/);

  const unknownKey = validateElevenLabsVoiceChoice({
    elevenLabsKeyConfigured: null,
    voiceId: 'v1',
    model: 'eleven_v4',
  });
  assert.equal(unknownKey.ok, false);
  assert.match(unknownKey.ok ? '' : unknownKey.message, /belum bisa diperiksa/);

  const noVoice = validateElevenLabsVoiceChoice({
    elevenLabsKeyConfigured: true,
    voiceId: '  ',
    model: 'eleven_v4',
  });
  assert.equal(noVoice.ok, false);
  assert.match(noVoice.ok ? '' : noVoice.message, /Voice ID/);

  const noModel = validateElevenLabsVoiceChoice({
    elevenLabsKeyConfigured: true,
    voiceId: 'v1',
    model: '',
  });
  assert.equal(noModel.ok, false);
  assert.match(noModel.ok ? '' : noModel.message, /Model TTS ElevenLabs/);

  assert.deepEqual(
    validateElevenLabsVoiceChoice({
      elevenLabsKeyConfigured: true,
      voiceId: 'v1',
      model: 'eleven_v4',
    }),
    { ok: true }
  );
});
