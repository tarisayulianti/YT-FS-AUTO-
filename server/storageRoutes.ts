import express, { type Request, type Response, type Router } from 'express';
import {
  AssetStoreError,
  KV_KEYS,
  KvStoreError,
  MAX_ASSET_BYTES,
  createBackup,
  deleteAsset,
  getAssetMeta,
  listAssets,
  listBackups,
  listKv,
  readAsset,
  restoreBackup,
  saveAsset,
  storageStatus,
  writeKv,
  deleteKv,
  type AssetKind,
} from './dataStore';
import { AppApiError } from './validation';

/** Ubah galat penyimpanan jadi galat API yang aman ditampilkan. */
function toApiError(err: unknown): unknown {
  if (err instanceof KvStoreError) {
    return new AppApiError(err.status >= 500 ? 'provider_error' : 'invalid_request', err.status, err.message);
  }
  if (err instanceof AssetStoreError) {
    return new AppApiError('invalid_request', 400, err.message);
  }
  return err;
}

function first(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/**
 * Rute /api/storage/*: dokumen aplikasi (kv), aset media, backup/pulihkan.
 * Dipasang di belakang apiAccessGuard oleh registerRoutes.
 */
export function createStorageRouter(onError: (res: Response, err: unknown) => void): Router {
  const r = express.Router();
  const guard =
    (fn: (req: Request, res: Response) => void) => (req: Request, res: Response) => {
      try {
        fn(req, res);
      } catch (err) {
        onError(res, toApiError(err));
      }
    };

  r.get(
    '/status',
    guard((_req, res) => {
      res.json(storageStatus());
    })
  );

  r.get(
    '/kv',
    guard((_req, res) => {
      res.json({ keys: KV_KEYS, entries: listKv() });
    })
  );

  r.put(
    '/kv/:key',
    guard((req, res) => {
      const value = (req.body as { value?: unknown } | undefined)?.value;
      if (typeof value !== 'string') {
        throw new AppApiError('invalid_request', 400, 'Body harus berisi {"value": "<teks>"}.');
      }
      const saved = writeKv(first(req.params.key), value);
      res.json({ key: req.params.key, updatedAt: saved.updatedAt });
    })
  );

  r.delete(
    '/kv/:key',
    guard((req, res) => {
      deleteKv(first(req.params.key));
      res.json({ ok: true });
    })
  );

  r.get(
    '/assets',
    guard((req, res) => {
      const projectId = first(req.query.projectId) || undefined;
      res.json({ assets: listAssets(projectId) });
    })
  );

  r.get(
    '/assets/:id/meta',
    guard((req, res) => {
      const meta = getAssetMeta(first(req.params.id));
      if (!meta) throw new AppApiError('invalid_request', 404, 'Aset tidak ditemukan.');
      res.json({ meta });
    })
  );

  r.get(
    '/assets/:id',
    guard((req, res) => {
      const found = readAsset(first(req.params.id));
      if (!found) throw new AppApiError('invalid_request', 404, 'Aset tidak ditemukan.');
      res.setHeader('Content-Type', found.meta.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', 'attachment');
      res.setHeader('Content-Length', String(found.data.length));
      res.end(found.data);
    })
  );

  r.put(
    '/assets/:id',
    express.raw({ type: () => true, limit: MAX_ASSET_BYTES }),
    guard((req, res) => {
      const q = req.query;
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const clipId = first(q.clipId);
      const saved = saveAsset(
        first(req.params.id),
        {
          projectId: first(q.projectId),
          ...(clipId ? { clipId } : {}),
          kind: first(q.kind) as AssetKind,
          name: first(q.name),
          mimeType: first(q.mimeType),
          createdAt: first(q.createdAt),
        },
        body
      );
      res.json(saved);
    })
  );

  r.delete(
    '/assets/:id',
    guard((req, res) => {
      deleteAsset(first(req.params.id));
      res.json({ ok: true });
    })
  );

  r.get(
    '/backups',
    guard((_req, res) => {
      res.json({ backups: listBackups() });
    })
  );

  r.post(
    '/backups',
    guard((_req, res) => {
      res.json({ backup: createBackup() });
    })
  );

  r.post(
    '/backups/:id/restore',
    guard((req, res) => {
      res.json(restoreBackup(first(req.params.id)));
    })
  );

  return r;
}
