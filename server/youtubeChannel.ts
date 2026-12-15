import { AppApiError } from './validation';

/**
 * Resolusi URL channel YouTube menjadi video terbaru channel tersebut.
 *
 * Gemini hanya menerima URL video (fileData), bukan URL channel — link
 * channel (@handle, /channel/UC..., /c/..., /user/...) ditolak HTTP 400
 * INVALID_ARGUMENT. Modul ini mengambil halaman /videos (atau RSS untuk
 * /channel/UC...) server-side tanpa kunci YouTube API, mengekstrak videoId
 * pertama yang valid, dan mengembalikan URL video-nya.
 */

export type YoutubeUrlKind =
  | { kind: 'video'; videoId: string }
  | { kind: 'channel'; channelPath: string; channelId?: string }
  | { kind: 'unknown' };

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);

export function classifyYoutubeUrl(rawUrl: string): YoutubeUrlKind {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { kind: 'unknown' };
  }
  if (parsed.protocol !== 'https:') return { kind: 'unknown' };
  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be') {
    const id = segments[0] ?? '';
    return VIDEO_ID_RE.test(id) ? { kind: 'video', videoId: id } : { kind: 'unknown' };
  }
  if (!YOUTUBE_HOSTS.has(host)) return { kind: 'unknown' };

  const [first, second] = segments;
  if (first === 'watch') {
    const id = parsed.searchParams.get('v') ?? '';
    return VIDEO_ID_RE.test(id) ? { kind: 'video', videoId: id } : { kind: 'unknown' };
  }
  if (
    (first === 'shorts' || first === 'live' || first === 'embed' || first === 'v') &&
    second &&
    VIDEO_ID_RE.test(second)
  ) {
    return { kind: 'video', videoId: second };
  }
  if (first?.startsWith('@') && first.length > 1) {
    return { kind: 'channel', channelPath: `/${first}` };
  }
  if (first === 'channel' && second) {
    return {
      kind: 'channel',
      channelPath: `/channel/${second}`,
      channelId: CHANNEL_ID_RE.test(second) ? second : undefined,
    };
  }
  if ((first === 'c' || first === 'user') && second) {
    return { kind: 'channel', channelPath: `/${first}/${second}` };
  }
  return { kind: 'unknown' };
}

/** Ekstrak videoId pertama yang valid dari HTML halaman /videos atau RSS. */
export function extractFirstVideoId(text: string): string | null {
  const patterns = [
    /<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/,
    /"videoId"\s*:\s*"([A-Za-z0-9_-]{11})"/,
    /\/watch\?v=([A-Za-z0-9_-]{11})/,
    /\/shorts\/([A-Za-z0-9_-]{11})/,
  ];
  // Ambil kemunculan paling awal di dokumen di antara semua pola, supaya
  // urutannya mengikuti urutan tampil (video terbaru lebih dulu).
  let best: { index: number; id: string } | null = null;
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match && VIDEO_ID_RE.test(match[1]) && (!best || match.index < best.index)) {
      best = { index: match.index, id: match[1] };
    }
  }
  return best?.id ?? null;
}

export type YoutubeFetcher = (url: string, init: RequestInit) => Promise<Response>;

const MAX_BYTES = 2_000_000;
const TIMEOUT_MS = 10_000;

async function fetchYoutubeText(
  url: string,
  fetcher: YoutubeFetcher,
  signal?: AbortSignal
): Promise<string> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const res = await fetcher(url, {
    signal: combined,
    redirect: 'follow',
    headers: {
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
      'accept-language': 'id-ID,id;q=0.9,en;q=0.8',
    },
  });
  // Hanya host YouTube yang boleh jadi tujuan akhir (anti redirect keluar).
  const finalHost = new URL(res.url || url).hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(finalHost)) {
    throw new Error(`redirect ke host di luar YouTube: ${finalHost}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  return text.slice(0, MAX_BYTES);
}

export interface ResolvedChannelVideo {
  videoId: string;
  videoUrl: string;
  channelUrl: string;
}

/**
 * Selesaikan URL channel menjadi URL video terbaru channel itu.
 * URL video dikembalikan apa adanya (videoUrl = input).
 */
export async function resolveYoutubeChannelToLatestVideo(
  rawUrl: string,
  options: { fetcher?: YoutubeFetcher; signal?: AbortSignal } = {}
): Promise<ResolvedChannelVideo> {
  const classified = classifyYoutubeUrl(rawUrl);
  if (classified.kind === 'video') {
    return {
      videoId: classified.videoId,
      videoUrl: rawUrl.trim(),
      channelUrl: rawUrl.trim(),
    };
  }
  if (classified.kind !== 'channel') {
    throw new AppApiError(
      'invalid_request',
      400,
      'Link YouTube tidak dikenali sebagai video atau channel. Tempel link video (youtube.com/watch?v=..., youtu.be/..., /shorts/...) atau link channel (youtube.com/@nama).'
    );
  }

  const fetcher = options.fetcher ?? fetch;
  const channelUrl = `https://www.youtube.com${classified.channelPath}`;
  const candidates = classified.channelId
    ? [
        `https://www.youtube.com/feeds/videos.xml?channel_id=${classified.channelId}`,
        `${channelUrl}/videos`,
      ]
    : [`${channelUrl}/videos`];

  for (const candidate of candidates) {
    try {
      const text = await fetchYoutubeText(candidate, fetcher, options.signal);
      const videoId = extractFirstVideoId(text);
      if (videoId) {
        return {
          videoId,
          videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
          channelUrl,
        };
      }
    } catch {
      // Coba kandidat berikutnya; kegagalan total dilaporkan di bawah.
    }
  }

  throw new AppApiError(
    'invalid_request',
    400,
    `Tidak bisa menemukan video terbaru dari channel ${channelUrl}. Pastikan link channel-nya benar dan channel punya video publik, atau tempel link video spesifik dari channel itu.`
  );
}
