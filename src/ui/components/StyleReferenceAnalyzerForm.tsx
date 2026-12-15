import React, { useEffect, useId, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Plus,
  Video,
  XCircle,
} from 'lucide-react';
import {
  FRAME_COUNT_MIN,
  MAX_IMAGES_MAX,
  MAX_IMAGES_MIN,
  MAX_PASTE_CHARS,
  MAX_REFERENCES,
  MAX_VIDEO_MB,
  PROVIDER_CAPABILITIES,
} from '../../../shared/constants';
import { isValidYoutubeUrl } from '../../../shared/agentInputs';
import type {
  StyleProfile,
  StyleReference,
  StyleReferenceType,
} from '../../../shared/schemas';
import { label } from '../../config/labels';
import { useAgentTask } from '../../state/agentTaskContext';
import { checkConfigAgainstServerPolicy } from '../../state/modelPolicyGuard';
import { useStore } from '../../state/store';
import {
  estimateAnalyzePayloadBytes,
  extractDenseThumbs,
  extractKeyFrames,
  resizeUploadedImages,
  type ExtractionProgress,
} from '../../style/frameExtractor';
import { computeMetrics, type LocalVisualMetrics } from '../../style/localMetrics';
import { Tooltip } from './Tooltip';

const SAFE_ANALYZE_BYTES = 4_200_000;

export interface StyleReferenceAnalyzerFormProps {
  onProfileCreated?: (profile: StyleProfile) => void;
  initialType?: StyleReferenceType;
  compact?: boolean;
}

