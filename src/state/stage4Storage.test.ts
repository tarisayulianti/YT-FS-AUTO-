import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { SAMPLE_PROFILE_FOR_TEST } from '../../shared/agentInputs';
import type { ActorProfile, ActorReferencePhotoPayload } from '../../shared/production';
import { DEFAULT_KNOWLEDGE } from '../knowledge/blocks';
import { PipelineProvider } from './pipelineContext';
import { DEFAULT_MODEL_CONFIGS } from './defaults';
import {
  ACTORS_CORRUPT_BACKUP_KEY,
  ACTORS_STORAGE_KEY,
  ActorStorageError,
  clearActorsCorruptBackup,
  commitNewActor,
  deleteActorAtomically,
  loadActorsWithStatus,
  saveActors,
  type ActorStorageLike,
} from './actors';
import {
  applyActorImport,
  collectActorExport,
  countMissingActorPhotos,
} from './actorExport';
import {
  CORRUPT_BACKUP_KEY,
  STORAGE_KEY,
  clearLocalData,
  exportAll,
  importAll,
  type PersistedAppData,
} from './persistence';
import { TIMELINE_STORAGE_KEY } from './timelineEngine';
import { appReducer, buildDefaultState, StoreProvider, useStore, type StoreContextValue } from './store';
import { AppShell } from '../ui/components/AppShell';

function makeActor(id = 'actor-1', assetId = 'asset-1'): ActorProfile {
  return {
    id,
    characterName: `Karakter ${id}`,
    appearance: 'penampilan tetap',
    wardrobe: 'kaos hitam',
    referencePhotos: [{ assetId, role: 'primary', angle: 'front' }],
    consentConfirmed: true,
  };
}

class MockStorage implements ActorStorageLike {
  map = new Map<string, string>();
  failSetForKey: string | null = null;
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.failSetForKey === key) {
      const err = new Error('quota') as Error & { code?: number };
      err.name = 'QuotaExceededError';
      err.code = 22;
      throw err;
    }
    this.map.set(key, String(value));
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}

function persistedFixture(): PersistedAppData {
  return {
    profile: SAMPLE_PROFILE_FOR_TEST,
    profileConfigured: true,
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: DEFAULT_MODEL_CONFIGS,
    knowledge: DEFAULT_KNOWLEDGE,
    history: [],
    activeRun: null,
    changesSinceExport: 0,
  };
}

function photoPayload(actorId = 'actor-1', assetId = 'asset-1'): ActorReferencePhotoPayload {
  const data = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
  return {
    actorId,
    assetId,
    role: 'primary',
    angle: 'front',
    mimeType: 'image/jpeg',
    sizeBytes: 4,
    data,
  };
}

test('Tahap 4: menutup banner konflik tidak membersihkan flag konflik; peringatan biasa tetap bisa ditutup', () => {
  const conflicted = appReducer(buildDefaultState(), {
    type: 'SET_STORAGE_WARNING',
    warning: 'Data diubah di tab lain.',
    conflict: true,
  });
  const dismissed = appReducer(conflicted, {
    type: 'SET_STORAGE_WARNING',
    warning: undefined,
    conflict: false,
  });
  assert.equal(dismissed.storageConflict, true);
  assert.ok(dismissed.storageWarning?.includes('tab lain'));

  const warned = appReducer(buildDefaultState(), {
    type: 'SET_STORAGE_WARNING',
    warning: 'Kuota penuh.',
  });
  const closed = appReducer(warned, {
    type: 'SET_STORAGE_WARNING',
    warning: undefined,
    conflict: false,
  });
  assert.equal(closed.storageConflict, false);
  assert.equal(closed.storageWarning, undefined);
});

let createRootImpl: ((container: Element | DocumentFragment) => Root) | null = null;
before(async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const savedWindow = g.window;
  const savedDocument = g.document;
  const bootstrapDom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost:3000/',
  });
  g.window = bootstrapDom.window;
  g.document = bootstrapDom.window.document;
  try {
    const mod = await import('react-dom/client');
    createRootImpl = mod.createRoot;
  } finally {
    bootstrapDom.window.close();
    if (savedWindow === undefined) delete g.window;
    else g.window = savedWindow;
    if (savedDocument === undefined) delete g.document;
    else g.document = savedDocument;
  }
});

