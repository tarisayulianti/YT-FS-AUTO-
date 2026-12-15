import type { NextFunction, Request, RequestHandler, Response } from 'express';
import zlib from 'node:zlib';

/**
 * Kompresi respons teks (gzip/brotli) tanpa dependensi tambahan.
 *
 * Tunnel ke HP user lambat, sedangkan aset JS/CSS/HTML/JSON sangat bisa
 * dikompresi (index JS 279 KB -> ~81 KB brotli). Berkas yang sudah
 * terkompresi (wasm, gambar, video, zip, audio) TIDAK disentuh.
 */

export type ContentEncoding = 'br' | 'gzip';

/** Di bawah ukuran ini kompresi tidak sepadan (overhead header + CPU). */
export const COMPRESSION_MIN_BYTES = 1024;

const COMPRESSIBLE_TYPES = new Set([
  'application/javascript',
  'application/json',
  'application/manifest+json',
  'application/xml',
  'application/xhtml+xml',
  'image/svg+xml',
]);

export function isCompressibleContentType(contentType: string | undefined): boolean {
  if (!contentType) return false;
  const type = contentType.split(';', 1)[0].trim().toLowerCase();
  if (type.startsWith('text/')) return true;
  return COMPRESSIBLE_TYPES.has(type) || type.endsWith('+json') || type.endsWith('+xml');
}

/** Parse Accept-Encoding menjadi peta coding -> qvalue (0..1). */
export function parseAcceptEncoding(header: string | undefined): Map<string, number> {
  const result = new Map<string, number>();
  if (!header) return result;
  for (const part of header.split(',')) {
    const [rawCoding, ...params] = part.split(';');
    const coding = rawCoding.trim().toLowerCase();
    if (!coding) continue;
    let q = 1;
    for (const param of params) {
      const [key, value] = param.split('=').map((s) => s.trim());
      if (key.toLowerCase() === 'q') {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) q = Math.min(1, Math.max(0, parsed));
      }
    }
    result.set(coding, q);
  }
  return result;
}

/**
 * Pilih encoding terbaik yang diterima klien. Brotli diutamakan bila
 * qvalue-nya tidak lebih rendah dari gzip. `*` berlaku untuk yang tidak
 * disebut eksplisit; `identity` tidak pernah dipilih (itu artinya mentah).
 */
export function chooseContentEncoding(
  acceptEncoding: string | undefined
): ContentEncoding | undefined {
  const accepted = parseAcceptEncoding(acceptEncoding);
  if (accepted.size === 0) return undefined;
  const wildcard = accepted.get('*');
  const qBr = accepted.get('br') ?? wildcard ?? 0;
  const qGzip = accepted.get('gzip') ?? wildcard ?? 0;
  if (qBr <= 0 && qGzip <= 0) return undefined;
  return qBr >= qGzip ? 'br' : 'gzip';
}

function appendVary(res: Response, field: string): void {
  const existing = res.getHeader('Vary');
  const values = (Array.isArray(existing) ? existing.join(',') : String(existing ?? ''))
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  if (!values.some((v) => v.toLowerCase() === field.toLowerCase() || v === '*')) {
    values.push(field);
    res.setHeader('Vary', values.join(', '));
  }
}

function varyEtag(res: Response, encoding: ContentEncoding): void {
  const etag = res.getHeader('ETag');
  if (typeof etag !== 'string') return;
  // W/"abc" -> W/"abc-br"; "abc" -> "abc-br" agar cache tidak mencampur varian.
  const varied = etag.replace(/"([^"]*)"$/, `"$1-${encoding}"`);
  if (varied !== etag) res.setHeader('ETag', varied);
}

export const COMPRESSION_MAX_BYTES = 32 * 1024 * 1024;

function compressBuffer(encoding: ContentEncoding, body: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (encoding === 'br') {
      zlib.brotliCompress(
        body,
        // q5: hampir sepadat q11 untuk aset web, tapi ~50x lebih cepat.
        { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } },
        (err, out) => (err ? reject(err) : resolve(out))
      );
    } else {
      zlib.gzip(body, { level: 6 }, (err, out) => (err ? reject(err) : resolve(out)));
    }
  });
}

type WriteCallback = (error?: Error | null) => void;

/**
 * Respons teks ditahan utuh lalu dikompresi sekali kirim. Streaming lewat
 * transform zlib macet backpressure pada aset besar (pipe file menunggu
 * 'drain' yang tidak pernah datang); aset teks terbesar di app ini
 * ~335 KB dan JSON agent beberapa MB, jadi buffer utuh aman dan cepat
 * (~15 ms). Di atas COMPRESSION_MAX_BYTES respons diteruskan mentah.
 */
