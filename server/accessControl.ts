import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorBody } from '../shared/api';
import { getEnv, isLoopbackHost, type ServerEnv } from './config';

export const MIN_API_TOKEN_LENGTH = 16;

const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]'];

function deny(res: Response, status: 401 | 403, message: string): void {
  const body: ApiErrorBody = { error: { code: 'unauthorized', message } };
  res.status(status).json(body);
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function tokenMatches(provided: string, expected: string): boolean {
  return timingSafeEqual(digest(provided), digest(expected));
}

/**
 * ALLOWED_HOSTS mendukung wildcard satu label `*.domain` (mis.
 * `*.tunnelmole.net`) untuk tunnel yang subdomainnya berganti tiap start.
 * Wildcard tidak cocok dengan domain telanjangnya dan tidak melintasi label.
 */
export function hostAllowed(hostname: string, allowedHosts: string[]): boolean {
  return allowedHosts.some((pattern) => {
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1); // ".domain"
      if (!hostname.endsWith(suffix)) return false;
      const label = hostname.slice(0, -suffix.length);
      return label.length > 0 && !label.includes('.');
    }
    return hostname === pattern;
  });
}

function hostnameOf(hostHeader: string | undefined): string {
  if (!hostHeader) return '';
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Masalah konfigurasi keamanan saat start (null = aman):
 * - token terlalu pendek;
 * - server terekspos ke jaringan (HOST bukan loopback) tanpa token, kecuali
 *   operator memilih opt-out eksplisit ALLOW_UNAUTHENTICATED_NETWORK=true.
 */
export function networkExposureProblem(
  env: Pick<ServerEnv, 'host' | 'apiAccessToken' | 'allowUnauthenticatedNetwork'>
): string | null {
  if (env.apiAccessToken && env.apiAccessToken.length < MIN_API_TOKEN_LENGTH) {
    return `API_ACCESS_TOKEN terlalu pendek; gunakan minimal ${MIN_API_TOKEN_LENGTH} karakter acak.`;
  }
  if (!isLoopbackHost(env.host) && !env.apiAccessToken && !env.allowUnauthenticatedNetwork) {
    return (
      `Server akan terbuka di jaringan (HOST=${env.host}) tanpa autentikasi. ` +
      'Setel API_ACCESS_TOKEN (minimal 16 karakter) agar semua /api wajib memakai token, ' +
      'atau setel ALLOW_UNAUTHENTICATED_NETWORK=true bila akses sudah dibatasi gateway/VPN tepercaya.'
    );
  }
  return null;
}

/**
 * Pelindung /api:
 * - API_ACCESS_TOKEN diset → wajib header `Authorization: Bearer <token>`
 *   (token di header, bukan cookie, jadi CSRF tidak mungkin). /healthz bebas.
 * - Tanpa token → cek Origin (lintas-situs ditolak) dan, bila server terikat
 *   loopback, cek Host (menutup DNS-rebinding terhadap server lokal).
 */
export function apiAccessGuard(req: Request, res: Response, next: NextFunction): void {
  if (req.path === '/healthz') {
    next();
    return;
  }
  const env = getEnv();

  if (env.apiAccessToken) {
    const auth = req.headers.authorization ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(auth);
    if (!match || !tokenMatches(match[1].trim(), env.apiAccessToken)) {
      deny(res, 401, 'Token akses diperlukan atau salah. Masukkan token akses server yang benar.');
      return;
    }
    next();
    return;
  }

  const hostHeader = req.headers.host;
  if (isLoopbackHost(env.host)) {
    const hostname = hostnameOf(hostHeader);
    if (!LOOPBACK_HOSTNAMES.includes(hostname) && !hostAllowed(hostname, env.allowedHosts)) {
      deny(
        res,
        403,
        'Host tidak diizinkan. Akses lewat localhost/127.0.0.1, atau tambahkan domain ke ALLOWED_HOSTS, atau setel API_ACCESS_TOKEN.'
      );
      return;
    }
  }

  const origin = req.headers.origin;
  if (origin !== undefined) {
    let allowed = false;
    try {
      const url = new URL(origin);
      const sameOrigin = url.host.toLowerCase() === (hostHeader ?? '').toLowerCase();
      allowed = sameOrigin || env.allowedOrigins.includes(url.origin.toLowerCase());
    } catch {
      allowed = false;
    }
    if (!allowed) {
      deny(res, 403, 'Origin tidak diizinkan untuk server ini.');
      return;
    }
  }
  next();
}