test('Tahap 4 UI: konflik antar-tab tidak bisa ditutup, pemulihan Timpa mengaktifkan lagi penyimpanan', () => {
  assert.ok(createRootImpl);
  const g = globalThis as unknown as Record<string, unknown>;
  const keys = [
    'window', 'document', 'Node', 'Element', 'HTMLElement', 'HTMLInputElement',
    'HTMLButtonElement', 'Event', 'KeyboardEvent', 'MouseEvent',
    'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;
  const saved = new Map(keys.map((k) => [k, g[k]]));
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  // Data tab lain yang tidak boleh tertimpa sebelum user memilih pemulihan.
  w.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ profile: { ...SAMPLE_PROFILE_FOR_TEST, niche: 'Niche Tab Lain' }, profileConfigured: true })
  );
  Object.assign(g, {
    window: w,
    document: w.document,
    Node: w.Node,
    Element: w.Element,
    HTMLElement: w.HTMLElement,
    HTMLInputElement: w.HTMLInputElement,
    HTMLButtonElement: w.HTMLButtonElement,
    Event: w.Event,
    KeyboardEvent: w.KeyboardEvent,
    MouseEvent: w.MouseEvent,
    requestAnimationFrame: w.requestAnimationFrame.bind(w),
    cancelAnimationFrame: w.cancelAnimationFrame.bind(w),
    getComputedStyle: w.getComputedStyle.bind(w),
    IS_REACT_ACT_ENVIRONMENT: true,
  });

  let storeApi!: StoreContextValue;
  const Probe: React.FC = () => {
    storeApi = useStore();
    return React.createElement(AppShell, null, React.createElement('p', null, 'Isi'));
  };
  const rootEl = w.document.getElementById('root')!;
  const root = createRootImpl(rootEl);
  try {
    act(() => {
      root.render(
        React.createElement(
          StoreProvider,
          null,
          React.createElement(PipelineProvider, null, React.createElement(Probe))
        )
      );
    });
    // Tab lain mengubah data setelah tab ini termuat.
    w.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ profile: { ...SAMPLE_PROFILE_FOR_TEST, niche: 'Niche Tab Lain 2' }, profileConfigured: true })
    );
    act(() => {
      w.dispatchEvent(new w.StorageEvent('storage', { key: STORAGE_KEY }));
    });
    assert.equal(storeApi.state.storageConflict, true);
    // Banner konflik tidak punya tombol tutup; jalur pemulihan ada di banner + sidebar.
    assert.equal(rootEl.querySelector('[aria-label="Tutup peringatan"]'), null);
    const overwriteButtons = Array.from(rootEl.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'Timpa dengan data tab ini'
    );
    assert.ok(overwriteButtons.length >= 2, 'pemulihan tersedia di banner dan sidebar');

    // Suntingan saat konflik tidak menimpa data tab lain.
    act(() => {
      storeApi.dispatch({
        type: 'SET_PROFILE',
        profile: { ...SAMPLE_PROFILE_FOR_TEST, niche: 'Niche Tab Ini' },
      });
    });
    act(() => {
      w.dispatchEvent(new w.Event('beforeunload'));
    });
    assert.ok(w.localStorage.getItem(STORAGE_KEY)?.includes('Niche Tab Lain 2'));

    // Pemulihan eksplisit mereset flag dan penyimpanan aktif lagi.
    act(() => {
      (overwriteButtons[0] as HTMLButtonElement).click();
    });
    assert.equal(storeApi.state.storageConflict, false);
    act(() => {
      storeApi.dispatch({
        type: 'SET_PROFILE',
        profile: { ...SAMPLE_PROFILE_FOR_TEST, niche: 'Niche Setelah Pulih' },
      });
    });
    act(() => {
      w.dispatchEvent(new w.Event('beforeunload'));
    });
    assert.ok(w.localStorage.getItem(STORAGE_KEY)?.includes('Niche Setelah Pulih'));
  } finally {
    act(() => root.unmount());
    w.close();
    for (const k of keys) {
      const prev = saved.get(k);
      if (prev === undefined) delete g[k];
      else g[k] = prev;
    }
  }
});

test('Tahap 4: loadActors korup memberi peringatan + cadangan mentah, bukan diam-diam kosong', () => {
  const storage = new MockStorage();
  storage.setItem(ACTORS_STORAGE_KEY, '{rusak');
  const loaded = loadActorsWithStatus(storage);
  assert.deepEqual(loaded.actors, []);
  assert.ok(loaded.warning?.includes('bermasalah'));
  assert.equal(loaded.corruptBackedUp, true);
  assert.equal(storage.getItem(ACTORS_CORRUPT_BACKUP_KEY), '{rusak');
});

