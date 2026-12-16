import React from 'react';
import type {
  ProductionModelConfig,
  ProductionProviderId,
  ProviderId,
} from '../../../shared/schemas';
import { CLOUDFLARE_IMAGE_MODELS, DEFAULT_CLOUDFLARE_IMAGE_MODEL } from '../../../shared/constants';
import { label } from '../../config/labels';
import {
  DEFAULT_ELEVENLABS_MODEL_BY_SLOT,
  DEFAULT_MOCK_MODEL,
} from '../../state/defaults';
import { describeModel } from '../modelDisplay';
import { ModelPicker } from './ModelPicker';
import { ManualModelField, ModelTestBanner, ProviderField, TaskScreen } from './detailShared';
import {
  buildPickerOptions,
  isCatalogProvider,
  productionProviders,
  taskName,
} from './taskModel';
import type { ModelSettingsController } from './useModelSettings';

export const ProductionDetail: React.FC<{
  c: ModelSettingsController;
  slotId: ProductionModelConfig['slotId'];
  onBack: () => void;
}> = ({ c, slotId, onBack }) => {
  const slot = (c.state.productionModelConfigs ?? []).find((s) => s.slotId === slotId);
  if (!slot) return null;
  const { options: providerOptions, legacy } = productionProviders(slot);
  const display = describeModel(
    slot.providerId,
    slot.model,
    c.catalogEntryFor(slot.providerId, slot.model)
  );
  const patch = (p: Partial<ProductionModelConfig>) =>
    c.dispatch({ type: 'UPDATE_PRODUCTION_MODEL_CONFIG', slotId: slot.slotId, patch: p });
  const options = buildPickerOptions({
    providerId: slot.providerId,
    catalog: isCatalogProvider(slot.providerId)
      ? c.providerCatalogs[slot.providerId]?.models
      : undefined,
    slotId: slot.slotId,
  });
  const testableProvider =
    slot.providerId !== 'elevenlabs' ? (slot.providerId as ProviderId) : null;
  const providerAvailable = testableProvider
    ? Boolean(c.statusData?.providers.find((p) => p.id === testableProvider)?.available)
    : false;

  const warnings: string[] = [];
  if (legacy) {
    warnings.push(
      `Provider lama ${label(slot.providerId)} sudah dihapus dan tidak akan dipanggil. Pilih provider di atas.`
    );
  }
  if (slot.providerId === 'cloudflare') {
    warnings.push(
      'Cloudflare tidak menerima foto referensi wajah aktor — shot beraktor pakai Gemini. FLUX.1 Schnell keluarannya kotak 1:1; Leonardo dan FLUX.2 klein mengikuti rasio rencana. Model Leonardo/Schnell memakai kuota gratis harian; FLUX.2 klein adalah model mitra, biaya/kuotanya belum terverifikasi di app ini — cek di dasbor Cloudflare.'
    );
    if (
      slot.model.trim() &&
      !CLOUDFLARE_IMAGE_MODELS.some((m) => m.id === slot.model.trim())
    ) {
      warnings.push(
        `Model "${slot.model.trim()}" tidak didukung Cloudflare di app ini. Pilih dari daftar model di bawah.`
      );
    }
  }
  if (slot.slotId === 'image_to_video') {
    warnings.push('Belum ada eksekutor — konfigurasi saja, belum bisa dipakai.');
  }

  return (
    <TaskScreen
      title={taskName({ kind: 'production', slotId: slot.slotId })}
      subtitle={`${label(slot.slotId)} · ${label(slot.providerId)} · ${display.rawId ? `${display.name}${display.costLabel ? ` · ${display.costLabel}` : ''}` : 'Belum diatur'}`}
      warnings={warnings}
      onBack={onBack}
      testing={testableProvider ? c.testingProviderId === testableProvider : false}
      onTest={
        testableProvider && providerAvailable
          ? () => void c.handleTestProvider(testableProvider)
          : undefined
      }
      technical={
        <>
          {slot.providerId !== 'custom' && (
          <ManualModelField
            id={`ms-prod-${slot.slotId}-model`}
            fieldLabel="Model (ID manual)"
            value={slot.model}
            onChange={(model) => patch({ model })}
            onBlur={(model) =>
              void c.testPickedModel({
                taskKey: `production-${slot.slotId}`,
                providerId: slot.providerId,
                model,
                kind: slot.providerId === 'elevenlabs' ? 'elevenlabs' : 'media',
              })
            }
          />
          )}
          <ManualModelField
            id={`ms-prod-${slot.slotId}-fallback`}
            fieldLabel="Model Cadangan"
            value={slot.fallbackModel}
            onChange={(fallbackModel) => patch({ fallbackModel })}
          />
        </>
      }
    >
      <div className="mb-2">
      <ProviderField
        c={c}
        id={`ms-prod-${slot.slotId}-provider`}
        fieldLabel="Provider"
        value={slot.providerId}
        options={providerOptions}
        legacyValue={legacy ? slot.providerId : undefined}
        confirmText={(next) =>
          slot.model.trim() || slot.fallbackModel.trim()
            ? `Ganti provider ke ${label(next)} akan mengganti model sekarang (${slot.model.trim() || 'kosong'})${slot.fallbackModel.trim() ? ' dan menghapus model cadangan' : ''}. Lanjut?`
            : null
        }
        onChange={(next) => {
          const model =
            next === 'elevenlabs'
              ? (DEFAULT_ELEVENLABS_MODEL_BY_SLOT[
                  slot.slotId as keyof typeof DEFAULT_ELEVENLABS_MODEL_BY_SLOT
                ] ?? '')
              : next === 'mock'
                ? DEFAULT_MOCK_MODEL
                : next === 'cloudflare' && slot.slotId === 'keyframe'
                  ? DEFAULT_CLOUDFLARE_IMAGE_MODEL
                  : next === 'gemini' && slot.slotId === 'keyframe'
                    ? 'gemini-3.1-flash-lite-image'
                    : '';
          patch({
            providerId: next as ProductionProviderId,
            model,
            fallbackModel: '',
          });
          if (model) {
            void c.testPickedModel({
              taskKey: `production-${slot.slotId}`,
              providerId: next,
              model,
              kind: next === 'elevenlabs' ? 'elevenlabs' : 'media',
            });
          }
        }}
      />
      </div>
      {slot.providerId === 'custom' && (
        <div className="mb-2">
        <ManualModelField
          id={`ms-prod-${slot.slotId}-model`}
          fieldLabel="Model (ID manual)"
          value={slot.model}
          onChange={(model) => patch({ model })}
          onBlur={(model) =>
            void c.testPickedModel({
              taskKey: `production-${slot.slotId}`,
              providerId: slot.providerId,
              model,
              kind: slot.providerId === 'elevenlabs' ? 'elevenlabs' : 'media',
            })
          }
        />
        </div>
      )}
      <ModelPicker
        taskLabel={label(slot.slotId)}
        currentModel={slot.model}
        options={options}
        emptyHint={
          slot.providerId === 'mock'
            ? 'Mock tidak punya daftar model — simulasi langsung dipakai. Ganti provider di atas untuk memilih model lain.'
            : slot.providerId === 'custom'
              ? 'Provider Kustom tidak punya katalog. Ketik ID model manual di kolom atas.'
              : 'Daftar model belum termuat. Perbarui daftar di layar Koneksi, atau ketik ID model manual di detail teknis di bawah.'
        }
        onPick={(model) => {
          patch({ model });
          void c.testPickedModel({
            taskKey: `production-${slot.slotId}`,
            providerId: slot.providerId,
            model,
            kind: slot.providerId === 'elevenlabs' ? 'elevenlabs' : 'media',
          });
        }}
      />
      <ModelTestBanner c={c} taskKey={`production-${slot.slotId}`} />
      {testableProvider && c.providerTestMsg[testableProvider] && (
        <p className="mt-2 text-[11px] text-slate-400">
          Terakhir dites: {c.providerTestMsg[testableProvider]}
        </p>
      )}
    </TaskScreen>
  );
};
