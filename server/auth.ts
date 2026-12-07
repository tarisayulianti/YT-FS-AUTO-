import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  AccessVerifyRequestSchema,
  type AccessLogoutResponse,
  type AccessStatusResponse,
  type AccessVerifyResponse,
  type ApiErrorBody,
} from '../shared/api';
import { AUTH_FAIL_LIMIT, AUTH_LOCK_MS, getEnv, SESSION_TTL_MS } from './config';

interface WindowCounter {
  count: number;
  resetAt: number;
}

interface SessionRecord {
  token: string;
  createdAtMs: number;
  expiresAtMs: number;
}

interface AuthFailureRecord {
  count: number;
  lockedUntil?: number;
  lastAttemptMs: number;
}

const RATE_WINDOW_MS = 60_000;
const CLEANUP_INTERVAL_MS = 60_000;
const SESSION_COOKIE_NAME = 'fs_session';

const rateCounters = new Map<string, WindowCounter>();
const strictRateCounters = new Map<string, WindowCounter>();
const sessions = new Map<string, SessionRecord>();
const authFailures = new Map<string, AuthFailureRecord>();

let dailyDateKey = currentDateKey();
let dailyCallCount = 0;
let dailyTokenCount = 0;

function currentDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function syncDailyWindow(): void {
  const today = currentDateKey();
  if (today !== dailyDateKey) {
    dailyDateKey = today;
    dailyCallCount = 0;
    dailyTokenCount = 0;
  }
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function cleanupExpiredAuthState(now = Date.now()): void {
  for (const [ip, counter] of rateCounters.entries()) {
    if (now >= counter.resetAt) {
      rateCounters.delete(ip);
    }
  }
  for (const [ip, counter] of strictRateCounters.entries()) {
    if (now >= counter.resetAt) {
      strictRateCounters.delete(ip);
    }
  }
  for (const [token, session] of sessions.entries()) {
    if (now >= session.expiresAtMs) {
      sessions.delete(token);
    }
  }
  for (const [ip, failure] of authFailures.entries()) {
    if (failure.lockedUntil !== undefined) {
      if (now >= failure.lockedUntil) {
        authFailures.delete(ip);
      }
    } else if (now - failure.lastAttemptMs >= AUTH_LOCK_MS) {
      authFailures.delete(ip);
    }
  }
}

const cleanupTimer = setInterval(() => {
  cleanupExpiredAuthState();
}, CLEANUP_INTERVAL_MS);
cleanupTimer.unref();

function sendApiError(
  res: Response,
  status: number,
  code: ApiErrorBody['error']['code'],
  message: string
): void {
  const body: ApiErrorBody = {
    error: { code, message },
  };
  res.status(status).json(body);
}

export function verifyAccessCodeTimingSafe(submitted: string, expected: string): boolean {
  if (!expected) return false;
  const digestSubmitted = crypto.createHash('sha256').update(submitted, 'utf8').digest();
  const digestExpected = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(digestSubmitted, digestExpected);
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  return Boolean(req.secure || forwardedProto === 'https');
}

function setSessionCookie(req: Request, res: Response, token: string, maxAgeSec: number): void {
  const encoded = encodeURIComponent(token);
  const cookieAttrs = isHttpsRequest(req)
    ? `HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=${maxAgeSec}`
    : `HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}`;
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=${encoded}; ${cookieAttrs}`);
}

function clearSessionCookie(req: Request, res: Response): void {
  const cookieAttrs = isHttpsRequest(req)
    ? 'HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=0'
    : 'HttpOnly; SameSite=Lax; Path=/; Max-Age=0';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; ${cookieAttrs}`);
}

function parseSessionCookie(cookieHeader: string | undefined): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key !== SESSION_COOKIE_NAME) continue;
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!rawVal) return undefined;
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return undefined;
}

function extractTokensFromRequest(req: Request): {
  bearerToken?: string;
  cookieToken?: string;
} {
  const authHeader = req.header('authorization');
  let bearerToken: string | undefined;
  if (authHeader) {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      bearerToken = match[1];
    }
  }
  const cookieToken = parseSessionCookie(req.header('cookie'));
  return { bearerToken, cookieToken };
}

