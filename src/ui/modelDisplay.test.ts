import test from 'node:test';
import assert from 'node:assert/strict';
import { describeModel, prettifyModelId } from './modelDisplay';

test('Item 7: model kosong tampil "Belum diatur" tanpa label biaya', () => {
  assert.deepEqual(describeModel('openrouter', '   '), {
    name: 'Belum diatur',
    costLabel: null,
    rawId: '',
  });
});

test('Item 7: mock tampil "Mock (Simulasi)" dan Gratis', () => {
  assert.deepEqual(describeModel('mock', 'mock'), {
    name: 'Mock (Simulasi)',
    costLabel: 'Gratis',
    rawId: 'mock',
  });
});

test('Item 7: nama katalog dipakai apa adanya + label dari isFree katalog', () => {
  assert.equal(
    describeModel('openrouter', 'openrouter/nvidia/nemotron-3-ultra-550b-a55b:free', {
      name: 'NVIDIA Nemotron 3 Ultra 550B',
      isFree: true,
    }).name,
    'NVIDIA Nemotron 3 Ultra 550B'
  );
  assert.equal(
    describeModel('openrouter', 'openrouter/nvidia/nemotron-3-ultra-550b-a55b:free', {
      name: 'NVIDIA Nemotron 3 Ultra 550B',
      isFree: true,
    }).costLabel,
    'Gratis'
  );
  assert.equal(
    describeModel('openrouter', 'anthropic/claude-sonnet-4', {
      name: 'Claude Sonnet 4',
      isFree: false,
    }).costLabel,
    'Berbayar'
  );
});

test('Item 7: tanpa katalog, ID dirapikan dan :free berarti Gratis', () => {
  const free = describeModel(
    'openrouter',
    'openrouter/nvidia/nemotron-3-ultra-550b-a55b:free'
  );
  assert.equal(free.name, 'Nemotron 3 Ultra 550b A55b');
  assert.equal(free.costLabel, 'Gratis');
  assert.equal(
    describeModel('gemini', 'gemini-4-hydrogen').name,
    'Gemini 4 Hydrogen'
  );
  assert.equal(
    describeModel('gemini', 'gemini-4-hydrogen').costLabel,
    'Berbayar'
  );
  assert.equal(
    describeModel('elevenlabs', 'eleven_v4').name,
    'Eleven V4'
  );
  assert.equal(
    describeModel('openrouter', 'google/gemini-2.5-flash-tts').name,
    'Gemini 2.5 Flash TTS'
  );
});

test('Item 7: prettifyModelId membuang prefix provider', () => {
  assert.equal(
    prettifyModelId('google/gemini-3.1-flash-lite-image'),
    'Gemini 3.1 Flash Lite Image'
  );
});
