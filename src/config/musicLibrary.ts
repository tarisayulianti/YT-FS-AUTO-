/**
 * Konfigurasi Katalog Musik YouTube Audio Library (mudah diedit).
 *
 * CATATAN PENTING:
 * - Aplikasi ini TIDAK mengunduh file lagu secara otomatis.
 * - Pengguna mengunduh audio lagu langsung dari YouTube Audio Library,
 *   lalu mengunggah file audionya secara manual ke IndexedDB pada halaman Rakit Video.
 * - Aplikasi hanya menyimpan daftar referensi lagu + bukti lisensi + logika rotasi lagu.
 * - ID katalog bawaan (YAL-*) adalah PLACEHOLDER, bukan ID lagu asli, dan
 *   sengaja ditolak validator bukti lisensi. Bukti nyata diisi user per lagu
 *   (ID/URL/tanggal unduh asli dari YouTube Audio Library) dan tersimpan di
 *   localStorage; tanpa itu klip musik katalog terblokir export final.
 */

export type MusicLicenseType = 'youtube_audio_library_no_attribution' | 'cc_by';

export interface MusicLibraryTrack {
  id: string;
  title: string;
  artist: string;
  genre: string;
  mood: string;
  youtubeAudioLibraryId: string;
  libraryUrl: string;
  downloadedAt: string;
  licenseType: MusicLicenseType;
  licenseLabel: string;
  attributionCredit?: string;
}

export const YOUTUBE_AUDIO_LIBRARY_TRACKS: readonly MusicLibraryTrack[] = [
  {
    id: 'yt_lib_ambient_focus_01',
    title: 'Calm Tech Documentary Pulse',
    artist: 'YouTube Audio Library',
    genre: 'Ambient / Electronic',
    mood: 'Calm / Focus',
    youtubeAudioLibraryId: 'YAL-DOC-001',
    libraryUrl: 'https://studio.youtube.com/audiolibrary',
    downloadedAt: '', // belum diunduh user — bukan bukti lisensi
    licenseType: 'youtube_audio_library_no_attribution',
    licenseLabel: 'YouTube Audio Library — Attribution not required',
  },
  {
    id: 'yt_lib_minimal_beats_02',
    title: 'Minimal Explainers Groove',
    artist: 'YouTube Audio Library',
    genre: 'Lo-Fi / Minimal',
    mood: 'Bright / Informative',
    youtubeAudioLibraryId: 'YAL-EXP-002',
    libraryUrl: 'https://studio.youtube.com/audiolibrary',
    downloadedAt: '', // belum diunduh user — bukan bukti lisensi
    licenseType: 'youtube_audio_library_no_attribution',
    licenseLabel: 'YouTube Audio Library — Attribution not required',
  },
  {
    id: 'yt_lib_cinematic_soft_03',
    title: 'Soft Discovery Horizon',
    artist: 'YouTube Audio Library',
    genre: 'Cinematic / Soft',
    mood: 'Inspirational',
    youtubeAudioLibraryId: 'YAL-CIN-003',
    libraryUrl: 'https://studio.youtube.com/audiolibrary',
    downloadedAt: '', // belum diunduh user — bukan bukti lisensi
    licenseType: 'youtube_audio_library_no_attribution',
    licenseLabel: 'YouTube Audio Library — Attribution not required',
  },
];

export function hasMusicLibraryTracks(
  tracks: readonly MusicLibraryTrack[] = YOUTUBE_AUDIO_LIBRARY_TRACKS
): boolean {
  return tracks.length > 0;
}

/**
 * Memilih lagu berikutnya secara rotasi berurutan agar episode tidak memakai lagu yang sama terus-menerus.
 */
export function selectRotatedMusicTrack(
  tracks: readonly MusicLibraryTrack[] = YOUTUBE_AUDIO_LIBRARY_TRACKS,
  options?: { lastTrackId?: string | null; rotationIndex?: number }
): MusicLibraryTrack | null {
  if (tracks.length === 0) return null;

  if (options?.lastTrackId) {
    const prevIdx = tracks.findIndex((t) => t.id === options.lastTrackId);
    if (prevIdx !== -1) {
      return tracks[(prevIdx + 1) % tracks.length];
    }
  }

  const idx = Math.max(0, options?.rotationIndex ?? 0) % tracks.length;
  return tracks[idx];
}

/**
 * Memformat bukti lisensi ke dalam format `assetSource` klip musik EDL
 * agar dikenali oleh checklist QA final di `shared/renderQc.ts`.
 */
export function formatMusicLicenseAssetSource(track: MusicLibraryTrack): string {
  const creditPart =
    track.licenseType === 'cc_by' && track.attributionCredit
      ? ` | Credit CC-BY: ${track.attributionCredit}`
      : '';
  const dlDate = track.downloadedAt.trim() || 'belum dicatat';
  return [
    'YouTube Audio Library',
    `${track.title} (${track.artist})`,
    `ID: ${track.youtubeAudioLibraryId}`,
    `URL: ${track.libraryUrl}`,
    `License: ${track.licenseLabel}`,
    `Downloaded: ${dlDate}${creditPart}`,
  ].join(' | ');
}

/** Bukti lisensi nyata yang diisi user per lagu katalog (bukan placeholder). */
export interface MusicLicenseEvidence {
  youtubeAudioLibraryId: string;
  libraryUrl: string;
  downloadedAt: string;
}

export const MUSIC_LICENSE_EVIDENCE_STORAGE_KEY = 'faceless_music_license_evidence_v1';

export function isPlaceholderMusicId(id: string | undefined | null): boolean {
  const clean = (id ?? '').trim();
  return clean.length < 3 || /^(yal-|placeholder|contoh|dummy|test)/i.test(clean);
}

