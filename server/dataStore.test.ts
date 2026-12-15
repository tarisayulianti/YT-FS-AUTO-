import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  AssetStoreError,
  KV_KEYS,
  KvStoreError,
  createBackup,
  dataDir,
  deleteAsset,
  ensureDailyBackup,
  listAssets,
  listBackups,
  listKv,
  readAsset,
  readKv,
  restoreBackup,
  saveAsset,
  writeKv,
} from './dataStore';
import { profilesFilePath, writeServerProfiles } from './profileStore';
import { providerKeysFilePath } from './providerKeys';

const ENV = ['DATA_DIR', 'PROFILES_FILE', 'PROVIDER_KEYS_FILE', 'BACKUP_KEEP'] as const;

async function withDataDir(fn: (dir: string) => unknown): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const k of ENV) {
    prev[k] = process.env[k];
    delete process.env[k];
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-data-'));
  process.env.DATA_DIR = dir;
  try {
    await fn(dir);
  } finally {
    for (const k of ENV) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg==',
  'base64'
);
const META = {
  projectId: 'proj-1',
  kind: 'image' as const,
  name: 'foto.png',
  mimeType: 'image/png',
  createdAt: '2026-12-15T10:00:00.000Z',
};

test('dataDir memakai DATA_DIR bila diisi', async () => {
  await withDataDir((dir) => assert.equal(dataDir(), dir));
});

test('kv: tulis lalu baca kembali, file mode 600, tanpa sisa tmp', async () => {
  await withDataDir((dir) => {
    assert.equal(readKv('faceless_studio_actors_v1').exists, false);
    const saved = writeKv('faceless_studio_actors_v1', '{"actors":[1,2]}');
    assert.equal(saved.exists, true);
    const back = readKv('faceless_studio_actors_v1');
    assert.equal(back.exists, true);
    assert.equal(back.value, '{"actors":[1,2]}');
    const file = path.join(dir, 'kv', 'faceless_studio_actors_v1.json');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.join(dir, 'kv')).mode & 0o777, 0o700);
    assert.deepEqual(
      fs.readdirSync(path.join(dir, 'kv')).filter((n) => n.includes('.tmp')),
      []
    );
  });
});

test('kv: kunci di luar daftar putih ditolak (anti path traversal)', async () => {
  await withDataDir(() => {
    assert.throws(() => writeKv('../provider-keys', 'x'), KvStoreError);
    assert.throws(() => readKv('sembarang'), KvStoreError);
  });
});

test('kv: nilai terlalu besar ditolak dan data lama tidak rusak', async () => {
  await withDataDir(() => {
    writeKv('faceless-studio-calendar-overrides', 'lama');
    assert.throws(
      () => writeKv('faceless-studio-calendar-overrides', 'x'.repeat(21 * 1024 * 1024)),
      KvStoreError
    );
    assert.equal(readKv('faceless-studio-calendar-overrides').value, 'lama');
  });
});

test('kv: listKv memuat semua kunci tersimpan; token API browser tidak termasuk daftar putih', async () => {
  await withDataDir(() => {
    writeKv('faceless_studio_state_v1', '{"a":1}');
    writeKv('faceless_studio_edl_timeline_v1', '{"b":2}');
    const all = listKv();
    assert.deepEqual(Object.keys(all).sort(), [
      'faceless_studio_edl_timeline_v1',
      'faceless_studio_state_v1',
    ]);
    assert.ok(!(KV_KEYS as readonly string[]).includes('fs.apiToken'));
  });
});

test('aset: simpan, daftar, baca, hapus', async () => {
  await withDataDir((dir) => {
    const saved = saveAsset('asset_abc-123', META, PNG);
    assert.equal(saved.sizeBytes, PNG.length);
    assert.deepEqual(listAssets('proj-1').map((a) => a.id), ['asset_abc-123']);
    const got = readAsset('asset_abc-123');
    assert.ok(got);
    assert.equal(got.meta.mimeType, 'image/png');
    assert.ok(got.data.equals(PNG));
    assert.equal(
      fs.statSync(path.join(dir, 'assets', 'asset_abc-123.bin')).mode & 0o777,
      0o600
    );
    deleteAsset('asset_abc-123');
    assert.equal(readAsset('asset_abc-123'), null);
    assert.deepEqual(listAssets('proj-1'), []);
  });
});

test('aset: id berbahaya, mime tidak cocok kind, dan SVG ditolak', async () => {
  await withDataDir(() => {
    assert.throws(() => saveAsset('../../etc/passwd', META, PNG), AssetStoreError);
    assert.throws(() => saveAsset('a/b', META, PNG), AssetStoreError);
    assert.throws(
      () => saveAsset('asset_x', { ...META, mimeType: 'video/mp4' }, PNG),
      AssetStoreError
    );
    assert.throws(
      () => saveAsset('asset_y', { ...META, mimeType: 'image/svg+xml' }, PNG),
      AssetStoreError
    );
    assert.throws(() => saveAsset('asset_z', META, Buffer.alloc(0)), AssetStoreError);
  });
});