test('Tahap 4: loadActors sebagian korup mempertahankan aktor valid dan melaporkan yang dilewati', () => {
  const storage = new MockStorage();
  storage.setItem(
    ACTORS_STORAGE_KEY,
    JSON.stringify([makeActor(), { id: 'rusak' }, makeActor()])
  );
  const loaded = loadActorsWithStatus(storage);
  assert.equal(loaded.actors.length, 1);
  assert.equal(loaded.droppedCount, 2);
  assert.ok(loaded.warning?.includes('2 entri'));
  assert.ok(storage.getItem(ACTORS_CORRUPT_BACKUP_KEY));
});

test('Tahap 4: saveActors menolak menimpa data korup bila cadangan lama berbeda, lalu bisa setelah cadangan dibersihkan', () => {
  const storage = new MockStorage();
  storage.setItem(ACTORS_STORAGE_KEY, '{korup-baru');
  storage.setItem(ACTORS_CORRUPT_BACKUP_KEY, '{korup-lama');
  assert.throws(() => saveActors([makeActor()], storage), /tidak ditimpa/);
  assert.equal(storage.getItem(ACTORS_STORAGE_KEY), '{korup-baru');

  clearActorsCorruptBackup(storage);
  saveActors([makeActor()], storage);
  assert.equal(storage.getItem(ACTORS_CORRUPT_BACKUP_KEY), '{korup-baru');
  assert.equal(loadActorsWithStatus(storage).actors.length, 1);
});

test('Tahap 4: saveActors error kuota berpesan jelas dan data lama utuh', () => {
  const storage = new MockStorage();
  saveActors([makeActor('actor-lama', 'asset-lama')], storage);
  const beforeRaw = storage.getItem(ACTORS_STORAGE_KEY);
  storage.failSetForKey = ACTORS_STORAGE_KEY;
  assert.throws(
    () => saveActors([makeActor()], storage),
    (err: unknown) =>
      err instanceof ActorStorageError && err.quota && /Kuota penyimpanan browser penuh/.test(err.message)
  );
  assert.equal(storage.getItem(ACTORS_STORAGE_KEY), beforeRaw);
});

test('Tahap 4: commitNewActor rollback foto bila metadata gagal tersimpan', async () => {
  const deleted: string[] = [];
  await assert.rejects(
    commitNewActor([], makeActor(), {
      persistActors: () => {
        throw new ActorStorageError('Kuota penyimpanan browser penuh; aktor belum tersimpan.', true);
      },
      deletePhoto: async (assetId) => {
        deleted.push(assetId);
      },
    }),
    /Kuota/
  );
  assert.deepEqual(deleted, ['asset-1']);
});

test('Tahap 4: deleteActorAtomically metadata dulu, foto gagal = aktor dipulihkan', async () => {
  const order: string[] = [];
  const existing = [makeActor()];
  await assert.rejects(
    deleteActorAtomically(existing, existing[0], {
      persistActors: (list) => order.push(`persist:${list.length}`),
      deletePhoto: async () => {
        order.push('delete-photo');
        throw new Error('idb gagal');
      },
    }),
    /dikembalikan seperti semula/
  );
  assert.deepEqual(order, ['persist:0', 'delete-photo', 'persist:1']);

  // Metadata gagal: foto tidak disentuh sama sekali.
  let photoTouched = false;
  await assert.rejects(
    deleteActorAtomically(existing, existing[0], {
      persistActors: () => {
        throw new Error('kuota');
      },
      deletePhoto: async () => {
        photoTouched = true;
      },
    }),
    /kuota/
  );
  assert.equal(photoTouched, false);
});

