/**
 * Validasi base URL Provider Kustom (OpenAI-compatible).
 *
 * URL dari browser TIDAK pernah dipercaya sendirian: server hanya memakai
 * URL yang persis cocok dengan allowlist operator
 * (CUSTOM_BASE_URL_ALLOWLIST di environment server). Modul ini hanya
 * menormalisasi + menolak bentuk URL berbahaya (kredensial tertanam,
 * query/fragment, http non-loopback, IP privat/reserved, host intranet)
 * agar allowlist maupun isian UI tidak bisa menyelundupkan tujuan SSRF.
 * Kunci API tidak pernah ada di modul ini / browser.
 */

export const CUSTOM_BASE_URL_MAX_LENGTH = 300;

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function ipv4Parts(hostname: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  return parts.every((p) => p >= 0 && p <= 255) ? parts : null;
}

/** IP literal yang tidak boleh jadi tujuan server (selain loopback eksplisit). */
function isBlockedIpLiteral(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host.includes(':')) {
    // IPv6: hanya ::1 (loopback) yang boleh; sisanya (termasuk
    // IPv4-mapped ::ffff:..., link-local fe80::, ULA fc/fd) ditolak.
    return host !== '::1';
  }
  const parts = ipv4Parts(host);
  if (!parts) return false;
  const [a, b] = parts;
  if (a === 127) return host !== '127.0.0.1';
  return (
    a === 0 || // "this host" / 0.0.0.0
    a === 10 || // privat
    a === 100 && b >= 64 && b <= 127 || // CGNAT 100.64/10
    a === 169 && b === 254 || // link-local (metadata cloud)
    a === 172 && b >= 16 && b <= 31 || // privat
    a === 192 && b === 0 || // 192.0.0/24 + TEST-NET-1 192.0.2/24
    a === 192 && b === 88 && parts[2] === 99 || // 6to4 relay anycast lama
    a === 192 && b === 168 || // privat
    a === 198 && (b === 18 || b === 19) || // benchmarking
    a === 198 && b === 51 && parts[2] === 100 || // TEST-NET-2
    a === 203 && b === 0 && parts[2] === 113 || // TEST-NET-3
    a >= 224 // multicast + reserved
  );
}

const BLOCKED_HOST_SUFFIXES = ['.local', '.internal', '.lan', '.home', '.corp', '.intranet'];

/**
 * Normalisasi base URL kustom; null bila kosong/tidak aman/tidak valid.
 * Hasil: origin + path tanpa garis miring akhir, host huruf kecil,
 * port bawaan dibuang (bentuk kanonis untuk pencocokan allowlist persis).
 */
export function normalizeCustomBaseUrl(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed.length > CUSTOM_BASE_URL_MAX_LENGTH) return null;
  if (/[\s\\\u0000-\u001f\u007f]/.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  const hostname = url.hostname.toLowerCase();
  if (!hostname) return null;
  const loopback = isLoopbackHostname(hostname);
  if (url.protocol === 'http:') {
    if (!loopback) return null;
  } else if (url.protocol !== 'https:') {
    return null;
  }
  if (isBlockedIpLiteral(hostname)) return null;
  if (!loopback && !ipv4Parts(hostname)) {
    // Host intranet satu label / akhiran lokal ditolak; nama publik wajib
    // punya titik dan label yang sah.
    if (!hostname.includes('.')) return null;
    if (BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return null;
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(hostname)) {
      return null;
    }
  }
  const path = url.pathname.replace(/\/+$/, '');
  if (path.includes('//') || /%(?:2f|5c|2e)/i.test(path)) return null;
  return `${url.origin}${path}`;
}

export function isValidCustomBaseUrl(raw: string | null | undefined): boolean {
  return normalizeCustomBaseUrl(raw) !== null;
}

/**
 * Parse allowlist operator (CSV dari environment server): hanya entri yang
 * lolos validasi yang dipertahankan (fail-closed), ternormalisasi, unik.
 */
export function parseCustomBaseUrlAllowlist(raw: string | null | undefined): string[] {
  const seen = new Set<string>();
  for (const entry of (raw ?? '').split(',')) {
    const normalized = normalizeCustomBaseUrl(entry);
    if (normalized) seen.add(normalized);
  }
  return [...seen];
}

/** URL terpilih hanya sah bila ternormalisasi DAN persis ada di allowlist. */
export function resolveAllowedCustomBaseUrl(
  raw: string | null | undefined,
  allowlist: readonly string[]
): string | null {
  const normalized = normalizeCustomBaseUrl(raw);
  if (!normalized) return null;
  return allowlist.includes(normalized) ? normalized : null;
}
