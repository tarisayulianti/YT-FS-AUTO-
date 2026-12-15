/**
 * Sinyal perubahan gambar kunci (IndexedDB `keyframe-library`).
 * VisualView mengirim event ini setiap kali satu gambar kunci selesai
 * dibuat, supaya Studio Video bisa memperbarui status langkah 4
 * ("Buat gambar kunci") tanpa polling IndexedDB.
 */
export const KEYFRAME_CHANGED_EVENT = 'faceless-studio:keyframe-changed';

export function notifyKeyframeChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(KEYFRAME_CHANGED_EVENT));
}
