import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { registerRoutes } from './routes';
import { readServerProfiles, writeServerProfiles } from './profileStore';
import { decideProfileSync } from '../src/state/profileSync';
import type { ServerProfilesPayload } from '../shared/schemas';

const PROFILE = {
  contentMode: 'faceless',
  niche: 'parodi jenaka',
  sensitiveNiche: false,
  audience: { ageRange: '18-24', interests: ['Komedi'], level: 'Pemula' },
  language: 'Indonesia',
  tone: 'Santai',
  platform: 'youtube_shorts',
  postingFrequency: '3x/minggu',
  targetDuration: '30-60 detik',
  voiceType: 'Narasi AI (TTS)',
  visualStyle: { mode: 'template', template: 'Teks besar' },
} as const;

const PAYLOAD: ServerProfilesPayload = {
  channelProfiles: [
    {
      id: 'profile-1',
      name: 'parodi+62',
      profile: structuredClone(PROFILE) as never,
      configured: true,
    },
  ],
  activeChannelProfileId: 'profile-1',
  userProfilePresets: [],
};

function withIsolatedProfiles(fn: (file: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-profiles-'));
  const prev = process.env.PROFILES_FILE;
  const file = path.join(dir, 'profiles.json');
  process.env.PROFILES_FILE = file;
  return fn(file).finally(() => {
    if (prev === undefined) delete process.env.PROFILES_FILE;
    else process.env.PROFILES_FILE = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

async function withServer(fn: (base: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('PROFIL SERVER kosong: exists false, PUT lalu GET utuh, file mode 600', async () => {
  await withIsolatedProfiles(async (file) => {
    await withServer(async (base) => {
      const empty = await (await fetch(`${base}/api/profiles`)).json();
      assert.equal(empty.exists, false);
      assert.deepEqual(empty.channelProfiles, []);

      const put = await fetch(`${base}/api/profiles`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(PAYLOAD),
      });
      assert.equal(put.status, 200);
      const saved = await put.json();
      assert.equal(saved.exists, true);
      assert.equal(saved.channelProfiles[0].name, 'parodi+62');
      assert.ok(saved.updatedAt);

      const got = await (await fetch(`${base}/api/profiles`)).json();
      assert.equal(got.exists, true);
      assert.equal(got.activeChannelProfileId, 'profile-1');
      assert.equal(got.channelProfiles[0].profile.niche, 'parodi jenaka');
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    });
  });
});

test('PROFIL SERVER validasi ketat: profil aktif tak dikenal, ID duplikat, niche kosong ditolak', async () => {
  await withIsolatedProfiles(async () => {
    await withServer(async (base) => {
      const put = (body: unknown) =>
        fetch(`${base}/api/profiles`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      assert.equal(
        (await put({ ...PAYLOAD, activeChannelProfileId: 'tidak-ada' })).status,
        400
      );
      assert.equal(
        (
          await put({
            ...PAYLOAD,
            channelProfiles: [PAYLOAD.channelProfiles[0], PAYLOAD.channelProfiles[0]],
          })
        ).status,
        400
      );
      const emptyNiche = structuredClone(PAYLOAD) as never as {
        channelProfiles: Array<{ profile: { niche: string } }>;
      };
      emptyNiche.channelProfiles[0].profile.niche = '';
      assert.equal((await put(emptyNiche)).status, 400);
      assert.equal(
        (await put({ channelProfiles: [], activeChannelProfileId: 'x', userProfilePresets: [] }))
          .status,
        400
      );
      // Penolakan tidak menulis file.
      assert.equal(readServerProfiles().exists, false);
    });
  });
});

test('PROFIL SERVER daftar kosong tersimpan tetap exists (profil terhapus tidak bangkit)', async () => {
  await withIsolatedProfiles(async () => {
    writeServerProfiles(PAYLOAD);
    const cleared = writeServerProfiles({
      channelProfiles: [],
      activeChannelProfileId: '',
      userProfilePresets: [],
    });
    assert.equal(cleared.exists, true);
    assert.equal(readServerProfiles().exists, true);
    assert.deepEqual(readServerProfiles().channelProfiles, []);
  });
});

test('PROFIL SERVER file rusak: GET jujur error, file tidak ditimpa', async () => {
  await withIsolatedProfiles(async (file) => {
    fs.writeFileSync(file, '{bukan json');
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/profiles`);
      assert.equal(res.status, 500);
      const body = await res.json();
      assert.match(body.error.message, /rusak/);
      assert.equal(fs.readFileSync(file, 'utf8'), '{bukan json');
    });
  });
});

test('MIGRASI profil: server kosong + lokal ada = unggah; server ada = server menang; dua kosong = diam', () => {
  const emptyServer = {
    channelProfiles: [],
    activeChannelProfileId: '',
    userProfilePresets: [],
    exists: false,
    updatedAt: null,
  };
  assert.equal(decideProfileSync(emptyServer, PAYLOAD).action, 'upload-local');
  assert.equal(
    decideProfileSync(emptyServer, {
      channelProfiles: [],
      activeChannelProfileId: '',
      userProfilePresets: [],
    }).action,
    'none'
  );
  const serverWins = decideProfileSync(
    { ...PAYLOAD, exists: true, updatedAt: '2026-12-15T00:00:00.000Z' },
    { channelProfiles: [], activeChannelProfileId: '', userProfilePresets: [] }
  );
  assert.equal(serverWins.action, 'use-server');
  // Server pernah menyimpan daftar kosong (profil dihapus): tetap menang
  // atas cache lokal origin lama, profil tidak bangkit lagi.
  const deletedWins = decideProfileSync(
    { ...emptyServer, exists: true, updatedAt: '2026-12-15T00:00:00.000Z' },
    PAYLOAD
  );
  assert.equal(deletedWins.action, 'use-server');
  if (deletedWins.action === 'use-server') {
    assert.deepEqual(deletedWins.payload.channelProfiles, []);
  }
});
