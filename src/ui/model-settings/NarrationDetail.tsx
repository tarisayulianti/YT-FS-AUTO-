import React from 'react';
import {
  DEFAULT_ELEVENLABS_MODEL,
  DEFAULT_ELEVENLABS_VOICE_ID,
  ELEVENLABS_TTS_MODELS,
} from '../../../shared/constants';
import type { TtsProviderId } from '../../../shared/schemas';
import { evaluateModelPolicy } from '../../../shared/modelPolicy';
import { label } from '../../config/labels';
import { DEFAULT_MOCK_MODEL, DEFAULT_OPENROUTER_TTS_MODEL, DEFAULT_TTS_CONFIG } from '../../state/defaults';
import { describeModel } from '../modelDisplay';
import { ModelPicker } from './ModelPicker';
import { ChoiceChips, ManualModelField, ModelTestBanner, ProviderField, TaskScreen } from './detailShared';
import { buildPickerOptions } from './taskModel';
import type { ModelSettingsController } from './useModelSettings';

/**
 * Narasi (TTS). Sumber suara per episode tetap dipilih di Rencana Video /
 * Rakit Video — layar ini hanya mengatur provider/model/voice narasi,
 * tidak membuat setelan global palsu.
 */
export const NarrationDetail: React.FC<{
  c: ModelSettingsController;
  onBack: () => void;
}> = ({ c, onBack }) => {
  const tts = c.state.ttsConfig ?? DEFAULT_TTS_CONFIG;
  const isMock = tts.providerId === 'mock';
  const isElevenLabs = tts.providerId === 'elevenlabs';
  const isOpenRouter = tts.providerId === 'openrouter';
  const display = describeModel(
    tts.providerId,
    tts.model,
    c.catalogEntryFor(tts.providerId, tts.model)
  );
  const patch = (p: Partial<typeof tts>) =>
    c.dispatch({ type: 'UPDATE_TTS_CONFIG', patch: p });

  const warnings: string[] = [];
  if (tts.providerId !== 'elevenlabs' && tts.providerId !== 'mock') {
    warnings.push(
      `Provider lama ${label(tts.providerId)} sudah dihapus dan tidak akan dipanggil. Pilih ElevenLabs atau Mock di atas.`
    );
  }
  const openrouterInfo = c.statusData?.providers.find((p) => p.id === 'openrouter');
  if (isOpenRouter) {
    if (openrouterInfo && !openrouterInfo.available) {
      warnings.push(`Provider OpenRouter belum tersedia di server (${openrouterInfo.statusNote}).`);
    }
    if (tts.model.trim() && openrouterInfo?.modelPolicy) {
      const freeIds = (c.providerCatalogs.openrouter?.models ?? [])
        .filter((m) => m.isFree)
        .map((m) => m.id);
      const evalResult = evaluateModelPolicy(
        openrouterInfo.modelPolicy,
        'openrouter',
        tts.model.trim(),
        freeIds
      );
      if (!evalResult.allowed) {
        warnings.push(
          `Model TTS "${tts.model}" tidak diizinkan kebijakan server saat ini (${evalResult.allowlist.length > 0 ? evalResult.allowlist.join(', ') : 'lihat OPENROUTER_MODEL_ALLOWLIST di server'}).`
        );
      }
    }
    if (!tts.model.trim()) {
      warnings.push(
        'Status model TTS: belum diatur. Pilih model audio di daftar, atau ketik ID model manual di detail teknis.'
      );
    }
  } else if (isElevenLabs) {
    if (!c.statusData?.elevenLabs?.keyConfigured) {
      warnings.push('ElevenLabs belum terhubung di server — kunci belum dipasang.');
    }
    if (!tts.voice.trim()) {
      warnings.push(
        `Voice ID ElevenLabs belum diisi. Masukkan Voice ID (default: ${DEFAULT_ELEVENLABS_VOICE_ID}) agar Rakit Video dapat menghasilkan suara narasi.`
      );
    }
    const trimmed = tts.model.trim();
    if (trimmed && !(ELEVENLABS_TTS_MODELS as readonly string[]).includes(trimmed)) {
      warnings.push(
        `Model ElevenLabs "${trimmed}" tidak termasuk allowlist yang didukung (${ELEVENLABS_TTS_MODELS.join(', ')}).`
      );
    }
  }

  const options = buildPickerOptions({
    providerId: tts.providerId,
    catalog: isOpenRouter ? c.providerCatalogs.openrouter?.models : undefined,
    audioFirst: true,
  });

  return (
    <TaskScreen
      title="Narasi"
      subtitle={`${label(tts.providerId)} · ${display.rawId ? `${display.name}${display.costLabel ? ` · ${display.costLabel}` : ''}` : 'Belum diatur'} · pilihan suara per episode di Rencana Video / Rakit Video`}
      warnings={warnings}
      onBack={onBack}
      testing={isOpenRouter ? c.testingProviderId === 'openrouter' : false}
      onTest={
        isOpenRouter && openrouterInfo?.available
          ? () => void c.handleTestProvider('openrouter')
          : undefined
      }
      technical={
        <>
          <ManualModelField
            id="ms-tts-model"
            fieldLabel={
              isMock
                ? 'ID Model TTS OpenRouter (Tersimpan — tidak dibutuhkan di Mock)'
                : isElevenLabs
                  ? 'Model TTS ElevenLabs'
                  : 'ID Model TTS OpenRouter'
            }
            value={tts.model}
            disabled={isMock}
            placeholder={
              isMock
                ? 'Tidak dibutuhkan di mode Mock'
                : isElevenLabs
                  ? DEFAULT_ELEVENLABS_MODEL
                  : 'Kosong — isi ID model TTS OpenRouter'
            }
            onChange={(model) => patch({ model })}
            onBlur={(model) =>
              void c.testPickedModel({
                taskKey: 'narration',
                providerId: tts.providerId,
                model,
                kind: tts.providerId === 'elevenlabs' ? 'elevenlabs' : 'media',
              })
            }
          />
          <div>
            <label htmlFor="ms-tts-format" className="mb-1 block text-xs font-medium text-slate-200">
              Format Audio
            </label>
            <ChoiceChips
              fieldLabel="Pilihan Format Audio"
              value={isElevenLabs ? 'mp3' : tts.format}
              options={[
                { value: 'mp3', text: 'MP3', disabled: isElevenLabs },
                { value: 'wav', text: 'WAV', disabled: isElevenLabs },
              ]}
              onChange={(v) => patch({ format: v === 'wav' ? 'wav' : 'mp3' })}
            />
            {isElevenLabs && (
              <p className="mt-1 text-[11px] text-slate-400">
                Output ElevenLabs selalu MP3 (audio/mpeg).
              </p>
            )}
          </div>
          {isMock && (
            <p className="rounded border border-amber-500/30 bg-amber-950/30 px-2 py-1.5 text-xs text-amber-100">
              Status TTS: <strong className="text-amber-300">Mock (Simulasi) aktif</strong> —
              tidak memerlukan ID model atau panggilan jaringan; Rakit Video membuat audio
              placeholder lokal.
              {tts.model.trim() ? ` Model tersimpan ("${tts.model.trim()}") tetap dipertahankan.` : ''}
            </p>
          )}
          {isElevenLabs && (
            <p className="rounded border border-sky-500/30 bg-sky-950/30 px-2 py-1.5 text-xs text-sky-100">
              Status TTS: <strong className="text-sky-300">ElevenLabs aktif</strong> —
              membutuhkan <code className="font-mono text-sky-200">ELEVENLABS_API_KEY</code> di
              Secrets server (tidak pernah dikirim ke browser) dan Voice ID ElevenLabs yang
              valid. Output audio berformat MP3.
            </p>
          )}
        </>
      }
    >
      <div className="mb-2">
      <ProviderField
        c={c}
        id="ms-tts-provider"
        fieldLabel="Provider"
        value={tts.providerId}
        options={['elevenlabs', 'mock']}
        confirmText={() => null}
        onChange={(next) => {
          const nextProvider = next as TtsProviderId;
          const currentModel = tts.model.trim();
          let model = currentModel;
          if (nextProvider === 'elevenlabs') {
            const valid = (ELEVENLABS_TTS_MODELS as readonly string[]).includes(currentModel);
            model = valid ? currentModel : DEFAULT_ELEVENLABS_MODEL;
            const currentVoice = tts.voice.trim();
            patch({
              providerId: 'elevenlabs',
              model,
              voice:
                !currentVoice || currentVoice === 'alloy'
                  ? DEFAULT_ELEVENLABS_VOICE_ID
                  : currentVoice,
              format: 'mp3',
            });
          } else if (nextProvider === 'openrouter') {
            model = currentModel.includes('/') ? currentModel : DEFAULT_OPENROUTER_TTS_MODEL;
            patch({ providerId: nextProvider, model });
          } else {
            // Mock: model lama dipertahankan tersimpan agar kembali ke
            // OpenRouter memulihkannya; tes Mock tidak butuh model nyata.
            model = currentModel || DEFAULT_MOCK_MODEL;
            patch({ providerId: nextProvider });
          }
          void c.testPickedModel({
            taskKey: 'narration',
            providerId: nextProvider,
            model,
            kind: nextProvider === 'elevenlabs' ? 'elevenlabs' : 'media',
          });
        }}
      />
      </div>
      <div className="mb-2">
      <ManualModelField
        id="ms-tts-voice"
        fieldLabel={isElevenLabs ? 'Voice ID ElevenLabs' : 'Nama Suara (Voice)'}
        value={tts.voice}
        placeholder={isElevenLabs ? DEFAULT_ELEVENLABS_VOICE_ID : 'Mis. alloy, nova, echo'}
        onChange={(voice) => patch({ voice })}
      />
      </div>
      <ModelPicker
        taskLabel="Narasi"
        currentModel={tts.model}
        options={options}
        emptyHint={
          isMock
            ? 'Mock tidak punya daftar model — audio placeholder lokal langsung dipakai. Ganti provider di atas untuk memilih model lain.'
            : 'Daftar model belum termuat. Perbarui daftar di layar Koneksi, atau ketik ID model manual di detail teknis di bawah.'
        }
        onPick={(model) => {
          patch({ model });
          void c.testPickedModel({
            taskKey: 'narration',
            providerId: tts.providerId,
            model,
            kind: tts.providerId === 'elevenlabs' ? 'elevenlabs' : 'media',
          });
        }}
      />
      <ModelTestBanner c={c} taskKey="narration" />
      {isOpenRouter && c.providerTestMsg.openrouter && (
        <p className="mt-2 text-[11px] text-slate-400">
          Terakhir dites: {c.providerTestMsg.openrouter}
        </p>
      )}
    </TaskScreen>
  );
};
