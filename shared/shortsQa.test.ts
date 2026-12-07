import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateShortsQa } from './shortsQa';

function verticalItem(report: ReturnType<typeof evaluateShortsQa>) {
  return report.items.find((item) => item.id === 'aspect_vertical_9_16');
}

test('Shorts QA: rasio 9:16 asli lulus cek vertikal meski dimensi angka tidak ada', () => {
  const report = evaluateShortsQa({ durationSec: 45, aspectRatio: '9:16' });
  const item = verticalItem(report);
  assert.equal(item?.status, 'pass');
  assert.ok(item?.detail.includes('9:16'));
  assert.ok(item?.detail.includes('dimensi angka tidak tersedia'));
});

test('Shorts QA: rasio 9:16 dengan dimensi angka vertikal lulus dengan bukti dimensi', () => {
  const report = evaluateShortsQa({
    durationSec: 45,
    aspectRatio: '9:16',
    width: 720,
    height: 1280,
  });
  const item = verticalItem(report);
  assert.equal(item?.status, 'pass');
  assert.ok(item?.detail.includes('720x1280'));
});

test('Shorts QA: rasio 16:9 gagal cek vertikal', () => {
  const report = evaluateShortsQa({ durationSec: 45, aspectRatio: '16:9' });
  const item = verticalItem(report);
  assert.equal(item?.status, 'fail');
  assert.ok(item?.detail.includes('16:9'));
});

test('Shorts QA: rasio 9:16 dengan dimensi angka landscape yang bertentangan gagal (angka menang)', () => {
  const report = evaluateShortsQa({
    durationSec: 45,
    aspectRatio: '9:16',
    width: 1920,
    height: 1080,
  });
  const item = verticalItem(report);
  assert.equal(item?.status, 'fail');
});

test('Shorts QA: rasio tidak diketahui gagal cek vertikal', () => {
  const report = evaluateShortsQa({ durationSec: 45, aspectRatio: '' });
  const item = verticalItem(report);
  assert.equal(item?.status, 'fail');
});