export function compressionMiddleware(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const encoding = chooseContentEncoding(req.headers['accept-encoding']);
    // HEAD harus melaporkan Content-Length asli; Range butuh byte persis.
    if (req.method === 'HEAD' || req.headers.range) {
      next();
      return;
    }

    const originalWrite = res.write.bind(res);
    const originalEnd = res.end.bind(res);
    const originalWriteHead = res.writeHead.bind(res);
    const originalFlushHeaders = res.flushHeaders.bind(res);

    let passthrough = false;
    let buffered: Buffer[] = [];
    let bufferedBytes = 0;

    const toBuffer = (chunk: unknown, chunkEncoding?: unknown): Buffer =>
      Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(
            chunk as string,
            typeof chunkEncoding === 'string' ? (chunkEncoding as BufferEncoding) : 'utf8'
          );

    const ensureHeaders = (): void => {
      if (!res.headersSent) originalWriteHead(res.statusCode);
    };

    /** Layak dikompresi? Diputuskan di akhir, saat header sudah final. */
    const eligible = (totalBytes: number): boolean => {
      if (res.headersSent) return false;
      if (res.statusCode < 200 || res.statusCode >= 300) return false;
      if (res.statusCode === 204 || res.statusCode === 205) return false;
      if (res.getHeader('Content-Encoding')) return false;
      const cacheControl = String(res.getHeader('Cache-Control') ?? '');
      if (/\bno-transform\b/i.test(cacheControl)) return false;
      const contentType = res.getHeader('Content-Type');
      if (!isCompressibleContentType(typeof contentType === 'string' ? contentType : undefined)) {
        return false;
      }
      // Respons teks bervariasi menurut Accept-Encoding, dikompresi atau tidak.
      appendVary(res, 'Accept-Encoding');
      if (!encoding) return false;
      return totalBytes >= COMPRESSION_MIN_BYTES && totalBytes <= COMPRESSION_MAX_BYTES;
    };

    const flushRaw = (finalChunk?: Buffer, cb?: WriteCallback): void => {
      passthrough = true;
      ensureHeaders();
      for (const chunk of buffered) originalWrite(chunk);
      buffered = [];
      bufferedBytes = 0;
      if (finalChunk) originalWrite(finalChunk);
      originalEnd(cb);
    };

    // writeHead eksplisit ditahan (header diterapkan, belum dikirim) agar
    // keputusan kompresi masih bisa mengubah header sebelum byte pertama.
    res.writeHead = ((statusCode: number, ...args: unknown[]) => {
      res.statusCode = statusCode;
      const headers = args.find(
        (arg): arg is Record<string, string | string[]> =>
          typeof arg === 'object' && arg !== null && !Array.isArray(arg)
      );
      if (headers) {
        for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
      }
      const headerArray = args.find((arg): arg is string[] => Array.isArray(arg));
      if (headerArray) {
        for (let i = 0; i + 1 < headerArray.length; i += 2) {
          res.setHeader(headerArray[i], headerArray[i + 1]);
        }
      }
      return res;
    }) as Response['writeHead'];

    res.flushHeaders = () => {
      // Header dipaksa keluar: kompresi tidak lagi mungkin, kirim mentah.
      if (!passthrough) {
        passthrough = true;
        ensureHeaders();
        for (const chunk of buffered) originalWrite(chunk);
        buffered = [];
        bufferedBytes = 0;
      }
      originalFlushHeaders();
    };

    res.write = ((chunk: unknown, chunkEncoding?: unknown, callback?: unknown) => {
      const cb = (typeof chunkEncoding === 'function' ? chunkEncoding : callback) as
        | WriteCallback
        | undefined;
      if (passthrough) {
        ensureHeaders();
        return originalWrite(chunk as never, chunkEncoding as never, cb as never);
      }
      const buf = toBuffer(chunk, chunkEncoding);
      buffered.push(buf);
      bufferedBytes += buf.length;
      if (bufferedBytes > COMPRESSION_MAX_BYTES) {
        // Terlalu besar untuk ditahan: teruskan mentah mulai sekarang.
        passthrough = true;
        ensureHeaders();
        for (const part of buffered) originalWrite(part);
        buffered = [];
        bufferedBytes = 0;
      }
      cb?.();
      return true;
    }) as Response['write'];

    res.end = ((chunk?: unknown, chunkEncoding?: unknown, callback?: unknown) => {
      const cb = (typeof chunk === 'function'
        ? chunk
        : typeof chunkEncoding === 'function'
          ? chunkEncoding
          : callback) as WriteCallback | undefined;
      const finalChunk =
        chunk !== undefined && typeof chunk !== 'function'
          ? toBuffer(chunk, chunkEncoding)
          : undefined;

      if (passthrough) {
        ensureHeaders();
        if (finalChunk) originalWrite(finalChunk);
        return originalEnd(cb);
      }

      if (finalChunk) {
        buffered.push(finalChunk);
        bufferedBytes += finalChunk.length;
      }
      const body = Buffer.concat(buffered, bufferedBytes);
      buffered = [];
      bufferedBytes = 0;

      if (!eligible(body.length)) {
        ensureHeaders();
        if (body.length > 0) originalWrite(body);
        return originalEnd(cb);
      }

      compressBuffer(encoding!, body)
        .then((compressed) => {
          // Hasil lebih besar dari asli (sudah acak/terkompresi): kirim asli.
          if (compressed.length >= body.length) {
            ensureHeaders();
            originalWrite(body);
            originalEnd(cb);
            return;
          }
          res.setHeader('Content-Encoding', encoding!);
          res.setHeader('Content-Length', compressed.length);
          res.removeHeader('Content-MD5');
          // Byte terkompresi tidak mendukung range atas isi asli.
          res.setHeader('Accept-Ranges', 'none');
          varyEtag(res, encoding!);
          ensureHeaders();
          originalWrite(compressed);
          originalEnd(cb);
        })
        .catch(() => {
          if (!res.headersSent) {
            ensureHeaders();
            originalWrite(body);
            originalEnd(cb);
          } else {
            res.destroy();
          }
        });
      return res;
    }) as Response['end'];

    next();
  };
}
