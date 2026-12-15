import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHUNK_RELOAD_STORAGE_KEY,
  importWithRetry,
  isChunkLoadError,
  loadPageWithRecovery,
  reloadOnceForChunkError,
  type ChunkReloadStorage,
} from './lazyPage';

function memoryStorage(): ChunkReloadStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

const chunkError = () =>
  new TypeError(
    'Failed to fetch dynamically imported module: https://contoh.tunnelmole.net/assets/Ideas-Csmn97JY.js'
  );

test('dynamic import chunk dicoba ulang dengan jeda sampai berhasil', async () => {
  let calls = 0;
  const delays: number[] = [];
  const loaded = await importWithRetry(
    async () => {
      calls += 1;
      if (calls < 3) throw chunkError();
      return { default: 'Ideas' };
    },
    { sleep: async (delayMs) => void delays.push(delayMs) }
  );

  assert.deepEqual(loaded, { default: 'Ideas' });
  assert.equal(calls, 3);
  assert.deepEqual(delays, [400, 1_000]);
});

test('error non-chunk tidak dicoba ulang', async () => {
  let calls = 0;
  await assert.rejects(
    importWithRetry(async () => {
      calls += 1;
      throw new Error('bug render halaman');
    }),
    /bug render halaman/
  );
  assert.equal(calls, 1);
  assert.equal(isChunkLoadError(new Error('bug render halaman')), false);
});

test('chunk tetap gagal: reload otomatis hanya sekali per asset', async () => {
  const storage = memoryStorage();
  let reloads = 0;
  let calls = 0;

  const pending = loadPageWithRecovery(
    async () => {
      calls += 1;
      throw chunkError();
    },
    {
      attempts: 2,
      delaysMs: [0],
      sleep: async () => undefined,
      storage,
      reload: () => {
        reloads += 1;
      },
    }
  );

  // Promise sengaja tidak selesai karena browser sedang reload; beri tick
  // agar retry + reloadOnce selesai, lalu pastikan tidak ada loop kedua.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls, 2);
  assert.equal(reloads, 1);
  assert.equal(storage.values.get(CHUNK_RELOAD_STORAGE_KEY), '/assets/Ideas-Csmn97JY.js');
  void pending;

  assert.equal(
    reloadOnceForChunkError(chunkError(), {
      storage,
      reload: () => {
        reloads += 1;
      },
    }),
    false
  );
  assert.equal(reloads, 1);
});

test('import berhasil membersihkan penanda reload', async () => {
  const storage = memoryStorage();
  storage.setItem(CHUNK_RELOAD_STORAGE_KEY, '/assets/Ideas-Csmn97JY.js');

  const loaded = await loadPageWithRecovery(async () => ({ default: 'Ideas' }), {
    storage,
    reload: () => assert.fail('tidak boleh reload'),
  });

  assert.deepEqual(loaded, { default: 'Ideas' });
  assert.equal(storage.values.has(CHUNK_RELOAD_STORAGE_KEY), false);
});
