/**
 * Token akses API opsional (server dengan API_ACCESS_TOKEN). Disimpan di
 * localStorage browser ini saja; dikirim sebagai `Authorization: Bearer`.
 * Server mode lokal tanpa token tidak memakai ini sama sekali.
 */
const STORAGE_KEY = 'fs.apiToken';

export function getApiToken(): string {
  try {
    return (globalThis.localStorage?.getItem(STORAGE_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function setApiToken(token: string): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, token.trim());
  } catch {
    // Penyimpanan diblokir: token hanya berlaku untuk permintaan berikutnya yang gagal lagi.
  }
}

export function clearApiToken(): void {
  try {
    globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch {
    // diabaikan
  }
}

export function apiAuthHeaders(): Record<string, string> {
  const token = getApiToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Minta token ke pengguna (dialog bawaan browser). Kosong/batal = null. */
export function promptForApiToken(): string | null {
  const w = (globalThis as { window?: { prompt?: (m: string) => string | null } }).window;
  if (typeof w?.prompt !== 'function') return null;
  const answer = w.prompt(
    'Server ini dilindungi token akses (API_ACCESS_TOKEN). Masukkan token untuk melanjutkan:'
  );
  const token = (answer ?? '').trim();
  return token ? token : null;
}
