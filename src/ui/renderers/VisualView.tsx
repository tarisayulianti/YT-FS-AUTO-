import React, { useEffect, useRef, useState } from 'react';
import { Clapperboard, Film, ImagePlus, Mic, Scissors, Sparkles } from 'lucide-react';
import type { VisualOutput } from '../../../shared/agentSchemas';
import type { DirectorShot } from '../../../shared/production';
import { CopyButton } from '../components/CopyButton';
import { Tooltip } from '../components/Tooltip';
import { generateElevenLabsAudio, generateKeyframe } from '../../api/client';
import {
  buildElevenLabsAudioRequest,
  resolveElevenLabsAudioConfig,
  type ElevenLabsAudioKind,
} from '../../../shared/elevenLabsAudioRequest';
import {
  buildKeyframeRequest,
  KEYFRAME_ASSET_PROJECT_ID,
  keyframeAssetClipId,
  keyframeAssetName,
  resolveKeyframeConfig,
} from '../../../shared/keyframeRequest';
import { loadActorReferencePhotoPayloads } from '../../state/actorReferencePhotos';
import {
  createAssetObjectUrl,
  listAssetsForProject,
  revokeAssetObjectUrl,
  saveAsset,
} from '../../state/assetManager';
import { DEFAULT_TTS_CONFIG } from '../../state/defaults';
import { notifyKeyframeChanged } from '../../state/keyframeEvents';
import { useOptionalStore } from '../../state/store';

export interface VisualViewProps {
  data: VisualOutput;
  actorReferencePhotos?: {
    count: number;
    forwardedToModel: boolean;
    note: string;
  };
}

