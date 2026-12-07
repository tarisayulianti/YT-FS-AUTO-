/**
 * Mengukur durasi audio asli (dalam detik) dari Blob audio di browser
 * menggunakan Web Audio API (`AudioContext.decodeAudioData`).
 * Mengembalikan `null` bila environment tidak mendukung decoding (mis. test JSDOM/headless).
 */
export async function decodeAudioDurationSec(blob: Blob): Promise<number | null> {
  if (typeof window === 'undefined') return null;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (typeof AudioCtx === 'function') {
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
      const buffer = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(buffer.slice(0));
      if (Number.isFinite(decoded.duration) && decoded.duration > 0) {
        return Math.round(decoded.duration * 100) / 100;
      }
    } catch {
      // Fallback ke pemeriksaan elemen <audio> atau null bila tidak bisa didekode
    } finally {
      if (ctx && typeof ctx.close === 'function') {
        await ctx.close().catch(() => {});
      }
    }
  }

  return null;
}
