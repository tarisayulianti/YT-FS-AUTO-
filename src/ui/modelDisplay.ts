/**
 * Nama gampang + label Gratis/Berbayar untuk satu ID model (Item 7, 11 Des 2026).
 *
 * Aturan:
 * - Model kosong -> "Belum diatur", tanpa label biaya.
 * - Provider mock -> "Mock (Simulasi)", Gratis (tidak ada panggilan berbayar).
 * - Kalau katalog live punya entri model ini, pakai `name` katalog dan `isFree`-nya.
 * - Kalau tidak, rapikan ID-nya (buang prefix provider & akhiran :free) jadi nama
 *   yang bisa dibaca, dan anggap Gratis hanya kalau ID berakhiran :free;
 *   selebihnya Berbayar (pemakaian API kunci berbayar).
 */

export interface CatalogModelInfo {
  name?: string;
  isFree?: boolean;
}

export interface ModelDisplay {
  /** Nama gampang dibaca, mis. "Gemini 4 Hydrogen". */
  name: string;
  /** Label biaya; null kalau model belum diatur. */
  costLabel: 'Gratis' | 'Berbayar' | null;
  /** ID teknis asli, untuk tooltip/debug. */
  rawId: string;
}

const ACRONYMS: Record<string, string> = {
  gpt: 'GPT',
  tts: 'TTS',
  sfx: 'SFX',
  llm: 'LLM',
};

function prettifyToken(token: string): string {
  const lower = token.toLowerCase();
  if (ACRONYMS[lower]) return ACRONYMS[lower];
  // Token angka/versi (mis. "3.1", "550b", "v2") dibiarkan, kecuali awalan huruf dikapitalkan.
  if (/^\d/.test(token)) return token;
  return token.charAt(0).toUpperCase() + token.slice(1);
}

/** Rapikan ID teknis jadi nama gampang, mis. "google/gemini-2.5-flash-tts" -> "Gemini 2.5 Flash TTS". */
export function prettifyModelId(modelId: string): string {
  const withoutFree = modelId.trim().replace(/:free$/i, '');
  const lastSegment = withoutFree.split('/').pop() ?? withoutFree;
  const tokens = lastSegment.split(/[-_\s]+/).filter((t) => t.length > 0);
  if (tokens.length === 0) return modelId.trim();
  return tokens.map(prettifyToken).join(' ');
}

export function describeModel(
  providerId: string,
  modelId: string,
  catalogEntry?: CatalogModelInfo | null
): ModelDisplay {
  const rawId = modelId.trim();
  if (!rawId) {
    return { name: 'Belum diatur', costLabel: null, rawId: '' };
  }
  if (providerId === 'mock') {
    return { name: 'Mock (Simulasi)', costLabel: 'Gratis', rawId };
  }
  const catalogName = catalogEntry?.name?.trim();
  const name = catalogName ? catalogName : prettifyModelId(rawId);
  let costLabel: 'Gratis' | 'Berbayar';
  if (typeof catalogEntry?.isFree === 'boolean') {
    costLabel = catalogEntry.isFree ? 'Gratis' : 'Berbayar';
  } else if (/:free$/i.test(rawId)) {
    costLabel = 'Gratis';
  } else {
    costLabel = 'Berbayar';
  }
  return { name, costLabel, rawId };
}