export const VisualView: React.FC<VisualViewProps> = ({ data, actorReferencePhotos }) => {
  const shots = data.shotList ?? [];
  const editingGuide = data.editingGuide ?? [];
  const variationNotes = data.variationNotes ?? [];
  const plan = data.productionPlan;
  const [audioUrl, setAudioUrl] = useState('');
  const [audioStatus, setAudioStatus] = useState('');
  const [audioBusyKind, setAudioBusyKind] = useState<ElevenLabsAudioKind | null>(null);
  const [keyframeBusyShot, setKeyframeBusyShot] = useState<number | null>(null);
  const [keyframeStatus, setKeyframeStatus] = useState<Record<number, string>>({});
  const [keyframeImages, setKeyframeImages] = useState<
    Record<number, { url: string; assetId: string; isMock: boolean }>
  >({});
  const keyframeUrlsRef = useRef<string[]>([]);
  const store = useOptionalStore();
  const productionModelConfigs = store?.state.productionModelConfigs;
  const keyframeConfig = resolveKeyframeConfig(productionModelConfigs);
  const planTitle = plan?.title;

  // Muat gambar kunci yang sudah tersimpan di IndexedDB untuk rencana ini.
  useEffect(() => {
    if (!planTitle || typeof indexedDB === 'undefined') return;
    let cancelled = false;
    void listAssetsForProject(KEYFRAME_ASSET_PROJECT_ID)
      .then((assets) => {
        if (cancelled) return;
        const latest: Record<number, { url: string; assetId: string; isMock: boolean }> = {};
        for (const asset of assets) {
          if (asset.kind !== 'image' || !asset.clipId) continue;
          const match = asset.clipId.match(/:shot-(\d+)$/);
          if (!match) continue;
          const shotNo = Number(match[1]);
          if (asset.clipId !== keyframeAssetClipId(planTitle, shotNo)) continue;
          if (latest[shotNo]) continue; // daftar terurut terbaru dulu
          const url = createAssetObjectUrl(asset.blob);
          keyframeUrlsRef.current.push(url);
          latest[shotNo] = {
            url,
            assetId: asset.id,
            isMock: asset.name.includes('simulasi-mock'),
          };
        }
        if (Object.keys(latest).length > 0) {
          setKeyframeImages((prev) => ({ ...latest, ...prev }));
        }
      })
      .catch(() => {
        // IndexedDB tidak terbaca: status per adegan tetap jujur belum dibuat.
      });
    return () => {
      cancelled = true;
    };
  }, [planTitle]);

  useEffect(
    () => () => {
      keyframeUrlsRef.current.forEach((url) => revokeAssetObjectUrl(url));
      keyframeUrlsRef.current = [];
    },
    []
  );

  const runKeyframe = async (shot: DirectorShot) => {
    if (!plan || keyframeBusyShot !== null) return;
    setKeyframeBusyShot(shot.shotNo);
    setKeyframeStatus((prev) => ({
      ...prev,
      [shot.shotNo]: `Membuat gambar kunci adegan ${shot.shotNo} dengan ${keyframeConfig.providerId} · ${keyframeConfig.model.trim() || keyframeConfig.fallbackModel.trim() || 'model belum diatur'} dari slot Pengaturan Model...`,
    }));
    try {
      const actors = plan.actors.filter((actor) => shot.actorIds.includes(actor.id));
      const referencePhotos =
        actors.length > 0 ? await loadActorReferencePhotoPayloads(actors) : [];
      const built = buildKeyframeRequest({
        plan,
        shot,
        config: keyframeConfig,
        referencePhotos,
      });
      if (!built.ok) {
        setKeyframeStatus((prev) => ({ ...prev, [shot.shotNo]: built.error }));
        return;
      }
      const result = await generateKeyframe(built.request);
      const binary = atob(result.imageBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: result.mimeType });
      const saved = await saveAsset({
        projectId: KEYFRAME_ASSET_PROJECT_ID,
        clipId: keyframeAssetClipId(plan.title, shot.shotNo),
        file: blob,
        name: keyframeAssetName({
          planTitle: plan.title,
          shotNo: shot.shotNo,
          isMock: result.isMock,
          mimeType: result.mimeType,
        }),
        expectedKind: 'image',
      });
      notifyKeyframeChanged();
      const url = createAssetObjectUrl(saved.blob);
      keyframeUrlsRef.current.push(url);
      setKeyframeImages((prev) => ({
        ...prev,
        [shot.shotNo]: { url, assetId: saved.id, isMock: result.isMock },
      }));
      setKeyframeStatus((prev) => ({
        ...prev,
        [shot.shotNo]:
          `Gambar kunci adegan ${shot.shotNo} selesai dan tersimpan sebagai aset ${saved.id} ` +
          `(${result.providerId} · ${result.model}${result.usedFallbackModel ? ', model cadangan slot' : ''}).` +
          (result.isMock ? ' Ini gambar SIMULASI MOCK, bukan hasil model gambar nyata.' : ''),
      }));
    } catch (err) {
      setKeyframeStatus((prev) => ({
        ...prev,
        [shot.shotNo]: `Gagal membuat gambar kunci adegan ${shot.shotNo}: ${err instanceof Error ? err.message : 'kesalahan tidak dikenal.'}`,
      }));
    } finally {
      setKeyframeBusyShot(null);
    }
  };
  const audioConfigFor = (kind: ElevenLabsAudioKind) =>
    resolveElevenLabsAudioConfig(productionModelConfigs, kind);
  const ttsConfig = store?.state.ttsConfig ?? DEFAULT_TTS_CONFIG;
  const runAudio = async (kind: ElevenLabsAudioKind) => {
    if (!plan || audioBusyKind) return;
    const built = buildElevenLabsAudioRequest({
      plan,
      kind,
      audioConfig: audioConfigFor(kind),
      ttsConfig,
    });
    if (!built.ok) {
      setAudioStatus(built.error);
      return;
    }
    setAudioBusyKind(kind);
    setAudioStatus(
      `Membuat audio ElevenLabs (${kind}) dengan model ${built.model} dari slot Pengaturan Model` +
        (built.usedFallbackForEmptyModel
          ? ' (model cadangan, karena model utama slot kosong)'
          : built.fallbackModel
            ? ` (cadangan ${built.fallbackModel} bila model utama gagal)`
            : '') +
        '...'
    );
    try {
      const result = await generateElevenLabsAudio(built.request);
      setAudioUrl(`data:${result.mimeType};base64,${result.audioBase64}`);
      const usedModel = result.model ?? built.model;
      const fallbackNote = result.usedFallbackModel
        ? ' Model utama gagal, audio dibuat model cadangan slot.'
        : '';
      setAudioStatus(
        (kind === 'dialogue' && result.alignment
          ? `Dialog selesai + timestamp kata diterima (model ${usedModel}).`
          : `Audio selesai dibuat (model ${usedModel}).`) + fallbackNote
      );
    } catch (err) {
      setAudioStatus(err instanceof Error ? err.message : 'Gagal membuat audio ElevenLabs.');
    } finally {
      setAudioBusyKind(null);
    }
  };

  const copyText = [
    'SHOT LIST:',
    ...shots.map(
      (s) =>
        `#${s.no} (${s.durationSec} dtk) | Visual: ${s.visual} | Aset: ${s.assetSource}`
    ),
    '',
    `Arahan Suara: ${data.voiceDirection}`,
    '',
    'Panduan Editing:',
    ...editingGuide.map((g) => `- ${g}`),
    '',
    'Catatan Variasi:',
    ...variationNotes.map((v) => `- ${v}`),
  ].join('\n');

  return (
    <div className="space-y-5">
      {/* Header salin */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-4 py-3">
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <Clapperboard className="h-4 w-4 text-sky-400" aria-hidden="true" />
          <span>Total Shot Storyboard:</span>
          <span className="font-mono font-semibold text-slate-100 tabular-nums">
            {shots.length} adegan
          </span>
          <Tooltip
            text="Panduan visual berurutan yang dapat langsung dieksekusi di editor video tanpa menampilkan wajah."
            label="Panduan Storyboard Visual"
          />
        </div>
        <CopyButton text={copyText} label="Salin Arahan Visual" />
      </div>

      {/* Tabel Shot List */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2">
          <Film className="h-4 w-4 text-sky-400" aria-hidden="true" />
          <h4 className="text-sm font-semibold text-slate-100">Shot List Storyboard</h4>
          <Tooltip
            text="Rincian adegan demi adegan lengkap dengan sumber aset (B-roll, motion graphic, atau ilustrasi) dan durasi target."
            label="Panduan Shot List"
          />
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-900/70 text-slate-400">
              <tr>
                <th className="px-3.5 py-2.5 font-medium w-12">No</th>
                <th className="px-3.5 py-2.5 font-medium">Deskripsi Visual</th>
                <th className="px-3.5 py-2.5 font-medium">Sumber Aset</th>
                <th className="px-3.5 py-2.5 font-medium text-right whitespace-nowrap">
                  Durasi
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-slate-200">
              {shots.map((shot) => (
                <tr key={shot.no} className="hover:bg-slate-900/40 align-top">
                  <td className="px-3.5 py-3 font-mono text-slate-400 tabular-nums">
                    {String(shot.no).padStart(2, '0')}
                  </td>
                  <td className="px-3.5 py-3 leading-relaxed text-slate-100">{shot.visual}</td>
                  <td className="px-3.5 py-3 text-slate-300">{shot.assetSource}</td>
                  <td className="px-3.5 py-3 text-right font-mono text-sky-300 whitespace-nowrap tabular-nums">
                    {shot.durationSec} dtk
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {plan && (
        <section className="space-y-3 rounded-xl border border-sky-500/30 bg-sky-950/20 p-4">
          <h4 className="text-sm font-semibold text-slate-100">Rencana Produksi Sutradara</h4>
          {actorReferencePhotos && (
            <p className="text-xs text-amber-200">{actorReferencePhotos.note}</p>
          )}
          <p className="text-xs text-slate-400">
            Gambar kunci tiap adegan bisa dibuat dengan tombol per adegan memakai slot Gambar
            Kunci Pengaturan Model ({keyframeConfig.providerId} ·{' '}
            {keyframeConfig.model.trim() ||
              keyframeConfig.fallbackModel.trim() ||
              'model belum diatur'}
            ); hasilnya tersimpan sebagai aset IndexedDB. Image-to-video nyata belum ada. Impor ke
            Rakit Video untuk menyusun EDL dialog/SFX/musik/subtitle per adegan.
          </p>
          <p className="text-xs text-slate-300">{plan.title} · {plan.genre} · {plan.targetDurationSec} detik · {plan.aspectRatio} · Rencana editor FFmpeg (render di Rakit Video; HyperFrames belum terintegrasi) · Audio ElevenLabs</p>
          <div className="space-y-2">
            {plan.shots.map((shot) => (
              <article key={shot.shotNo} className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs leading-relaxed text-slate-300">
                <p className="font-semibold text-slate-100">Adegan {shot.shotNo} · {shot.durationSec} dtk · {shot.location}</p>
                <p>Foto referensi utama: {(shot.referencePhotos ?? []).map((r) => `${r.actorId}=${r.assetId}`).join(', ') || '-'}</p>
                <p>Emosi/aksi: {shot.emotion} — {shot.action}</p>
                <p>Kamera: {shot.camera}</p>
                <p>Gambar kunci: {shot.keyframePrompt}</p>
                <p>Image-to-video: {shot.imageToVideoPrompt}</p>
                {shot.dialogue.map((line, idx) => <p key={idx}>Dialog: “{line.text}” ({line.emotion})</p>)}
                <p>SFX: {shot.soundEffects.join(', ') || '-'} · Musik: {shot.musicDirection}</p>
                <p>Subtitle: {shot.subtitleText} · Transisi: {shot.transition}</p>
                <div className="space-y-2 pt-1">
                  {keyframeImages[shot.shotNo] ? (
                    <figure className="space-y-1">
                      <img
                        src={keyframeImages[shot.shotNo].url}
                        alt={`Gambar kunci adegan ${shot.shotNo}${keyframeImages[shot.shotNo].isMock ? ' (simulasi mock)' : ''}`}
                        className="max-h-96 w-auto rounded-lg border border-slate-700 object-contain"
                      />
                      <figcaption className="text-[11px] text-slate-400">
                        Aset {keyframeImages[shot.shotNo].assetId}
                        {keyframeImages[shot.shotNo].isMock
                          ? ' · SIMULASI MOCK, bukan hasil model gambar nyata'
                          : ''}
                      </figcaption>
                    </figure>
                  ) : (
                    <p className="text-[11px] text-slate-400">
                      Gambar kunci:{' '}
                      {keyframeConfig.model.trim() || keyframeConfig.fallbackModel.trim()
                        ? 'belum dibuat'
                        : 'belum diatur (isi model slot Gambar Kunci di Pengaturan Model)'}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={keyframeBusyShot !== null}
                    onClick={() => void runKeyframe(shot)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/60 px-3 py-2 text-xs font-semibold text-sky-200 disabled:opacity-50"
                  >
                    <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                    {keyframeBusyShot === shot.shotNo
                      ? 'Membuat Gambar Kunci...'
                      : keyframeImages[shot.shotNo]
                        ? 'Buat Ulang Gambar Kunci'
                        : 'Buat Gambar Kunci'}
                  </button>
                  {keyframeStatus[shot.shotNo] && (
                    <p role="status" className="text-[11px] text-amber-200">
                      {keyframeStatus[shot.shotNo]}
                    </p>
                  )}
                </div>
              </article>
            ))}
          </div>
          <p className="text-xs text-slate-400">
            Audio dari Pengaturan Model per jenis:{' '}
            {(
              [
                ['dialogue', 'Dialog'],
                ['sound_effect', 'SFX'],
                ['music', 'Musik'],
              ] as Array<[ElevenLabsAudioKind, string]>
            )
              .map(([kind, name]) => {
                const cfg = audioConfigFor(kind);
                return (
                  `${name}: ${cfg.providerId} · ${cfg.model.trim() || 'model belum diatur'}` +
                  (cfg.fallbackModel.trim()
                    ? ` · cadangan ${cfg.fallbackModel.trim()}`
                    : '')
                );
              })
              .join(' | ')}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={audioBusyKind !== null} onClick={() => void runAudio('dialogue')} className="rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50">{audioBusyKind === 'dialogue' ? 'Membuat Dialog...' : 'Buat Dialog + Timestamp'}</button>
            <button type="button" disabled={audioBusyKind !== null} onClick={() => void runAudio('sound_effect')} className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-semibold text-slate-100 disabled:opacity-50">{audioBusyKind === 'sound_effect' ? 'Membuat SFX...' : 'Buat SFX'}</button>
            <button type="button" disabled={audioBusyKind !== null} onClick={() => void runAudio('music')} className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-semibold text-slate-100 disabled:opacity-50">{audioBusyKind === 'music' ? 'Membuat Musik...' : 'Buat Musik'}</button>
          </div>
          <p className="text-xs text-slate-400">
            Tombol audio di sini hanya pratinjau. Untuk menyimpan audio ke IndexedDB dan memasangnya
            ke klip EDL (dialog/SFX/musik + timestamp subtitle), impor rencana ini di Rakit Video lalu
            pakai tombol &ldquo;Buat Audio ElevenLabs Rencana Produksi&rdquo;.
          </p>
          {audioStatus && <p className="text-xs text-amber-200">{audioStatus}</p>}
          {audioUrl && <audio controls src={audioUrl} className="w-full" />}
        </section>
      )}

      {/* Arahan Suara */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-1.5">
        <div className="flex items-center gap-2">
          <Mic className="h-4 w-4 text-sky-400" aria-hidden="true" />
          <h4 className="text-sm font-semibold text-slate-100">Arahan Suara / Voiceover</h4>
          <Tooltip
            text="Panduan intonasi, jeda napas, dan kecepatan bicara untuk pengisi suara atau TTS."
            label="Panduan Arahan Suara"
          />
        </div>
        <p className="text-sm leading-relaxed text-slate-300">{data.voiceDirection}</p>
      </div>

      {/* Panduan Editing & Catatan Variasi */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-2.5">
          <div className="flex items-center gap-2">
            <Scissors className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <h4 className="text-sm font-semibold text-slate-100">Panduan Editing</h4>
            <Tooltip
              text="Instruksi ritme potongan, gaya teks layar, dan transisi saat proses penyuntingan."
              label="Panduan Editing"
            />
          </div>
          <ul className="space-y-1.5 text-xs leading-relaxed text-slate-300 list-disc pl-4">
            {editingGuide.map((item, idx) => (
              <li key={`edit-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-2.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <h4 className="text-sm font-semibold text-slate-100">Catatan Variasi Anti-Repetitif</h4>
            <Tooltip
              text="Saran pembeda antar video agar channel terhindar dari risiko konten berulang atau terasa template massal."
              label="Panduan Catatan Variasi"
            />
          </div>
          <ul className="space-y-1.5 text-xs leading-relaxed text-slate-300 list-disc pl-4">
            {variationNotes.map((item, idx) => (
              <li key={`var-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
};
