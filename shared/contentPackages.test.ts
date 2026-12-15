import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTargetDurationRange } from './agentSchemas';
import {
  CONTENT_PACKAGE_OPTIONS,
  DEFAULT_CONTENT_PACKAGE_ID,
  readStoredContentPackageId,
  resolveContentPackage,
  resolveRunTargetDuration,
} from './contentPackages';

test('katalog paket punya targetDuration yang bisa diparse + rasio format', () => {
  assert.equal(CONTENT_PACKAGE_OPTIONS.length, 3);
  for (const option of CONTENT_PACKAGE_OPTIONS) {
    const range = parseTargetDurationRange(option.targetDuration);
    assert.ok(range, `targetDuration ${option.id} harus bisa diparse`);
    assert.ok((range as { minSec: number }).minSec > 0);
    assert.ok(option.aspectRatio === '9:16' || option.aspectRatio === '16:9');
  }
  assert.equal(resolveContentPackage('shorts-drama')?.targetDuration, '30-60 detik');
  assert.equal(resolveContentPackage('shorts-drama')?.aspectRatio, '9:16');
  assert.equal(resolveContentPackage('shorts-fakta')?.targetDuration, '45-60 detik');
  assert.equal(resolveContentPackage('long-dokumenter')?.targetDuration, '6-10 menit');
  assert.equal(resolveContentPackage('long-dokumenter')?.aspectRatio, '16:9');
  assert.equal(resolveContentPackage('tidak-ada'), undefined);
  assert.equal(resolveContentPackage(null), undefined);
  assert.equal(resolveContentPackage(''), undefined);
});

test('durasi paket menang atas durasi profil; tanpa paket pakai durasi profil', () => {
  assert.equal(resolveRunTargetDuration('shorts-drama', '5-10 menit'), '30-60 detik');
  assert.equal(resolveRunTargetDuration('long-dokumenter', '30-60 detik'), '6-10 menit');
  assert.equal(resolveRunTargetDuration(undefined, '30-60 detik'), '30-60 detik');
  assert.equal(resolveRunTargetDuration('tidak-ada', '30-60 detik'), '30-60 detik');
  assert.equal(resolveRunTargetDuration(null, '1-3 menit'), '1-3 menit');
});

test('readStoredContentPackageId jatuh ke default tanpa localStorage', () => {
  // Di node tidak ada window: tidak throw, kembali ke paket default.
  assert.equal(readStoredContentPackageId(), DEFAULT_CONTENT_PACKAGE_ID);
  assert.equal(DEFAULT_CONTENT_PACKAGE_ID, 'shorts-drama');
});