function createMockIdb() {
  const storeData = new Map<string, Record<string, unknown>>();
  const makeReq = (run: () => unknown) => {
    const req: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null };
    setTimeout(() => {
      try {
        req.result = run();
        (req.onsuccess as ((ev: Event) => void) | null)?.(new Event('success'));
      } catch (err) {
        req.error = err;
        (req.onerror as ((ev: Event) => void) | null)?.(new Event('error'));
      }
    }, 0);
    return req;
  };
  const dbObj = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => ({ createIndex: () => {} }),
    close: () => {},
    transaction: () => {
      const tx: Record<string, unknown> = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: () => ({
          put: (record: Record<string, unknown>) => {
            storeData.set(String(record.id), record);
            setTimeout(() => (tx.oncomplete as ((ev: Event) => void) | null)?.(new Event('complete')), 0);
          },
          get: (id: string) => makeReq(() => storeData.get(id)),
          delete: (id: string) => {
            storeData.delete(id);
            setTimeout(() => (tx.oncomplete as ((ev: Event) => void) | null)?.(new Event('complete')), 0);
          },
          clear: () => {
            storeData.clear();
            setTimeout(() => (tx.oncomplete as ((ev: Event) => void) | null)?.(new Event('complete')), 0);
          },
          count: () => makeReq(() => storeData.size),
          getAll: () => makeReq(() => Array.from(storeData.values())),
          index: () => ({
            getAll: (projectId: string) =>
              makeReq(() => Array.from(storeData.values()).filter((r) => r.projectId === projectId)),
          }),
        }),
      };
      return tx;
    },
  };
  return {
    storeData,
    factory: {
      open: () => {
        const req: Record<string, unknown> = {
          result: dbObj,
          error: null,
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
        };
        setTimeout(() => {
          (req.onupgradeneeded as ((ev: Event) => void) | null)?.(new Event('upgradeneeded'));
          (req.onsuccess as ((ev: Event) => void) | null)?.(new Event('success'));
        }, 0);
        return req;
      },
    } as unknown as IDBFactory,
  };
}

test('Tahap 4: clearLocalData menghapus + mengonfirmasi metadata aktor, foto/aset, timeline, dan state utama', async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevWindow = g.window;
  const prevIdb = g.indexedDB;
  const storage = new MockStorage();
  for (const key of [STORAGE_KEY, CORRUPT_BACKUP_KEY, TIMELINE_STORAGE_KEY, ACTORS_STORAGE_KEY, ACTORS_CORRUPT_BACKUP_KEY]) {
    storage.setItem(key, 'data-tes');
  }
  const mock = createMockIdb();
  mock.storeData.set('asset-1', { id: 'asset-1', projectId: 'actor-library' });
  g.window = { localStorage: storage };
  g.indexedDB = mock.factory;
  try {
    const result = await clearLocalData();
    assert.equal(result.ok, true, result.failures.join(' '));
    assert.equal(result.metadataCleared, true);
    for (const key of [STORAGE_KEY, CORRUPT_BACKUP_KEY, TIMELINE_STORAGE_KEY, ACTORS_STORAGE_KEY, ACTORS_CORRUPT_BACKUP_KEY]) {
      assert.equal(storage.getItem(key), null, key);
    }
    assert.equal(mock.storeData.size, 0);
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
    if (prevIdb === undefined) delete g.indexedDB;
    else g.indexedDB = prevIdb;
  }
});

test('Tahap 4: clearLocalData melaporkan kegagalan IndexedDB, tidak mengklaim tuntas', async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevWindow = g.window;
  const prevIdb = g.indexedDB;
  const storage = new MockStorage();
  storage.setItem(ACTORS_STORAGE_KEY, '[]');
  g.window = { localStorage: storage };
  delete g.indexedDB;
  try {
    const result = await clearLocalData();
    assert.equal(result.ok, false);
    assert.equal(result.metadataCleared, true);
    assert.ok(result.failures.some((f) => f.includes('IndexedDB')));
    assert.equal(storage.getItem(ACTORS_STORAGE_KEY), null);
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
    if (prevIdb === undefined) delete g.indexedDB;
    else g.indexedDB = prevIdb;
  }
});

test('Tahap 4: ekspor/impor mencakup aktor + foto; file lama tanpa aktor tetap valid', () => {
  const exported = exportAll(persistedFixture(), {
    actors: [makeActor()],
    actorPhotos: [photoPayload()],
  });
  const imported = importAll(JSON.stringify(exported));
  assert.ok(imported.ok);
  if (imported.ok) {
    assert.equal(imported.file.actors?.length, 1);
    assert.equal(imported.file.actorPhotos?.length, 1);
    assert.equal(countMissingActorPhotos(imported.file.actors, imported.file.actorPhotos), 0);
  }

  const legacy = exportAll(persistedFixture());
  const legacyImported = importAll(JSON.stringify(legacy));
  assert.ok(legacyImported.ok);
  if (legacyImported.ok) assert.equal(legacyImported.file.actors, undefined);

  // Foto yang tidak cocok metadata aktor ditolak skema.
  const mismatched = { ...exported, actorPhotos: [photoPayload('actor-1', 'asset-lain')] };
  assert.equal(importAll(JSON.stringify(mismatched)).ok, false);
});

