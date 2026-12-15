/**
 * Konfigurasi paket Dreamina yang berubah-ubah dan BUKAN bagian logika.
 *
 * Promo "Tanpa batas" (unlimited) Dreamina bersifat sementara dan ditentukan
 * pihak Dreamina, bukan app ini. Ubah/hapus nilai di bawah saat promo berganti;
 * tidak perlu menyentuh kode lain. Setel ke `null` bila tidak ada promo.
 * Setelah `endsAtIso` lewat, app berhenti mengklaim promo dan paket hanya
 * meminta pengguna mengecek ulang biaya di website Dreamina.
 */
export interface DreaminaPromo {
  /** Akhir promo, ISO-8601 UTC. */
  endsAtIso: string;
  /** Teks tanggal untuk manusia (zona waktu pengguna). */
  endsAtLabel: string;
}

export const DREAMINA_UNLIMITED_PROMO: DreaminaPromo | null = {
  endsAtIso: '2026-12-19T17:59:00Z',
  endsAtLabel: '20 Desember 2026 pukul 00:59 WIB',
};

export function isDreaminaPromoActive(
  promo: DreaminaPromo | null | undefined,
  now: Date = new Date()
): boolean {
  if (!promo) return false;
  const end = Date.parse(promo.endsAtIso);
  return Number.isFinite(end) && now.getTime() < end;
}