/**
 * Validasi bukti lisensi katalog: ID asli (bukan placeholder YAL-*),
 * URL https lagu/sumbernya, dan tanggal unduh asli (YYYY-MM-DD).
 * Mengembalikan daftar kekurangan berbahasa jelas untuk ditampilkan ke user.
 */
export function validateMusicLicenseEvidence(
  evidence: Partial<MusicLicenseEvidence> | null | undefined
): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (isPlaceholderMusicId(evidence?.youtubeAudioLibraryId)) {
    missing.push('ID lagu asli dari YouTube Audio Library (ID placeholder katalog YAL-* tidak diterima)');
  }
  const url = (evidence?.libraryUrl ?? '').trim();
  let urlOk = false;
  try {
    urlOk = new URL(url).protocol === 'https:';
  } catch {
    urlOk = false;
  }
  if (!urlOk) missing.push('URL https lagu/sumber lisensinya');
  const date = (evidence?.downloadedAt ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
    missing.push('tanggal unduh asli (YYYY-MM-DD)');
  }
  return { ok: missing.length === 0, missing };
}

export function musicLicenseEvidenceMissingMessage(
  evidence: Partial<MusicLicenseEvidence> | null | undefined
): string {
  const { ok, missing } = validateMusicLicenseEvidence(evidence);
  if (ok) return '';
  return `Bukti lisensi musik belum lengkap: lengkapi ${missing.join(', ')} pada panel Katalog Musik di halaman Rakit Video. Tanpa bukti asli itu export final terblokir.`;
}

/** Terapkan bukti user ke lagu katalog; tanpa bukti valid lagu tetap apa adanya (terblokir final). */
export function applyMusicLicenseEvidence(
  track: MusicLibraryTrack,
  evidence: Partial<MusicLicenseEvidence> | null | undefined
): MusicLibraryTrack {
  if (!validateMusicLicenseEvidence(evidence).ok || !evidence) return track;
  return {
    ...track,
    youtubeAudioLibraryId: evidence.youtubeAudioLibraryId!.trim(),
    libraryUrl: evidence.libraryUrl!.trim(),
    downloadedAt: evidence.downloadedAt!.trim(),
  };
}

type EvidenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

function defaultEvidenceStorage(): EvidenceStorage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Baca bukti tersimpan per id lagu katalog; data rusak/bentuk salah = kosong (tidak mengarang bukti). */
export function loadMusicLicenseEvidence(
  storage: EvidenceStorage | null = defaultEvidenceStorage()
): Record<string, MusicLicenseEvidence> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(MUSIC_LICENSE_EVIDENCE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, MusicLicenseEvidence> = {};
    for (const [trackId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const rec = value as Record<string, unknown>;
      const evidence: MusicLicenseEvidence = {
        youtubeAudioLibraryId: typeof rec.youtubeAudioLibraryId === 'string' ? rec.youtubeAudioLibraryId : '',
        libraryUrl: typeof rec.libraryUrl === 'string' ? rec.libraryUrl : '',
        downloadedAt: typeof rec.downloadedAt === 'string' ? rec.downloadedAt : '',
      };
      if (validateMusicLicenseEvidence(evidence).ok) out[trackId] = evidence;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Simpan bukti satu lagu. Bukti tidak valid DITOLAK (tidak disimpan sebagai
 * bukti palsu) dan kekurangannya dikembalikan untuk ditampilkan.
 */
export function saveMusicLicenseEvidence(
  trackId: string,
  evidence: MusicLicenseEvidence,
  storage: EvidenceStorage | null = defaultEvidenceStorage()
): { ok: boolean; missing: string[]; all: Record<string, MusicLicenseEvidence> } {
  const check = validateMusicLicenseEvidence(evidence);
  const all = loadMusicLicenseEvidence(storage);
  if (!check.ok) return { ok: false, missing: check.missing, all };
  const clean: MusicLicenseEvidence = {
    youtubeAudioLibraryId: evidence.youtubeAudioLibraryId.trim(),
    libraryUrl: evidence.libraryUrl.trim(),
    downloadedAt: evidence.downloadedAt.trim(),
  };
  all[trackId] = clean;
  if (storage) {
    try {
      storage.setItem(MUSIC_LICENSE_EVIDENCE_STORAGE_KEY, JSON.stringify(all));
    } catch {
      return { ok: false, missing: ['penyimpanan browser tidak tersedia/penuh'], all };
    }
  }
  return { ok: true, missing: [], all };
}

/**
 * Ganti seluruh bukti lisensi musik (impor cadangan). Hanya bukti valid
 * yang ditulis; bukti tidak valid ditolak seluruhnya agar tidak ada
 * bukti palsu/setengah yang tersimpan.
 */
export function replaceMusicLicenseEvidence(
  record: Record<string, MusicLicenseEvidence>,
  storage: EvidenceStorage | null = defaultEvidenceStorage()
): void {
  const clean: Record<string, MusicLicenseEvidence> = {};
  for (const [trackId, evidence] of Object.entries(record)) {
    const check = validateMusicLicenseEvidence(evidence);
    if (!check.ok) {
      throw new Error(
        `Bukti lisensi musik ${trackId} tidak valid: ${check.missing.join(', ')}.`
      );
    }
    clean[trackId] = {
      youtubeAudioLibraryId: evidence.youtubeAudioLibraryId.trim(),
      libraryUrl: evidence.libraryUrl.trim(),
      downloadedAt: evidence.downloadedAt.trim(),
    };
  }
  if (!storage) {
    throw new Error('Penyimpanan browser tidak tersedia untuk bukti lisensi musik.');
  }
  storage.setItem(MUSIC_LICENSE_EVIDENCE_STORAGE_KEY, JSON.stringify(clean));
}
