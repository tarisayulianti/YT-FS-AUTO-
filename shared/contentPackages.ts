/**
 * Katalog Paket Konten (langkah 1 Persiapan) — satu sumber untuk halaman
 * Paket Konten, Studio Video, dan pipeline.
 *
 * Satu paket membawa target durasi + rasio formatnya sendiri. Pilihan user
 * disimpan di localStorage browser (kunci di bawah) dan DIBACA Studio
 * Video: paket aktif ditampilkan di form run dan target durasinya dipakai
 * pipeline sebagai targetDuration run (menang atas durasi profil).
 * Format/rasio akhir video tetap ikut platform target run — paket
 * dokumenter 16:9 yang dijalankan ke Shorts tetap vertikal 9:16, dan
 * Studio menampilkan peringatan jujur bila keduanya tidak cocok.
 */

export const CONTENT_PACKAGE_STORAGE_KEY = 'faceless-studio-content-package';

export interface ContentPackageOption {
  id: string;
  title: string;
  badge?: string;
  tags: string[];
  description: string;
  features: string[];
  /**
   * Target durasi run dalam format yang sama dengan targetDuration profil
   * ("30-60 detik", "6-10 menit") supaya bisa diparse
   * parseTargetDurationRange tanpa konversi khusus.
   */
  targetDuration: string;
  /** Rasio format paket; rasio akhir run tetap ikut platform target. */
  aspectRatio: '9:16' | '16:9';
}

export const CONTENT_PACKAGE_OPTIONS: ContentPackageOption[] = [
  {
    id: 'shorts-drama',
    title: 'Shorts Drama Percintaan',
    badge: 'Paling sering dipakai',
    tags: ['±45 detik', 'Vertikal 9:16'],
    description:
      'Cerita pendek soal hubungan yang relate: chat lama dibalas, cemburu, gengsi, nunggu kepastian.',
    features: ['Ada pemeran', 'Dialog + subtitle besar', 'Hook kuat di 3 detik pertama'],
    targetDuration: '30-60 detik',
    aspectRatio: '9:16',
  },
  {
    id: 'shorts-fakta',
    title: 'Shorts Fakta & Cerita',
    tags: ['±60 detik', 'Vertikal 9:16'],
    description:
      'Fakta mengejutkan atau cerita sejarah singkat, diceritakan dengan suara narator dan gambar pendukung.',
    features: ['Tanpa pemeran', 'Narasi + gambar', 'Judul bikin penasaran'],
    targetDuration: '45-60 detik',
    aspectRatio: '9:16',
  },
  {
    id: 'long-dokumenter',
    title: 'Video Panjang Dokumenter',
    tags: ['6–10 menit', 'Mendatar 16:9'],
    description:
      'Cerita lengkap satu topik, dibagi beberapa bab. Cocok kalau channel sudah jalan dan penonton loyal.',
    features: ['Naskah panjang per bab', 'Banyak gambar pendukung', 'Thumbnail khusus'],
    targetDuration: '6-10 menit',
    aspectRatio: '16:9',
  },
];

export const DEFAULT_CONTENT_PACKAGE_ID = CONTENT_PACKAGE_OPTIONS[0].id;

/** Cari paket berdasarkan id; undefined bila id kosong/tidak dikenal. */
export function resolveContentPackage(id?: string | null): ContentPackageOption | undefined {
  if (!id) return undefined;
  return CONTENT_PACKAGE_OPTIONS.find((o) => o.id === id);
}

/**
 * Baca id paket tersimpan di browser ini. Nilai tidak dikenal/rusak dan
 * localStorage yang tidak tersedia jatuh ke paket default — tidak pernah
 * throw, supaya Studio tetap bisa jalan.
 */
export function readStoredContentPackageId(): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return DEFAULT_CONTENT_PACKAGE_ID;
    }
    const raw = window.localStorage.getItem(CONTENT_PACKAGE_STORAGE_KEY);
    if (raw && resolveContentPackage(raw)) return raw;
  } catch {
    // Abaikan bila penyimpanan browser tidak tersedia.
  }
  return DEFAULT_CONTENT_PACKAGE_ID;
}

/**
 * Durasi target efektif sebuah run: durasi paket (bila run membawa
 * contentPackageId yang dikenal) menang atas durasi profil. Tanpa paket
 * yang dikenal, durasi profil dipakai apa adanya.
 */
export function resolveRunTargetDuration(
  contentPackageId: string | undefined | null,
  profileTargetDuration: string
): string {
  return resolveContentPackage(contentPackageId)?.targetDuration ?? profileTargetDuration;
}
