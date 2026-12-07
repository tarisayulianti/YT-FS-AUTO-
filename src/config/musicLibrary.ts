/**
 * Konfigurasi Katalog Musik YouTube Audio Library (mudah diedit).
 *
 * CATATAN PENTING:
 * - Aplikasi ini TIDAK mengunduh file lagu secara otomatis.
 * - Pengguna mengunduh audio lagu langsung dari YouTube Audio Library,
 *   lalu mengunggah file audionya secara manual ke IndexedDB pada halaman Rakit Video.
 * - Aplikasi hanya menyimpan daftar referensi lagu + bukti lisensi + logika rotasi lagu.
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
    downloadedAt: '2026-12-01',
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
    downloadedAt: '2026-12-01',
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
    downloadedAt: '2026-12-01',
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
