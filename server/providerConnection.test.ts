import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getEnv, providerConnectionSource } from './config';
import {
  connectProvider,
  disconnectProvider,
  reconnectProvider,
} from './providerConnection';
import { fetchOpenRouterModels, openrouterProvider } from './providers/openrouter';
import {
  getStoredProviderKey,
  hasStoredProviderKey,
  isProviderDisabled,
} from './providerKeys';

const FAKE_KEY = 'sk-test-kunci-palsu-1234567890';

function withIsolatedKeys(fn: () => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-keys-'));
  const prevFile = process.env.PROVIDER_KEYS_FILE;
  const prevEnv: Record<string, string | undefined> = {};
  for (const name of [
    'OPENROUTER_API_KEY',
    'GEMINI_API_KEY',
    'ELEVENLABS_API_KEY',
    'NOUS_API_KEY',
  ]) {
    prevEnv[name] = process.env[name];
    delete process.env[name];
  }
  process.env.PROVIDER_KEYS_FILE = path.join(dir, 'provider-keys.json');
  return fn().finally(() => {
    if (prevFile === undefined) delete process.env.PROVIDER_KEYS_FILE;
    else process.env.PROVIDER_KEYS_FILE = prevFile;
    for (const [name, value] of Object.entries(prevEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('KONEKSI simpan kunci + tes berhasil: tersimpan server-side mode 600, tidak bocor di hasil', async () => {
  await withIsolatedKeys(async () => {
    let seenDuringTest = '';
    const result = await connectProvider('gemini', FAKE_KEY, async () => {
      seenDuringTest = getEnv().geminiApiKey;
      return { latencyMs: 12, message: 'Koneksi Gemini berhasil.' };
    });
    assert.equal(seenDuringTest, FAKE_KEY, 'tes memakai kunci yang baru dipasang');
    assert.equal(result.connectionSource, 'app');
    assert.ok(!JSON.stringify(result).includes(FAKE_KEY), 'kunci tidak di response');
    assert.equal(getStoredProviderKey('gemini'), FAKE_KEY);
    assert.equal(providerConnectionSource('gemini'), 'app');
    const mode = fs.statSync(process.env.PROVIDER_KEYS_FILE as string).mode & 0o777;
    assert.equal(mode, 0o600, 'file kunci mode 600');
  });
});

test('KONEKSI tes gagal: kunci dihapus, tidak dianggap terhubung', async () => {
  await withIsolatedKeys(async () => {
    await assert.rejects(
      connectProvider('elevenlabs', FAKE_KEY, async () => {
        throw new Error('kunci ditolak provider');
      })
    );
    assert.equal(hasStoredProviderKey('elevenlabs'), false);
    assert.equal(providerConnectionSource('elevenlabs'), 'none');
  });
});

test('KONEKSI kunci baru gagal dites: kunci lama yang valid dipulihkan, tidak hilang', async () => {
  await withIsolatedKeys(async () => {
    const OLD_KEY = 'sk-test-kunci-lama-valid-1234567890';
    await connectProvider('gemini', OLD_KEY, async () => ({ latencyMs: 1, message: 'ok' }));
    await assert.rejects(
      connectProvider('gemini', 'sk-test-kunci-baru-salah-0987654321', async () => {
        throw new Error('401 invalid key');
      })
    );
    assert.equal(getStoredProviderKey('gemini'), OLD_KEY);
    assert.equal(hasStoredProviderKey('gemini'), true);
  });
});

test('KUNCI file kunci dibaca sekali lalu di-cache; perubahan file dari luar tetap terdeteksi', async () => {
  await withIsolatedKeys(async () => {
    const file = process.env.PROVIDER_KEYS_FILE as string;
    await connectProvider('gemini', FAKE_KEY, async () => ({ latencyMs: 1, message: 'ok' }));

    const realRead = fs.readFileSync;
    let reads = 0;
    (fs as unknown as { readFileSync: typeof fs.readFileSync }).readFileSync = ((
      ...args: Parameters<typeof fs.readFileSync>
    ) => {
      if (String(args[0]) === file) reads += 1;
      return realRead(...args);
    }) as typeof fs.readFileSync;
    try {
      for (let i = 0; i < 10; i += 1) assert.equal(getStoredProviderKey('gemini'), FAKE_KEY);
      assert.ok(reads <= 1, `file kunci dibaca ${reads} kali untuk 10 pemanggilan`);

      // Edit dari luar proses (tulis ke file baru lalu rename) harus terlihat.
      const tmp = `${file}.ext`;
      fs.writeFileSync(tmp, JSON.stringify({ keys: { gemini: 'sk-test-diubah-dari-luar-999' }, disabled: [] }), {
        mode: 0o600,
      });
      fs.renameSync(tmp, file);
      assert.equal(getStoredProviderKey('gemini'), 'sk-test-diubah-dari-luar-999');
    } finally {
      (fs as unknown as { readFileSync: typeof fs.readFileSync }).readFileSync = realRead;
    }
  });
});

test('KONEKSI putuskan kunci app berhasil; koneksi server bisa diputus dari app', async () => {
  await withIsolatedKeys(async () => {
    await connectProvider('nous', FAKE_KEY, async () => ({
      latencyMs: 5,
      message: 'ok',
    }));
    const out = disconnectProvider('nous');
    assert.equal(out.connectionSource, 'none');
    assert.equal(hasStoredProviderKey('nous'), false);

    // Koneksi dari environment server: Putuskan berhasil (tanpa 409),
    // kunci env tidak dihapus tapi tidak dipakai selama diputus.
    process.env.GEMINI_API_KEY = FAKE_KEY;
    assert.equal(providerConnectionSource('gemini'), 'server');
    const cut = disconnectProvider('gemini');
    assert.equal(cut.connectionSource, 'disabled');
    assert.match(cut.message, /Sambungkan ulang/);
    assert.equal(providerConnectionSource('gemini'), 'disabled');
    assert.equal(getEnv().geminiApiKey, '', 'kunci env tidak dipakai selama diputus');
    assert.equal(process.env.GEMINI_API_KEY, FAKE_KEY, 'kunci env asli tidak diubah');

    // Sambungkan ulang: penanda hilang, kunci server dipakai lagi.
    const back = await reconnectProvider('gemini', async () => {
      assert.equal(getEnv().geminiApiKey, FAKE_KEY, 'tes sambung ulang memakai kunci server');
      return { latencyMs: 3, message: 'ok' };
    });
    assert.equal(back.connectionSource, 'server');
    assert.equal(providerConnectionSource('gemini'), 'server');
    assert.equal(getEnv().geminiApiKey, FAKE_KEY);
  });
});

test('KONEKSI putus OpenRouter proxy vault: status berubah, panggilan+katalog ditolak, sambung ulang pulih', async () => {
  await withIsolatedKeys(async () => {
    process.env.OPENROUTER_API_KEY = 'proxy';
    process.env.OPENROUTER_BASE_URL = 'http://127.0.0.1:8787/v1';
    try {
      assert.equal(providerConnectionSource('openrouter'), 'server');
      const cut = disconnectProvider('openrouter');
      assert.equal(cut.connectionSource, 'disabled');
      assert.equal(isProviderDisabled('openrouter'), true);
      assert.equal(getEnv().openrouterApiKey, '', 'placeholder proxy tidak dipakai');
      assert.equal(openrouterProvider.isAvailable(), false);
      // Katalog ditolak sebelum fetch apa pun (kunci env tidak dipakai).
      let fetched = false;
      await assert.rejects(
        fetchOpenRouterModels(async () => {
          fetched = true;
          throw new Error('tidak boleh fetch');
        }),
        /diputus dari app/
      );
      assert.equal(fetched, false);
      // Tes koneksi provider juga ditolak jujur.
      await assert.rejects(
        openrouterProvider.testConnection('nvidia/nemotron-3-ultra-550b-a55b:free'),
        /belum|diputus/i
      );

      const back = await reconnectProvider('openrouter', async () => ({
        latencyMs: 4,
        message: 'ok',
      }));
      assert.equal(back.connectionSource, 'server');
      assert.equal(isProviderDisabled('openrouter'), false);
      assert.equal(getEnv().openrouterApiKey, 'proxy', 'proxy vault pulih apa adanya');
      assert.equal(openrouterProvider.isAvailable(), true);
    } finally {
      delete process.env.OPENROUTER_BASE_URL;
    }
  });
});

test('KONEKSI sambung ulang gagal tetap diputus; hubungkan kunci baru menghapus penanda', async () => {
  await withIsolatedKeys(async () => {
    process.env.GEMINI_API_KEY = FAKE_KEY;
    disconnectProvider('gemini');
    await assert.rejects(
      reconnectProvider('gemini', async () => {
        throw new Error('server menolak');
      })
    );
    assert.equal(providerConnectionSource('gemini'), 'disabled', 'gagal tes = tetap diputus');
    assert.equal(getEnv().geminiApiKey, '');

    const NEW_KEY = 'sk-kunci-baru-user-0987654321';
    await connectProvider('gemini', NEW_KEY, async () => {
      assert.equal(getEnv().geminiApiKey, NEW_KEY, 'kunci baru yang dites, bukan kunci env');
      return { latencyMs: 2, message: 'ok' };
    });
    assert.equal(providerConnectionSource('gemini'), 'app');
    assert.equal(isProviderDisabled('gemini'), false);

    // Putuskan lagi: kunci app dihapus DAN koneksi server tetap diputus.
    const cut = disconnectProvider('gemini');
    assert.equal(cut.connectionSource, 'disabled');
    assert.equal(hasStoredProviderKey('gemini'), false);
    assert.equal(getEnv().geminiApiKey, '');
  });
});

test('KONEKSI OpenRouter kunci user menang atas placeholder proxy vault', async () => {
  await withIsolatedKeys(async () => {
    process.env.OPENROUTER_API_KEY = 'proxy';
    process.env.OPENROUTER_BASE_URL = 'http://127.0.0.1:8787/v1';
    try {
      assert.equal(providerConnectionSource('openrouter'), 'server');
      await connectProvider('openrouter', FAKE_KEY, async () => {
        assert.equal(getEnv().openrouterApiKey, FAKE_KEY);
        assert.equal(getEnv().openrouterBaseUrl, 'https://openrouter.ai/api/v1');
        return { latencyMs: 9, message: 'ok' };
      });
      assert.equal(providerConnectionSource('openrouter'), 'app');
      const out = disconnectProvider('openrouter');
      assert.equal(
        out.connectionSource,
        'disabled',
        'putuskan = kunci app dihapus dan proxy vault ikut diputus dari app'
      );
      assert.match(out.message, /Sambungkan ulang/);
      assert.equal(hasStoredProviderKey('openrouter'), false);
      assert.equal(getEnv().openrouterApiKey, '');
    } finally {
      delete process.env.OPENROUTER_BASE_URL;
    }
  });
});