function isCookieCsrfValid(req: Request): boolean {
  const secFetchSite = req.header('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return false;
  }

  const expectedHost = (
    req.header('x-forwarded-host')?.split(',')[0]?.trim() ||
    req.header('host') ||
    ''
  ).toLowerCase();

  const origin = req.header('origin')?.trim();
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      return Boolean(expectedHost && originHost === expectedHost);
    } catch {
      return false;
    }
  }

  const referer = req.header('referer')?.trim();
  if (referer) {
    try {
      const refererHost = new URL(referer).host.toLowerCase();
      return Boolean(expectedHost && refererHost === expectedHost);
    } catch {
      return false;
    }
  }

  return true;
}

function getValidSession(token: string | undefined, now = Date.now()): SessionRecord | null {
  if (!token) return null;
  const rec = sessions.get(token);
  if (!rec) return null;
  if (now >= rec.expiresAtMs) {
    sessions.delete(token);
    return null;
  }
  return rec;
}

function resolveActiveSession(
  req: Request,
  options: { enforceCookieCsrf: boolean }
): SessionRecord | null {
  const now = Date.now();
  const { bearerToken, cookieToken } = extractTokensFromRequest(req);

  const bearerSession = getValidSession(bearerToken, now);
  if (bearerSession) {
    return bearerSession;
  }

  const cookieSession = getValidSession(cookieToken, now);
  if (!cookieSession) {
    return null;
  }

  if (
    options.enforceCookieCsrf &&
    !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase()) &&
    !isCookieCsrfValid(req)
  ) {
    return null;
  }

  return cookieSession;
}

export function requireAppAccess(req: Request, res: Response, next: NextFunction): void {
  const { appAccessCode } = getEnv();
  if (!appAccessCode) {
    next();
    return;
  }

  const session = resolveActiveSession(req, { enforceCookieCsrf: true });
  if (!session) {
    sendApiError(
      res,
      401,
      'unauthorized',
      'Sesi tidak valid atau telah berakhir. Masukkan kode akses untuk melanjutkan.'
    );
    return;
  }

  next();
}

export function handleAccessStatus(req: Request, res: Response): void {
  const { appAccessCode } = getEnv();
  if (!appAccessCode) {
    const payload: AccessStatusResponse = {
      gateEnabled: false,
      authenticated: true,
    };
    res.json(payload);
    return;
  }

  const session = resolveActiveSession(req, { enforceCookieCsrf: false });
  const payload: AccessStatusResponse = {
    gateEnabled: true,
    authenticated: Boolean(session),
  };
  res.json(payload);
}

