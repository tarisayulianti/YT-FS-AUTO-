import React, { useEffect, useState } from 'react';
import { Camera, Trash2, UserRound } from 'lucide-react';
import type { ActorProfile } from '../../../shared/production';
import { DEFAULT_ELEVENLABS_VOICE_ID } from '../../../shared/constants';
import { VoicePreviewButton } from '../components/VoicePreviewButton';
import {
  createAssetObjectUrl,
  deleteAsset,
  getAsset,
  revokeAssetObjectUrl,
  saveAsset,
} from '../../state/assetManager';
import { Banner } from '../components/Banner';
import { TechDetails } from '../components/TechDetails';
import { currentProfileLabel, useStore } from '../../state/store';
import { formatProfileLabel } from '../../../shared/profileLabel';
import {
  ACTORS_CHANGED_EVENT,
  ACTORS_STORAGE_KEY,
  clearActorsCorruptBackup,
  commitNewActor,
  deleteActorAtomically,
  getActorsCorruptBackup,
  loadActorsWithStatus,
} from '../../state/actors';

const PROJECT_ID = 'actor-library';

export const Actors: React.FC = () => {
  const { state } = useStore();
  const [initialLoad] = useState(() => loadActorsWithStatus());
  const [actors, setActors] = useState<ActorProfile[]>(initialLoad.actors);
  const [loadWarning, setLoadWarning] = useState<string | undefined>(initialLoad.warning);
  const [corruptBackupTick, setCorruptBackupTick] = useState(0);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [characterName, setCharacterName] = useState('');
  const [appearance, setAppearance] = useState('');
  const [wardrobe, setWardrobe] = useState('');
  const [voiceId, setVoiceId] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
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

  useEffect(() => {
    const reload = () => {
      const loaded = loadActorsWithStatus();
      setActors(loaded.actors);
      setLoadWarning(loaded.warning);
      setCorruptBackupTick((v) => v + 1);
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

  const corruptBackup = corruptBackupTick >= 0 ? getActorsCorruptBackup() : null;

  const handleDownloadCorruptBackup = () => {
    const raw = getActorsCorruptBackup();
    if (!raw) return;
    const blob = new Blob([raw], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `faceless-studio-actors-corrupt-backup-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleClearCorruptBackup = () => {
    clearActorsCorruptBackup();
    // Muat ulang: bila data aktor saat ini masih korup, cadangan dibuat lagi
    // dari data terkini agar tetap tidak tertimpa tanpa jejak.
    const loaded = loadActorsWithStatus();
    setActors(loaded.actors);
    setLoadWarning(loaded.warning);
    setCorruptBackupTick((v) => v + 1);
  };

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
      setMessage(`Aktor ${actor.characterName} tersimpan di browser ini.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan aktor.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (actor: ActorProfile) => {
    setError('');
    setMessage('');
    setDeletingId(actor.id);
    try {
      const next = await deleteActorAtomically(actors, actor, {
        deletePhoto: (assetId) => deleteAsset(assetId),
      });
      setActors(next);
      setMessage(`Aktor ${actor.characterName} beserta fotonya terhapus.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus aktor.');
    } finally {
      setDeletingId(null);
    }
  };

  const missingFields = [
    !characterName.trim() && 'nama karakter',
    !appearance.trim() && 'penampilan',
    !wardrobe.trim() && 'kostum',
    !photo && 'foto referensi',
    !consent && 'centang izin foto',
  ].filter(Boolean) as string[];
  const canSave = missingFields.length === 0 && !saving;

  const inputClass =
    'w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400';

  return (
    <div className="space-y-5">
      <Banner
        tone="info"
        title="Perpustakaan Aktor"
        message="Upload foto referensi diri untuk dipakai Sutradara & Editor AI sebagai aktor tetap. Foto tersimpan di browser perangkat ini, bukan di server publik."
      />
      {loadWarning && (
        <Banner
          tone="warning"
          title="Data Aktor Bermasalah"
          message={loadWarning}
          action={
            corruptBackup ? (
              <TechDetails summary="Lihat detail teknis">
              <span className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleDownloadCorruptBackup}
                  className="rounded-md border border-amber-400/50 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-900/70"
                >
                  Unduh cadangan aktor korup
                </button>
                <button
                  type="button"
                  onClick={handleClearCorruptBackup}
                  className="rounded-md border border-rose-400/40 bg-rose-950/60 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-900/70"
                >
                  Hapus cadangan aktor korup
                </button>
              </span>
              </TechDetails>
            ) : undefined
          }
        />
      )}
      {error && <Banner tone="danger" title="Belum bisa disimpan/dihapus" message={error} />}
      {message && <Banner tone="info" title="Berhasil" message={message} />}

      <section className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 sm:p-5">
        <h3 className="mb-4 flex items-center gap-2 text-base font-semibold text-slate-100">
          <UserRound className="h-5 w-5 text-sky-400" aria-hidden="true" />
          Tambah Aktor
        </h3>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="space-y-1 text-sm text-slate-300">
            Nama karakter
            <input className={inputClass} value={characterName} onChange={(e) => setCharacterName(e.target.value)} placeholder="Mis. Raka" />
          </label>
          <label className="space-y-1 text-sm text-slate-300">
            Voice ID ElevenLabs (opsional)
            <input className={inputClass} value={voiceId} onChange={(e) => setVoiceId(e.target.value)} placeholder={`Contoh: ${DEFAULT_ELEVENLABS_VOICE_ID}`} />
            <span className="block text-[11px] leading-relaxed text-slate-400">
              Contoh Voice ID: <code className="font-mono text-sky-200">{DEFAULT_ELEVENLABS_VOICE_ID}</code> — salin dari Voice Library ElevenLabs.
            </span>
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
          <label className="space-y-1 text-sm text-slate-300 md:col-span-2">
            Penampilan tetap
            <textarea className={inputClass} rows={3} value={appearance} onChange={(e) => setAppearance(e.target.value)} placeholder="Mis. pria Indonesia dewasa, rambut hitam pendek, wajah sesuai foto referensi" />
          </label>
          <label className="space-y-1 text-sm text-slate-300 md:col-span-2">
            Kostum tetap
            <input className={inputClass} value={wardrobe} onChange={(e) => setWardrobe(e.target.value)} placeholder="Mis. kaos hitam dan jaket denim" />
          </label>
          <label className="space-y-1 text-sm text-slate-300 md:col-span-2">
            Foto referensi utama
            <input
              className={inputClass}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
            />
          </label>
        </div>
        <label className="mt-4 flex items-start gap-3 text-sm text-slate-300">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" />
          Saya pemilik foto ini / punya izin menggunakannya sebagai aktor AI.
        </label>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!canSave}
            title={
              canSave
                ? undefined
                : `Belum bisa simpan: lengkapi ${missingFields.join(', ')} dulu.`
            }
            className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Camera className="h-4 w-4" aria-hidden="true" />
            {saving ? 'Menyimpan...' : 'Simpan Aktor'}
          </button>
          {!canSave && !saving && (
            <span className="text-xs text-amber-200">
              Belum bisa simpan: lengkapi {missingFields.join(', ')} dulu.
            </span>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="text-base font-semibold text-slate-100">Aktor Tersimpan ({actors.length})</h3>
        {actors.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-700 p-5 text-sm text-slate-400">
            Belum ada aktor. Isi form di atas lalu klik Simpan Aktor.
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {actors.map((actor) => (
              <article key={actor.id} className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950/70">
                {previews[actor.id] ? (
                  <img src={previews[actor.id]} alt={`Foto referensi ${actor.characterName}`} className="aspect-[4/3] w-full object-cover" />
                ) : (
                  <div className="flex aspect-[4/3] items-center justify-center bg-slate-900 text-slate-500">Foto tidak ditemukan</div>
                )}
                <div className="space-y-2 p-4 text-sm">
                  <h4 className="text-base font-semibold text-slate-100">{actor.characterName}</h4>
                  <p className="text-slate-300">{actor.appearance}</p>
                  <p className="text-slate-400">Kostum: {actor.wardrobe}</p>
                  <p className="text-slate-400">Profil: {formatProfileLabel(actor.profileLabel)}</p>
                  {actor.voiceId && (
                    <>
                      <p className="text-slate-400">Voice ID: {actor.voiceId}</p>
                      <VoicePreviewButton characterName={actor.characterName} />
                    </>
                  )}
                  <button
                    type="button"
                    disabled={deletingId === actor.id}
                    onClick={() => void handleDelete(actor)}
                    className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/10 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    {deletingId === actor.id ? 'Menghapus...' : 'Hapus Aktor'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