export const StyleReferenceAnalyzerForm: React.FC<StyleReferenceAnalyzerFormProps> = ({
  onProfileCreated,
  initialType = 'description',
  compact = false,
}) => {
  const { state } = useStore();
  const { tasks, startStyleAnalysisTask, cancelTask, clearTaskMessages } = useAgentTask();
  const styleTask = tasks.style_analysis;
  const baseId = useId();
  const ytInputId = `${baseId}-yt-url`;
  const videoInputId = `${baseId}-video-upload`;
  const imagesInputId = `${baseId}-images-upload`;
  const descInputId = `${baseId}-style-desc`;
  const noteInputId = `${baseId}-style-note`;
  const refGroupLabelId = `${baseId}-ref-type-label`;

  const [refType, setRefType] = useState<StyleReferenceType>(initialType);
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [descriptionText, setDescriptionText] = useState('');
  const [note, setNote] = useState('');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<ExtractionProgress | null>(null);
  const [localMetricsPreview, setLocalMetricsPreview] = useState<LocalVisualMetrics | null>(null);
  const [localExtracting, setLocalExtracting] = useState(false);
  const [localErrorMsg, setLocalErrorMsg] = useState<string | null>(null);
  const [localSuccessMsg, setLocalSuccessMsg] = useState<string | null>(null);
  const [imagePreviewUrls, setImagePreviewUrls] = useState<string[]>([]);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);

  // Pratinjau file terpilih (lokal saja, tidak diunggah). URL objek
  // dibersihkan tiap pilihan berubah / komponen ditutup.
  useEffect(() => {
    if (typeof URL.createObjectURL !== 'function') {
      setImagePreviewUrls([]);
      return;
    }
    const urls = imageFiles.map((f) => URL.createObjectURL(f));
    setImagePreviewUrls(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [imageFiles]);

  useEffect(() => {
    if (!videoFile || typeof URL.createObjectURL !== 'function') {
      setVideoPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(videoFile);
    setVideoPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [videoFile]);

  const localExtractAbortRef = useRef<AbortController | null>(null);
  const extractingActiveRef = useRef(false);
  const refTypeBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const analyzing = localExtracting || styleTask.status === 'running';
  const errorMsg = localErrorMsg ?? styleTask.error ?? null;
  const progressMsg =
    styleTask.status === 'running'
      ? (styleTask.statusMessage ??
        'Menunggu analisis gaya di server… (job berjalan, aman lewat tunnel).')
      : null;
  const successMsg =
    localSuccessMsg ??
    (styleTask.status === 'running' ? null : (styleTask.statusMessage ?? null));

  const styleConfig =
    state.modelConfigs.find((c) => c.agentId === 'style_analyst') ??
    state.modelConfigs[0];
  const styleCapabilities = PROVIDER_CAPABILITIES[styleConfig.providerId];
  const missingImageCapability =
    (refType === 'upload_video' || refType === 'upload_images') &&
    !styleCapabilities.image;

  const activeRefCount = state.styleReferences.filter((r) => r.status !== 'failed').length;
  const canAddMoreRefs = activeRefCount < MAX_REFERENCES;

  // Alasan tombol "Analisis & Simpan Profil Gaya" nonaktif — ditampilkan
  // di sebelah tombol supaya jelas apa yang kurang.
  const descriptionTrimmedLength = descriptionText.trim().length;
  const inputMissingReason: string | null =
    refType === 'youtube_link' && !youtubeUrl.trim()
      ? 'Isi URL YouTube dulu.'
      : refType === 'youtube_link' && !isValidYoutubeUrl(youtubeUrl.trim())
        ? 'URL YouTube belum valid — pakai link youtube.com atau youtu.be.'
        : refType === 'description' && descriptionTrimmedLength < 15
          ? 'Isi deskripsi gaya dulu — lihat penghitung karakter di bawah kolom deskripsi.'
          : refType === 'upload_images' &&
              (imageFiles.length < MAX_IMAGES_MIN || imageFiles.length > MAX_IMAGES_MAX)
            ? `Pilih ${MAX_IMAGES_MIN}–${MAX_IMAGES_MAX} gambar dulu (baru ${imageFiles.length} terpilih).`
            : refType === 'upload_video' && !videoFile
              ? 'Pilih file video dulu.'
              : refType === 'upload_video' &&
                  videoFile !== null &&
                  videoFile.size > MAX_VIDEO_MB * 1024 * 1024
                ? `Video kegedean — maks ${MAX_VIDEO_MB} MB, file lo ${(videoFile.size / (1024 * 1024)).toFixed(1)} MB.`
                : null;
  const analyzeDisabledReason: string | null = !canAddMoreRefs
    ? `Maks ${MAX_REFERENCES} referensi tercapai — hapus satu referensi lama dulu.`
    : missingImageCapability
      ? 'Provider aktif tidak mendukung gambar — pilih Deskripsi Manual atau ganti provider Analis Gaya.'
      : inputMissingReason;
  const analyzeDisabled = analyzing || analyzeDisabledReason !== null;

  // Pembatalan otomatis saat unmount hanya berlaku untuk ekstraksi frame lokal browser;
  // panggilan analyzeStyle di server tetap berjalan di AgentTaskProvider agar hasil tersimpan.
  useEffect(() => {
    return () => {
      if (extractingActiveRef.current) {
        localExtractAbortRef.current?.abort();
      }
    };
  }, []);

  const handleCancelExtraction = () => {
    if (extractingActiveRef.current) {
      localExtractAbortRef.current?.abort();
    }
    if (styleTask.status === 'running') {
      cancelTask('style_analysis');
    }
  };

  const handleAnalyzeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (analyzing) return;

    setLocalErrorMsg(null);
    setLocalSuccessMsg(null);
    clearTaskMessages('style_analysis');
    setLocalMetricsPreview(null);

    if (!canAddMoreRefs) {
      setLocalErrorMsg(
        `Maksimal ${MAX_REFERENCES} referensi tersimpan. Hapus salah satu referensi lama di halaman Referensi Gaya terlebih dahulu.`
      );
      return;
    }

    const preGuard = await checkConfigAgainstServerPolicy(styleConfig);
    if (!preGuard.ok) {
      setLocalErrorMsg(preGuard.message);
      return;
    }

    const refId = `ref_${Date.now()}`;
    let sourceLabel = '';
    const extractController = new AbortController();
    localExtractAbortRef.current = extractController;
    extractingActiveRef.current = true;
    setLocalExtracting(true);
    try {
      let payloadRef: {
        referenceId: string;
        referenceType: StyleReferenceType;
        youtubeUrl?: string;
        descriptionText?: string;
        note?: string;
        localMetrics?: {
          estimatedCutsPerMin: number | null;
          avgShotSec: number | null;
          dominantColors: string[];
          sampledDurationSec: number;
          denseFrameCount: number;
        };
        framesBase64?: Array<{ mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }>;
        imagesBase64?: Array<{ mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }>;
      };

      if (refType === 'youtube_link') {
        const trimmed = youtubeUrl.trim();
        if (!trimmed) {
          throw new Error('Masukkan URL video YouTube yang valid.');
        }
        if (!isValidYoutubeUrl(trimmed)) {
          throw new Error(
            'URL YouTube harus berawalan https:// dengan host youtube.com, www.youtube.com, m.youtube.com, atau youtu.be.'
          );
        }
        sourceLabel = trimmed;
        payloadRef = {
          referenceId: refId,
          referenceType: 'youtube_link',
          youtubeUrl: trimmed,
          descriptionText: descriptionText.trim() || undefined,
          note: note.trim() || undefined,
        };
      } else if (refType === 'description') {
        const trimmed = descriptionText.trim();
        if (trimmed.length < 15) {
          throw new Error(
            'Tuliskan deskripsi gaya visual minimal 15 karakter agar agent dapat mengekstrak atribut.'
          );
        }
        sourceLabel = trimmed.slice(0, 70) + (trimmed.length > 70 ? '...' : '');
        payloadRef = {
          referenceId: refId,
          referenceType: 'description',
          descriptionText: trimmed.slice(0, MAX_PASTE_CHARS),
          note: note.trim() || undefined,
        };
      } else if (refType === 'upload_images') {
        if (imageFiles.length < MAX_IMAGES_MIN || imageFiles.length > MAX_IMAGES_MAX) {
          throw new Error(
            `Pilih antara ${MAX_IMAGES_MIN} hingga ${MAX_IMAGES_MAX} gambar / screenshot.`
          );
        }
        setProgress({
          phase: 'loading',
          percent: 30,
          message: `Mengubah ukuran ${imageFiles.length} gambar di browser (maks 768 px)...`,
        });
        const resized = await resizeUploadedImages(imageFiles, extractController.signal);
        sourceLabel = `${imageFiles.length} gambar (${imageFiles[0].name})`;
        payloadRef = {
          referenceId: refId,
          referenceType: 'upload_images',
          imagesBase64: resized.map((r) => ({ mimeType: r.mimeType, data: r.data })),
          descriptionText: descriptionText.trim() || undefined,
          note: note.trim() || undefined,
        };
      } else {
        if (!videoFile) {
          throw new Error('Pilih file video dari komputer lo dulu.');
        }
        if (videoFile.size > MAX_VIDEO_MB * 1024 * 1024) {
          throw new Error(`Ukuran video melebihi batas maksimal ${MAX_VIDEO_MB} MB.`);
        }
        sourceLabel = `${videoFile.name} (${(videoFile.size / (1024 * 1024)).toFixed(1)} MB)`;

        const denseRes = await extractDenseThumbs(videoFile, setProgress, extractController.signal);
        const metrics = computeMetrics(denseRes.thumbs);
        setLocalMetricsPreview(metrics);

        const keyFrames = await extractKeyFrames(videoFile, setProgress, extractController.signal);
        let framesPayload: Array<{ mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }> =
          keyFrames.map((f) => ({
            mimeType: f.mimeType,
            data: f.dataBase64,
          }));

        const buildReq = (
          frames: Array<{ mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }>
        ) => ({
          referenceId: refId,
          referenceType: 'upload_video' as const,
          descriptionText: descriptionText.trim() || undefined,
          note: note.trim() || undefined,
          localMetrics: {
            estimatedCutsPerMin: metrics.estimatedCutsPerMin,
            avgShotSec: metrics.avgShotSec,
            dominantColors: metrics.dominantColors,
            sampledDurationSec: metrics.sampledDurationSec,
            denseFrameCount: metrics.denseFrameCount,
          },
          framesBase64: frames,
        });

        let candidate = buildReq(framesPayload);
        while (
          estimateAnalyzePayloadBytes(candidate) > SAFE_ANALYZE_BYTES &&
          framesPayload.length > FRAME_COUNT_MIN
        ) {
          const reducedCount = framesPayload.length - 1;
          const step = framesPayload.length / reducedCount;
          framesPayload = Array.from({ length: reducedCount }, (_, idx) => {
            const pickIdx = Math.min(framesPayload.length - 1, Math.floor(idx * step));
            return framesPayload[pickIdx];
          });
          candidate = buildReq(framesPayload);
        }

        if (estimateAnalyzePayloadBytes(candidate) > SAFE_ANALYZE_BYTES) {
          throw new Error(
            'Ukuran total frame masih melebihi batas pengiriman server. Gunakan opsi Unggah Gambar (3-8 screenshot) atau Deskripsi Manual.'
          );
        }

        payloadRef = candidate;
      }

      extractingActiveRef.current = false;
      localExtractAbortRef.current = null;
      setLocalExtracting(false);
      setProgress(null);

      const newRef: StyleReference = {
        id: refId,
        type: refType,
        source: sourceLabel,
        note: note.trim() || undefined,
        status: 'new',
      };

      const startRes = await startStyleAnalysisTask({
        payload: {
          reference: payloadRef,
          profile: state.profile,
          knowledge: state.knowledge,
          config: styleConfig,
        },
        newReference: newRef,
        onProfileCreated,
      });

      if (startRes.started) {
        setYoutubeUrl('');
        setDescriptionText('');
        setNote('');
        setVideoFile(null);
        setImageFiles([]);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setLocalSuccessMsg('Ekstraksi referensi gaya dibatalkan.');
      } else {
        setLocalErrorMsg(
          err instanceof Error ? err.message : 'Gagal menganalisis referensi gaya.'
        );
      }
    } finally {
      extractingActiveRef.current = false;
      setLocalExtracting(false);
      setProgress(null);
      localExtractAbortRef.current = null;
    }
  };

  return (
    <div className={compact ? 'space-y-3.5' : 'space-y-4'}>
      {/* Selector Tipe Referensi */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5">
          <span id={refGroupLabelId} className="text-xs font-medium text-slate-200">
            Sumber Referensi
          </span>
          <Tooltip
            text="Pilih satu cara memasukkan referensi gaya. Jika browser gagal membaca video, pakai 3-8 screenshot atau deskripsi manual."
            label="Panduan Sumber Referensi"
            showLabel
          />
        </div>
        <p className="text-[11px] leading-relaxed text-slate-400">
          Pilih satu cara saja per analisis. Yang paling gampang: Deskripsi Manual —
          lo cukup nulis ciri gaya yang lo suka.
        </p>

        <div
          role="radiogroup"
          aria-labelledby={refGroupLabelId}
          className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4"
        >
          {(
            [
              { id: 'description', icon: FileText, hint: 'Teks ciri visual' },
              { id: 'upload_images', icon: ImageIcon, hint: '3–8 screenshot' },
              { id: 'upload_video', icon: Video, hint: `Video maks ${MAX_VIDEO_MB} MB` },
              { id: 'youtube_link', icon: Link2, hint: 'URL + catatan visual' },
            ] as const
          ).map((item, idx, arr) => {
            const Icon = item.icon;
            const active = refType === item.id;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  refTypeBtnRefs.current[idx] = el;
                }}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                disabled={analyzing}
                onClick={() => {
                  setRefType(item.id);
                  setLocalErrorMsg(null);
                  clearTaskMessages('style_analysis');
                }}
                onKeyDown={(e) => {
                  if (analyzing) return;
                  let nextIdx: number | null = null;
                  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                    nextIdx = (idx + 1) % arr.length;
                  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                    nextIdx = (idx - 1 + arr.length) % arr.length;
                  }
                  if (nextIdx === null) return;
                  e.preventDefault();
                  setRefType(arr[nextIdx].id);
                  setLocalErrorMsg(null);
                  clearTaskMessages('style_analysis');
                  refTypeBtnRefs.current[nextIdx]?.focus();
                }}
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                  active
                    ? 'border-sky-500/60 bg-sky-500/15 text-sky-100'
                    : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'
                }`}
              >
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
                <div>
                  <p className="text-xs font-semibold">
                    {label(item.id)}{' '}
                    {active && (
                      <span className="rounded-full bg-sky-500/25 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">
                        ✓ Aktif
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] text-slate-400">{item.hint}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Input sesuai tipe */}
      {refType === 'youtube_link' && (
        <div className="space-y-3">
          <div className="rounded-lg border border-sky-500/30 bg-sky-950/40 px-3 py-2 text-xs text-sky-100">
            {styleConfig.providerId === 'gemini'
              ? 'AI aktif lo (Gemini) bisa membaca URL YouTube langsung. Lo juga bisa nambah catatan ciri visual di kolom deskripsi bawah.'
              : `AI aktif lo (${label(styleConfig.providerId)}) nggak membaca isi video YouTube langsung. Tulis catatan ciri visual di kolom deskripsi bawah, unggah 3–8 screenshot, atau ganti Analis Gaya Visual ke Gemini di Pengaturan Model.`}
          </div>
          <div>
            <label htmlFor={ytInputId} className="block text-xs font-medium text-slate-200 mb-1.5">
              URL Video YouTube
            </label>
            <input
              id={ytInputId}
              type="url"
              maxLength={500}
              value={youtubeUrl}
              onChange={(e) => setYoutubeUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none"
            />
            <div
              aria-label="Area pratinjau link YouTube"
              className="mt-2 rounded-xl border border-dashed border-slate-800 bg-slate-950/50 px-4 py-5 text-center text-[11px] leading-relaxed text-slate-400"
            >
              {youtubeUrl.trim() ? (
                <>
                  Link terisi:{' '}
                  <span className="font-medium text-slate-200 break-all">{youtubeUrl.trim()}</span>
                  <br />
                  Video-nya sendiri tidak dimuat sebagai pratinjau di sini.
                </>
              ) : (
                'Pratinjau muncul setelah lo isi link YouTube di atas.'
              )}
            </div>
          </div>
        </div>
      )}

      {refType === 'upload_video' && (
        <div className="space-y-3">
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px] text-slate-300">
            Untuk video TikTok atau platform non-YouTube, unduh/unggah file videonya di sini (atau pakai 3–8 screenshot) dan tempel link sumbernya pada kolom Catatan di bawah.
          </div>
          <div>
            <label htmlFor={videoInputId} className="block text-xs font-medium text-slate-200 mb-1.5">
              Pilih File Video Lokal (Maks {MAX_VIDEO_MB} MB)
            </label>
            <input
              id={videoInputId}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,.mov"
              disabled={analyzing}
              onChange={(e) => setVideoFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border file:border-slate-700 file:bg-slate-900 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-200 hover:file:bg-slate-800"
            />
            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
              Format yang diterima: MP4, WebM, atau MOV, maks {MAX_VIDEO_MB} MB. File
              diproses di browser lo, tidak diunggah mentah ke server. Paling enak:
              klip pendek maksimal 2 menit (analisis mengambil sampel 120 detik
              pertama), vertikal 9:16 kalau buat Shorts, resolusi bebas asal teks dan
              wajah terbaca jelas.
            </p>
            {!videoFile && (
              <div
                aria-label="Area pratinjau video"
                className="mt-2 rounded-xl border border-dashed border-slate-800 bg-slate-950/50 px-4 py-5 text-center text-[11px] leading-relaxed text-slate-400"
              >
                Pratinjau muncul setelah lo memilih file video.
              </div>
            )}
            {videoFile && (
              <div className="mt-2 space-y-2">
                <p className="text-xs text-slate-300 tabular-nums">
                  Terpilih: <span className="font-medium text-slate-100">{videoFile.name}</span>{' '}
                  ({(videoFile.size / (1024 * 1024)).toFixed(2)} MB)
                </p>
                {videoPreviewUrl && (
                  <video
                    src={videoPreviewUrl}
                    controls
                    muted
                    playsInline
                    preload="metadata"
                    aria-label={`Pratinjau video terpilih ${videoFile.name}`}
                    className="max-h-56 w-full rounded-xl border border-slate-800 bg-black object-contain"
                  />
                )}
              </div>
            )}
          </div>

          {progress && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-200">{progress.message}</span>
                <span className="font-mono text-sky-300 tabular-nums">
                  {progress.percent}%
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Progres ekstraksi video"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress.percent}
                className="h-2 w-full overflow-hidden rounded-full bg-slate-800"
              >
                <div
                  className="h-full bg-sky-500 transition-all"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
              <button
                type="button"
                onClick={handleCancelExtraction}
                className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-200 hover:bg-rose-500/20"
              >
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Batalkan Ekstraksi</span>
              </button>
            </div>
          )}

          {localMetricsPreview && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-300 space-y-1">
              <p className="font-semibold text-slate-100">
                Hasil Metrik Lokal Browser (Dihitung dari thumbnail padat lokal):
              </p>
              <p className="font-mono tabular-nums">
                Potongan/menit: {localMetricsPreview.estimatedCutsPerMin ?? '-'} · Rata-rata shot:{' '}
                {localMetricsPreview.avgShotSec ?? '-'} dtk · Warna dominan:{' '}
                {localMetricsPreview.dominantColors.join(', ') || '-'}
              </p>
              <p className="text-[11px] text-slate-400">
                {localMetricsPreview.heuristicNote}
              </p>
            </div>
          )}
        </div>
      )}

      {refType === 'upload_images' && (
        <div className="space-y-2">
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px] text-slate-300">
            Untuk referensi TikTok, Reels, atau YouTube Shorts tanpa file video, unggah {MAX_IMAGES_MIN}–{MAX_IMAGES_MAX} screenshot adegan kunci dan tempelkan link sumber di kolom Catatan.
          </div>
          <label htmlFor={imagesInputId} className="block text-xs font-medium text-slate-200 mb-1.5">
            Pilih {MAX_IMAGES_MIN}–{MAX_IMAGES_MAX} Screenshot / Frame Referensi
          </label>
          <input
            id={imagesInputId}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            disabled={analyzing}
            onChange={(e) => setImageFiles(Array.from(e.target.files ?? []))}
            className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border file:border-slate-700 file:bg-slate-900 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-200 hover:file:bg-slate-800"
          />
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
            Format yang diterima: JPG, PNG, atau WebP. Kenapa {MAX_IMAGES_MIN}–{MAX_IMAGES_MAX}{' '}
            screenshot? Biar AI bisa lihat pola gayanya dari beberapa adegan, bukan cuma
            satu gambar. Urutan prioritasnya: 1) hook/awal video, 2) adegan tengah
            yang paling khas, 3) penutup, lalu adegan lain yang beda komposisinya.
            Gambar diperkecil ke maks 768 px dan tidak disimpan permanen.
          </p>
          {imageFiles.length === 0 && (
            <div
              aria-label="Area pratinjau gambar"
              className="mt-2 rounded-xl border border-dashed border-slate-800 bg-slate-950/50 px-4 py-5 text-center text-[11px] leading-relaxed text-slate-400"
            >
              Pratinjau muncul setelah lo memilih gambar.
            </div>
          )}
          {imageFiles.length > 0 && (
            <div className="mt-2 space-y-2">
              <p role="status" className="text-xs tabular-nums text-slate-300">
                {imageFiles.length >= MAX_IMAGES_MIN && imageFiles.length <= MAX_IMAGES_MAX
                  ? `✓ ${imageFiles.length} gambar terpilih — cukup buat dianalisis.`
                  : imageFiles.length < MAX_IMAGES_MIN
                    ? `${imageFiles.length} gambar terpilih — kurang ${MAX_IMAGES_MIN - imageFiles.length} lagi (minimal ${MAX_IMAGES_MIN}).`
                    : `${imageFiles.length} gambar terpilih — kebanyakan, maks ${MAX_IMAGES_MAX}. Kurangi dulu.`}
              </p>
              {imagePreviewUrls.length > 0 && (
                <ul className="flex flex-wrap gap-2" aria-label="Pratinjau gambar terpilih">
                  {imageFiles.map((file, idx) => (
                    <li key={`${file.name}-${idx}`} className="w-20">
                      <img
                        src={imagePreviewUrls[idx]}
                        alt={`Pratinjau ${file.name}`}
                        className="h-20 w-20 rounded-lg border border-slate-800 object-cover"
                      />
                      <p className="mt-1 truncate text-[10px] text-slate-400" title={file.name}>
                        {file.name}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      <div>
        <label htmlFor={descInputId} className="block text-xs font-medium text-slate-200 mb-1.5">
          {refType === 'description'
            ? 'Deskripsi Gaya Visual Referensi (Wajib)'
            : 'Deskripsi / Pengamatan Visual Tambahan (Opsional)'}
        </label>
        <textarea
          id={descInputId}
          rows={compact ? 3 : 4}
          maxLength={MAX_PASTE_CHARS}
          value={descriptionText}
          onChange={(e) => setDescriptionText(e.target.value)}
          placeholder="Tulis ciri gayanya: format, warna, teks, tempo potongan…"
          aria-describedby={`${descInputId}-counter`}
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none"
        />
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
          <p
            id={`${descInputId}-counter`}
            className={`text-[11px] tabular-nums ${
              refType === 'description' && descriptionTrimmedLength < 15
                ? 'text-amber-200'
                : 'text-slate-400'
            }`}
          >
            {refType === 'description'
              ? descriptionTrimmedLength < 15
                ? `${descriptionTrimmedLength}/15 karakter minimal — kurang ${15 - descriptionTrimmedLength} lagi.`
                : `✓ ${descriptionTrimmedLength} karakter — cukup buat dianalisis.`
              : `${descriptionTrimmedLength} karakter (opsional di mode ini).`}
          </p>
          {descriptionText.trim().length === 0 && (
            <button
              type="button"
              onClick={() =>
                setDescriptionText(
                  'Shorts drama vertikal 9:16, close-up wajah di kafe malam, cahaya hangat dari samping, cut tiap 2-3 detik, teks putih tebal di tengah bawah, hook teks besar di 3 detik pertama, musik piano pelan.'
                )
              }
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-sky-500/50 hover:text-sky-200"
            >
              Pakai contoh deskripsi ini
            </button>
          )}
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
          Contoh deskripsi yang bagus nyebut: format video, warna/cahaya, gaya teks,
          tempo potongan, dan hook-nya — kayak contoh di tombol atas.
        </p>
      </div>

      <div>
        <label htmlFor={noteInputId} className="block text-xs font-medium text-slate-200 mb-1.5">
          {refType === 'youtube_link'
            ? 'Catatan Visual / Bagian yang Mau Ditiru (Opsional)'
            : 'Bagian yang Mau Ditiru / Link Sumber (Opsional)'}
        </label>
        <input
          id={noteInputId}
          type="text"
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={
            refType === 'youtube_link'
              ? 'Contoh: hook di awal video'
              : 'Contoh: hook awal / link sumber'
          }
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none"
        />
      </div>

      {missingImageCapability && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/40 bg-amber-950/45 px-4 py-3 text-xs text-amber-100 leading-relaxed"
        >
          AI aktif lo buat Analis Gaya Visual ({label(styleConfig.providerId)}) nggak bisa membaca gambar/frame. Pilih Deskripsi Manual, atau ganti Analis Gaya Visual ke Gemini, OpenRouter, atau Nous Portal di Pengaturan Model dulu.
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-xs text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      {progressMsg && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-sky-500/40 bg-sky-950/50 px-4 py-3 text-xs text-sky-100"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <span>{progressMsg}</span>
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-4 py-3 text-xs text-emerald-100"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-slate-400">
          Dianalisis AI Analis Gaya Visual.{' '}
          <details className="inline-block align-middle">
            <summary className="inline cursor-pointer text-[11px] font-medium text-sky-300 hover:text-sky-200">
              Detail model
            </summary>
            <span className="mt-1 block max-w-full text-[11px] leading-relaxed text-slate-400 sm:max-w-xs">
              Provider: {label(styleConfig.providerId)} · Model:
              {/* Nama model satu baris utuh di baris sendiri — tidak terbelah
                  di tengah kata di HP; kalau kepanjangan, geser menyamping. */}
              <span className="block max-w-full overflow-x-auto whitespace-nowrap font-mono text-slate-200">
                {styleConfig.model}
              </span>
              Itu nama teknis AI yang membaca referensi lo — bisa lo ganti di tab Pengaturan
              Model.
            </span>
          </details>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {analyzing && (
            <button
              type="button"
              onClick={handleCancelExtraction}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-200 hover:bg-rose-950/80"
            >
              <XCircle className="h-4 w-4" aria-hidden="true" />
              <span>Batalkan</span>
            </button>
          )}
          <button
            type="button"
            disabled={analyzeDisabled}
            title={analyzeDisabledReason ?? undefined}
            onClick={(e) => void handleAnalyzeSubmit(e)}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 transition-colors"
          >
            {analyzing ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{analyzing ? 'Menganalisis Gaya...' : 'Analisis & Simpan Profil Gaya'}</span>
          </button>
          {analyzeDisabled && !analyzing && analyzeDisabledReason && (
            <span role="status" className="max-w-xs text-xs leading-relaxed text-amber-200">
              Belum bisa dianalisis: {analyzeDisabledReason}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
