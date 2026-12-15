import React, { useEffect, useState } from 'react';
import { Camera, UserRound } from 'lucide-react';
import type { ActorProfile } from '../../../shared/production';
import { DEFAULT_ELEVENLABS_VOICE_ID } from '../../../shared/constants';
import { VoicePreviewButton } from './VoicePreviewButton';
import {
  ACTORS_CHANGED_EVENT,
  ACTORS_STORAGE_KEY,
  commitNewActor,
  loadActorsWithStatus,
  saveActors,
} from '../../state/actors';
import {
  createAssetObjectUrl,
  deleteAsset,
  getAsset,
  revokeAssetObjectUrl,
  saveAsset,
} from '../../state/assetManager';
import { currentProfileLabel, useStore } from '../../state/store';
import { formatProfileLabel } from '../../../shared/profileLabel';

const PROJECT_ID = 'actor-library';

/**
 * Panel Aktor di dalam Rakit Video (bukan tab terpisah). Memakai
 * penyimpanan aktor yang sama dengan halaman Aktor (localStorage +
 * IndexedDB `actor-library`): tambah aktor, ganti foto referensi, dan
 * kartu aktor. Tidak ada penyimpanan baru.
 */
export const CastPanel: React.FC<{ usedActorIds?: readonly string[] }> = ({
  usedActorIds = [],
}) => {
  const { state, dispatch } = useStore();
  const [initialLoad] = useState(() => loadActorsWithStatus());
  const [actors, setActors] = useState<ActorProfile[]>(initialLoad.actors);
  const [loadWarning, setLoadWarning] = useState<string | undefined>(initialLoad.warning);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [showForm, setShowForm] = useState(false);
  const [characterName, setCharacterName] = useState('');
  const [appearance, setAppearance] = useState('');
  const [wardrobe, setWardrobe] = useState('');
  const [voiceId, setVoiceId] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const missingFields = [
    !characterName.trim() && 'nama karakter',
    !appearance.trim() && 'penampilan',
    !wardrobe.trim() && 'kostum',
    !photo && 'foto referensi',
    !consent && 'centang izin foto',
  ].filter(Boolean) as string[];
  const canSave = missingFields.length === 0 && !saving;

  useEffect(() => {
    const reload = () => {
      const loaded = loadActorsWithStatus();
      setActors(loaded.actors);
      setLoadWarning(loaded.warning);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ACTORS_STORAGE_KEY) reload();
    };
    window.addEventListener(ACTORS_CHANGED_EVENT, reload);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(ACTORS_CHANGED_EVENT, reload);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    if (typeof indexedDB === 'undefined') return;
    let cancelled = false;
    const urls: string[] = [];
    void (async () => {
      const next: Record<string, string> = {};
      for (const actor of actors) {
        const primary = actor.referencePhotos.find((item) => item.role === 'primary');
        if (!primary) continue;
        const asset = await getAsset(primary.assetId).catch(() => null);
        if (asset) {
          const url = createAssetObjectUrl(asset.blob);
          urls.push(url);
          next[actor.id] = url;
        }
      }
      if (!cancelled) setPreviews(next);
    })();
    return () => {
      cancelled = true;
      urls.forEach(revokeAssetObjectUrl);
    };
  }, [actors]);

  const handleSave = async () => {
    setError('');
    setMessage('');
    if (!characterName.trim() || !appearance.trim() || !wardrobe.trim()) {
      setError('Nama karakter, penampilan, dan kostum wajib diisi.');
      return;
    }
    if (!photo) {
      setError('Pilih foto referensi aktor dulu.');
      return;
    }
    if (!consent) {
      setError('Centang izin penggunaan foto dulu.');
      return;
    }
    setSaving(true);
    try {
      const asset = await saveAsset({
        projectId: PROJECT_ID,
        file: photo,
        name: photo.name,
        expectedKind: 'image',
      });
      const actor: ActorProfile = {
        id: `actor-${Date.now()}`,
        characterName: characterName.trim(),
        appearance: appearance.trim(),
        wardrobe: wardrobe.trim(),
        ...(voiceId.trim() ? { voiceId: voiceId.trim() } : {}),
        referencePhotos: [{ assetId: asset.id, role: 'primary', angle: 'front' }],
        consentConfirmed: true,
        profileLabel: currentProfileLabel(state),
      };
      const next = await commitNewActor(actors, actor, {
        deletePhoto: (assetId) => deleteAsset(assetId),
      });
      setActors(next);
      setCharacterName('');
      setAppearance('');
      setWardrobe('');
      setVoiceId('');
      setPhoto(null);
      setConsent(false);
      setShowForm(false);
      setMessage(`Aktor ${actor.characterName} tersimpan di browser ini.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan aktor.');
    } finally {
      setSaving(false);
    }
  };

  const handleReplacePhoto = async (actor: ActorProfile, file: File | null) => {
    if (!file) return;
    setError('');
    setMessage('');
    setReplacingId(actor.id);
    const oldPrimary = actor.referencePhotos.find((item) => item.role === 'primary');
    try {
      const saved = await saveAsset({
        projectId: PROJECT_ID,
        file,
        name: file.name,
        expectedKind: 'image',
      });
      const updated: ActorProfile = {
        ...actor,
        referencePhotos: [
          { assetId: saved.id, role: 'primary', angle: 'front' },
          ...actor.referencePhotos.filter((item) => item.role !== 'primary'),
        ],
      };
      const next = actors.map((item) => (item.id === actor.id ? updated : item));
      try {
        saveActors(next);
      } catch (err) {
        await deleteAsset(saved.id).catch(() => undefined);
        throw err;
      }
      setActors(next);
      if (oldPrimary) {
        await deleteAsset(oldPrimary.assetId).catch(() => undefined);
      }
      setMessage(`Foto referensi ${actor.characterName} diganti.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengganti foto aktor.');
    } finally {
      setReplacingId(null);
    }
  };

  const inputClass =
    'w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400';

  return (
    <section data-testid="rakit-panel-pemeran" className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
        <UserRound className="h-4 w-4 text-sky-400" aria-hidden="true" />
        Aktor — siapa yang main
      </h3>
      <button
        type="button"
        onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'actors' })}
        className="text-left text-xs font-medium text-sky-300 underline underline-offset-2 hover:text-sky-200"
      >
        Buka Perpustakaan Aktor →
      </button>
      {loadWarning && (
        <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-950/50 px-3 py-2 text-[11px] text-amber-100">
          {loadWarning}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-[11px] text-rose-100">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-3 py-2 text-[11px] text-emerald-100">
          {message}
        </p>
      )}

      {actors.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-700 p-3 text-xs text-slate-400">
          Belum ada aktor. Tambah di bawah — foto tersimpan di browser ini.
        </p>
      ) : (
        <div className="space-y-2.5">
          {actors.map((actor) => {
            const used = usedActorIds.includes(actor.id);
            return (
              <article
                key={actor.id}
                data-testid={`rakit-pemeran-${actor.id}`}
                className={`overflow-hidden rounded-xl border bg-slate-950/70 ${
                  used ? 'border-sky-500/50' : 'border-slate-800'
                }`}
              >
                {previews[actor.id] ? (
                  <img
                    src={previews[actor.id]}
                    alt={`Foto referensi ${actor.characterName}`}
                    className="aspect-[4/3] w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-[4/3] items-center justify-center bg-slate-900 text-xs text-slate-500">
                    Foto tidak ditemukan
                  </div>
                )}
                <div className="space-y-1.5 p-3 text-xs">
                  <h4 className="text-sm font-semibold text-slate-100">{actor.characterName}</h4>
                  {used && (
                    <p className="text-[11px] font-semibold text-sky-300">
                      Aktor utama · dipakai di video ini
                    </p>
                  )}
                  <p className="text-slate-300">
                    <span className="text-slate-500">Penampilan tetap: </span>
                    {actor.appearance}
                  </p>
                  <p className="text-slate-400">
                    <span className="text-slate-500">Kostum tetap: </span>
                    {actor.wardrobe}
                  </p>
                  {actor.voiceId && (
                    <>
                      <p className="text-slate-400">
                        <span className="text-slate-500">Voice ID: </span>
                        {actor.voiceId}
                      </p>
                      <VoicePreviewButton characterName={actor.characterName} />
                    </>
                  )}
                  <p className="text-slate-500">
                    Foto referensi: {actor.referencePhotos.length} foto tersimpan · Profil:{' '}
                    {formatProfileLabel(actor.profileLabel)}
                  </p>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-100 hover:bg-slate-800">
                    <Camera className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    <span>{replacingId === actor.id ? 'Mengganti foto...' : 'Ganti foto'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      aria-label={`Ganti foto ${actor.characterName}`}
                      disabled={replacingId === actor.id}
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        void handleReplacePhoto(actor, file);
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <button
        type="button"
        aria-expanded={showForm}
        onClick={() => setShowForm((v) => !v)}
        className="w-full rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
      >
        {showForm ? 'Tutup form aktor' : '+ Tambah aktor'}
      </button>

      {showForm && (
        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <label className="block space-y-1 text-xs text-slate-300">
            Nama aktor
            <input
              className={inputClass}
              value={characterName}
              onChange={(e) => setCharacterName(e.target.value)}
              placeholder="Contoh: Sari"
            />
          </label>
          <label className="block space-y-1 text-xs text-slate-300">
            Penampilan tetap
            <span className="block text-[11px] text-slate-500">
              Rambut, wajah — yang tidak berubah antar video.
            </span>
            <input
              className={inputClass}
              value={appearance}
              onChange={(e) => setAppearance(e.target.value)}
              placeholder="Contoh: rambut panjang hitam"
            />
          </label>
          <label className="block space-y-1 text-xs text-slate-300">
            Kostum tetap
            <span className="block text-[11px] text-slate-500">
              Baju khasnya, biar penonton langsung kenal.
            </span>
            <input
              className={inputClass}
              value={wardrobe}
              onChange={(e) => setWardrobe(e.target.value)}
              placeholder="Contoh: sweater krem, celana jeans"
            />
          </label>
          <label className="block space-y-1 text-xs text-slate-300">
            Voice ID ElevenLabs (opsional)
            <span className="block text-[11px] text-slate-500">
              Contoh: <code className="font-mono text-sky-200">{DEFAULT_ELEVENLABS_VOICE_ID}</code> — salin dari Voice Library ElevenLabs.
            </span>
            <input
              className={inputClass}
              value={voiceId}
              onChange={(e) => setVoiceId(e.target.value)}
              placeholder={`Contoh: ${DEFAULT_ELEVENLABS_VOICE_ID}`}
            />
            <span className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setCharacterName((v) => v.trim() || 'Raka');
                  setAppearance(
                    (v) =>
                      v.trim() ||
                      'pria Indonesia dewasa, rambut hitam pendek, wajah sesuai foto referensi'
                  );
                  setWardrobe((v) => v.trim() || 'kaos hitam dan jaket denim');
                  setVoiceId(DEFAULT_ELEVENLABS_VOICE_ID);
                }}
                className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
              >
                Isi contoh lengkap
              </button>
              <VoicePreviewButton characterName={characterName.trim() || undefined} />
            </span>
          </label>
          <label className="block space-y-1 text-xs text-slate-300">
            Foto referensi
            <input
              className={inputClass}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
            />
          </label>
          <label className="flex items-start gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-0.5"
            />
            Saya pemilik foto ini / punya izin menggunakannya sebagai aktor AI.
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={!canSave}
              title={
                canSave
                  ? undefined
                  : `Belum bisa simpan: lengkapi ${missingFields.join(', ')} dulu.`
              }
              className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              {saving ? 'Menyimpan...' : 'Simpan aktor'}
            </button>
            {!canSave && !saving && (
              <span className="text-xs text-amber-200">
                Belum bisa simpan: lengkapi {missingFields.join(', ')} dulu.
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