test('backup: memuat kv, aset, dan profil, tetapi TIDAK kunci API', async () => {
  await withDataDir((dir) => {
    process.env.PROVIDER_KEYS_FILE = path.join(dir, 'provider-keys.json');
    fs.writeFileSync(process.env.PROVIDER_KEYS_FILE, '{"keys":{"gemini":"RAHASIA-JANGAN-BOCOR"}}', {
      mode: 0o600,
    });
    writeKv('faceless_studio_state_v1', '{"history":[1]}');
    saveAsset('asset_1', META, PNG);
    writeServerProfiles({
      channelProfiles: [],
      activeChannelProfileId: '',
      userProfilePresets: [],
    });
    const b = createBackup();
    const snap = path.join(dir, 'backups', b.id);
    assert.ok(fs.existsSync(path.join(snap, 'kv', 'faceless_studio_state_v1.json')));
    assert.ok(fs.existsSync(path.join(snap, 'assets', 'asset_1.bin')));
    assert.ok(fs.existsSync(path.join(snap, 'profiles.json')));
    const all: string[] = [];
    const walk = (p: string) => {
      for (const e of fs.readdirSync(p, { withFileTypes: true })) {
        const f = path.join(p, e.name);
        if (e.isDirectory()) walk(f);
        else all.push(fs.readFileSync(f).toString('latin1'));
      }
    };
    walk(snap);
    assert.ok(all.every((c) => !c.includes('RAHASIA-JANGAN-BOCOR')));
    assert.ok(!fs.existsSync(path.join(snap, 'provider-keys.json')));
    assert.equal(fs.statSync(snap).mode & 0o777, 0o700);
  });
});

test('backup: pulihkan mengembalikan data yang terhapus dan menyimpan keadaan sebelumnya', async () => {
  await withDataDir((dir) => {
    writeKv('faceless_studio_state_v1', '{"v":"asli"}');
    saveAsset('asset_1', META, PNG);
    const b = createBackup();
    writeKv('faceless_studio_state_v1', '{"v":"rusak"}');
    deleteAsset('asset_1');
    writeKv('faceless_studio_actors_v1', '{"baru":true}');

    const result = restoreBackup(b.id);
    assert.equal(readKv('faceless_studio_state_v1').value, '{"v":"asli"}');
    assert.ok(readAsset('asset_1'));
    // data yang dibuat sesudah backup tidak ada di snapshot → hilang dari live,
    // tapi aman di snapshot "sebelum-pulih".
    assert.equal(readKv('faceless_studio_actors_v1').exists, false);
    const pre = path.join(dir, 'backups', result.preRestoreId);
    assert.ok(fs.existsSync(path.join(pre, 'kv', 'faceless_studio_actors_v1.json')));
  });
});

test('backup: id tidak valid atau tidak ada ditolak', async () => {
  await withDataDir(() => {
    assert.throws(() => restoreBackup('../..'), KvStoreError);
    assert.throws(() => restoreBackup('backup-20990101-000000-000'), KvStoreError);
  });
});

test('backup: rotasi menyisakan BACKUP_KEEP terbaru', async () => {
  await withDataDir(async () => {
    process.env.BACKUP_KEEP = '3';
    writeKv('faceless_studio_state_v1', '{}');
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      ids.push(createBackup().id);
      await new Promise((r) => setTimeout(r, 5));
    }
    const left = listBackups().map((b) => b.id);
    assert.equal(left.length, 3);
    assert.deepEqual(left, ids.slice(-3).reverse());
  });
});

test('profil dan kunci provider ikut DATA_DIR bila tidak ada override file', async () => {
  await withDataDir((dir) => {
    assert.equal(profilesFilePath(), path.join(dir, 'profiles.json'));
    assert.equal(providerKeysFilePath(), path.join(dir, 'provider-keys.json'));
  });
});

test('backup harian otomatis: dibuat bila belum ada/lebih dari 24 jam, dilewati bila baru, kosong tidak dibuat', async () => {
  await withDataDir(() => {
    assert.equal(ensureDailyBackup(), null, 'tanpa data tidak membuat backup kosong');
    writeKv('faceless_studio_state_v1', '{}');
    const first = ensureDailyBackup();
    assert.ok(first);
    assert.equal(ensureDailyBackup(), null, 'baru dibuat: dilewati');
    const later = Date.now() + 25 * 60 * 60 * 1000;
    assert.ok(ensureDailyBackup(later), 'lebih dari 24 jam: dibuat lagi');
  });
});