test('Tahap 4: collectActorExport menyertakan foto valid dan memperingatkan foto hilang', async () => {
  const bundle = await collectActorExport(
    [makeActor('actor-1', 'asset-ada'), makeActor('actor-2', 'asset-hilang')],
    async (assetId) =>
      assetId === 'asset-ada'
        ? {
            id: assetId,
            projectId: 'actor-library',
            kind: 'image' as const,
            name: 'foto.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: 4,
            blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }),
            createdAt: new Date().toISOString(),
          }
        : null
  );
  assert.equal(bundle.actors.length, 2);
  assert.equal(bundle.actorPhotos.length, 1);
  assert.ok(bundle.warnings.some((w) => w.includes('tidak ditemukan')));
});

test('Tahap 4: applyActorImport mengganti aktor lama, me-remap assetId, menghapus foto lama', async () => {
  const deleted: string[] = [];
  let persisted: ActorProfile[] = [];
  const result = await applyActorImport([makeActor()], [photoPayload()], {
    existingActors: [makeActor('actor-lama', 'asset-lama')],
    savePhotoBlob: async () => 'asset-baru-123',
    deletePhoto: async (assetId) => {
      deleted.push(assetId);
    },
    persistActors: (list) => {
      persisted = list;
    },
  });
  assert.equal(result.actors[0].referencePhotos[0].assetId, 'asset-baru-123');
  assert.equal(persisted[0].referencePhotos[0].assetId, 'asset-baru-123');
  assert.deepEqual(deleted, ['asset-lama']);
});

test('Tahap 4: applyActorImport file lama (tanpa aktor) menghapus aktor lama, tidak mencampur diam-diam', async () => {
  const deleted: string[] = [];
  let persisted: ActorProfile[] | null = null;
  const result = await applyActorImport(undefined, undefined, {
    existingActors: [makeActor('actor-lama', 'asset-lama')],
    savePhotoBlob: async () => 'tidak-dipakai',
    deletePhoto: async (assetId) => {
      deleted.push(assetId);
    },
    persistActors: (list) => {
      persisted = list;
    },
  });
  assert.deepEqual(result.actors, []);
  assert.deepEqual(persisted, []);
  assert.deepEqual(deleted, ['asset-lama']);
});

test('Tahap 4: applyActorImport gagal persist = foto baru di-rollback, foto lama utuh', async () => {
  const deleted: string[] = [];
  await assert.rejects(
    applyActorImport([makeActor()], [photoPayload()], {
      existingActors: [makeActor('actor-lama', 'asset-lama')],
      savePhotoBlob: async () => 'asset-baru-123',
      deletePhoto: async (assetId) => {
        deleted.push(assetId);
      },
      persistActors: () => {
        throw new Error('Kuota penyimpanan browser penuh');
      },
    }),
    /Kuota/
  );
  assert.deepEqual(deleted, ['asset-baru-123']);
});

test('Tahap 4: impor pemulihan darurat memuat aktor valid per-bagian dan menandai keptSections', () => {
  const payload = {
    recoveryExport: true,
    schemaVersion: 1,
    exportedAt: '2026-12-09T00:00:00.000Z',
    profile: SAMPLE_PROFILE_FOR_TEST,
    actors: [makeActor(), { id: 'rusak' }],
    actorPhotos: [photoPayload(), photoPayload('actor-1', 'asset-tidak-cocok')],
  };
  const result = importAll(JSON.stringify(payload));
  assert.ok(result.ok);
  if (result.ok && result.recovery) {
    assert.ok(result.recovery.keptSections.includes('actors'));
    assert.equal(result.recovery.partialData.actors?.length, 1);
    assert.equal(result.recovery.partialData.actorPhotos?.length, 1);
    assert.ok(result.recovery.droppedSections.some((s) => s.includes('Aktor')));
  } else {
    assert.fail('impor pemulihan harus ok dengan meta recovery');
  }

  const withoutActors = importAll(
    JSON.stringify({ ...payload, actors: undefined, actorPhotos: undefined })
  );
  assert.ok(withoutActors.ok);
  if (withoutActors.ok && withoutActors.recovery) {
    assert.equal(withoutActors.recovery.keptSections.includes('actors'), false);
  }
});