export function handleAccessVerify(req: Request, res: Response): void {
  const { appAccessCode } = getEnv();
  const ip = getClientIp(req);
  const now = Date.now();

  const existingFailure = authFailures.get(ip);
  if (existingFailure?.lockedUntil !== undefined) {
    if (now < existingFailure.lockedUntil) {
      const retrySec = Math.max(1, Math.ceil((existingFailure.lockedUntil - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      sendApiError(
        res,
        429,
        'auth_locked',
        'Terlalu banyak percobaan kode akses yang salah. Coba lagi setelah 15 menit.'
      );
      return;
    }
    authFailures.delete(ip);
  }

  if (!appAccessCode) {
    const payload: AccessVerifyResponse = {
      ok: true,
      gateEnabled: false,
    };
    res.json(payload);
    return;
  }

  const parsed = AccessVerifyRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    sendApiError(res, 400, 'invalid_request', 'Kode akses wajib diisi.');
    return;
  }

  const matched = verifyAccessCodeTimingSafe(parsed.data.code, appAccessCode);
  if (!matched) {
    const current = authFailures.get(ip);
    const nextCount = (current?.count ?? 0) + 1;

    if (nextCount >= AUTH_FAIL_LIMIT) {
      authFailures.set(ip, {
        count: nextCount,
        lockedUntil: now + AUTH_LOCK_MS,
        lastAttemptMs: now,
      });
      res.setHeader('Retry-After', String(Math.ceil(AUTH_LOCK_MS / 1000)));
      sendApiError(
        res,
        429,
        'auth_locked',
        'Terlalu banyak percobaan kode akses yang salah (5 kali). Akses dari IP ini dikunci selama 15 menit.'
      );
      return;
    }

    authFailures.set(ip, {
      count: nextCount,
      lastAttemptMs: now,
    });
    sendApiError(res, 401, 'unauthorized', 'Kode akses salah. Periksa kembali lalu coba lagi.');
    return;
  }

  authFailures.delete(ip);
  const token = crypto.randomUUID();
  const expiresAtMs = now + SESSION_TTL_MS;
  sessions.set(token, {
    token,
    createdAtMs: now,
    expiresAtMs,
  });

  setSessionCookie(req, res, token, Math.floor(SESSION_TTL_MS / 1000));
  const payload: AccessVerifyResponse = {
    ok: true,
    gateEnabled: true,
    token,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
  res.json(payload);
}

export function handleAccessLogout(req: Request, res: Response): void {
  const { bearerToken, cookieToken } = extractTokensFromRequest(req);
  if (bearerToken) {
    sessions.delete(bearerToken);
  }
  if (cookieToken) {
    sessions.delete(cookieToken);
  }
  clearSessionCookie(req, res);
  const payload: AccessLogoutResponse = { ok: true };
  res.json(payload);
}

export function rateLimiter(req: Request, res: Response, next: NextFunction): void {
  const { rateLimitPerMin } = getEnv();
  const ip = getClientIp(req);
  const now = Date.now();
  const existing = rateCounters.get(ip);

  if (!existing || now >= existing.resetAt) {
    rateCounters.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    next();
    return;
  }

  if (existing.count >= rateLimitPerMin) {
    sendApiError(
      res,
      429,
      'rate_limited',
      `Terlalu banyak permintaan dalam 1 menit (batas ${rateLimitPerMin}/menit). Tunggu sebentar lalu coba lagi.`
    );
    return;
  }

  existing.count += 1;
  next();
}

export function strictRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const { strictRateLimitPerMin } = getEnv();
  const strictLimit = strictRateLimitPerMin;
  const ip = getClientIp(req);
  const now = Date.now();
  const existing = strictRateCounters.get(ip);

  if (!existing || now >= existing.resetAt) {
    strictRateCounters.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    next();
    return;
  }

  if (existing.count >= strictLimit) {
    sendApiError(
      res,
      429,
      'rate_limited',
      `Terlalu banyak permintaan tes/katalog/OAuth dalam 1 menit (batas ${strictLimit}/menit). Tunggu sebentar lalu coba lagi.`
    );
    return;
  }

  existing.count += 1;
  next();
}

export class DailyCapError extends Error {
  readonly code = 'daily_cap' as const;
  readonly httpStatus = 429;
}

/**
 * Menghitung setiap panggilan model aktual & anggaran token harian di memori server (best-effort, reset saat server restart).
 * Dipanggil sebelum setiap request ke adapter (termasuk search tahap 1 & 2, retry, fallback, tes).
 */
export function consumeModelCall(): { used: number; cap: number } {
  const { dailyCallCap, dailyTokenCap } = getEnv();
  syncDailyWindow();

  if (dailyCallCount >= dailyCallCap) {
    throw new DailyCapError(
      `Batas panggilan model harian tercapai (${dailyCallCount}/${dailyCallCap}). Penghitung ini berbasis memori server dan akan reset otomatis keesokan hari atau saat server dimulai ulang.`
    );
  }

  if (dailyTokenCount >= dailyTokenCap) {
    throw new DailyCapError(
      `Anggaran token harian server tercapai (${dailyTokenCount}/${dailyTokenCap} token). Penghitung ini berbasis memori server dan akan reset otomatis keesokan hari atau saat server dimulai ulang.`
    );
  }

  dailyCallCount += 1;
  return { used: dailyCallCount, cap: dailyCallCap };
}

export function recordModelTokens(tokens: number | undefined): void {
  if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) {
    return;
  }
  syncDailyWindow();
  dailyTokenCount += Math.round(tokens);
}

export function getDailyCallUsage(): { used: number; cap: number } {
  const { dailyCallCap } = getEnv();
  syncDailyWindow();
  return { used: dailyCallCount, cap: dailyCallCap };
}

export function getDailyTokenUsage(): { used: number; cap: number } {
  const { dailyTokenCap } = getEnv();
  syncDailyWindow();
  return { used: dailyTokenCount, cap: dailyTokenCap };
}

export function resetAuthStateForTests(): void {
  rateCounters.clear();
  strictRateCounters.clear();
  sessions.clear();
  authFailures.clear();
  dailyDateKey = currentDateKey();
  dailyCallCount = 0;
  dailyTokenCount = 0;
}

export function getAuthStateSizesForTests(): {
  rateCounters: number;
} {
  return {
    rateCounters: rateCounters.size,
  };
}

export function seedExpiredAuthEntryForTests(ip: string, expiredAt: number): void {
  rateCounters.set(ip, { count: 1, resetAt: expiredAt });
}
