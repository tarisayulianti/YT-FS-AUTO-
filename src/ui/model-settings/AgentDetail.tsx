import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  JSON_MODES,
  MAX_FALLBACKS,
  MAX_TOKENS_LIMIT,
  UI_PROVIDER_IDS,
  SEARCH_MODES,
  TIMEOUT_LIMIT_MS,
  type CatalogProviderId,
} from '../../../shared/constants';
import type {
  AgentId,
  JsonMode,
  ProviderId,
  SearchMode,
} from '../../../shared/schemas';
import { evaluateModelPolicy } from '../../../shared/modelPolicy';
import { label } from '../../config/labels';
import {
  RECOMMENDED_AGENT_SETTINGS,
  defaultModelForProvider,
  suggestedAutoFreeFallbackModel,
} from '../../state/defaults';
import { describeModel } from '../modelDisplay';
import { AgentOutput } from '../renderers/AgentOutput';
import { Tooltip } from '../components/Tooltip';
import { ModelPicker } from './ModelPicker';
import { ChoiceChips, ManualModelField, ModelTestBanner, ProviderField, TaskScreen } from './detailShared';
import { buildPickerOptions, isCatalogProvider } from './taskModel';
import type { ModelSettingsController } from './useModelSettings';

export const AgentDetail: React.FC<{
  c: ModelSettingsController;
  agentId: AgentId;
  onBack: () => void;
}> = ({ c, agentId, onBack }) => {
  const cfg = c.state.modelConfigs.find((x) => x.agentId === agentId);
  if (!cfg) return null;
  const rec = RECOMMENDED_AGENT_SETTINGS[cfg.agentId];
  const supportsSearch = cfg.agentId === 'researcher' || cfg.agentId === 'compliance';
  const providerInfo = c.statusData?.providers.find((p) => p.id === cfg.providerId);
  const display = describeModel(
    cfg.providerId,
    cfg.model,
    c.catalogEntryFor(cfg.providerId, cfg.model)
  );
  const patch = (p: Partial<typeof cfg>) =>
    c.dispatch({ type: 'UPDATE_MODEL_CONFIG', agentId: cfg.agentId, patch: p });

  const warnings: string[] = [];
  if (!(UI_PROVIDER_IDS as readonly string[]).includes(cfg.providerId)) {
    warnings.push(
      `Provider lama ${label(cfg.providerId)} sudah dihapus dan tidak akan dipanggil. Pilih Gemini, Claude (login), atau Mock di atas.`
    );
  }
  if (c.sameCheckerAndWriter && cfg.agentId === 'compliance') {
    warnings.push('Kepatuhan sama dengan Penulis Naskah — bedakan modelnya agar tinjauan lebih kritis.');
  }
  if (providerInfo && !providerInfo.available) {
    warnings.push(`Provider ${providerInfo.name} belum terhubung di server.`);
  }
  if (providerInfo?.modelPolicy) {
    const freeIds = isCatalogProvider(cfg.providerId)
      ? c.providerCatalogs[cfg.providerId]?.models.filter((m) => m.isFree).map((m) => m.id)
      : undefined;
    for (const candidate of Array.from(
      new Set([cfg.model, ...cfg.fallbackModels].filter((m) => m.trim()))
    )) {
      const evalResult = evaluateModelPolicy(
        providerInfo.modelPolicy,
        cfg.providerId,
        candidate,
        freeIds
      );
      if (!evalResult.allowed) {
        const allowedText =
          evalResult.allowlist.length > 0
            ? evalResult.allowlist.join(', ')
            : providerInfo.modelPolicy.allowFreeModels
              ? 'model gratis (:free / free/*)'
              : 'lihat kebijakan server';
        warnings.push(
          `Model ini akan ditolak server pada konfigurasi sekarang ("${candidate}" tidak diizinkan). Model diizinkan: ${allowedText}.`
        );
      }
    }
  }
  if (supportsSearch && cfg.useSearch && providerInfo && !providerInfo.capabilities.search) {
    warnings.push(`Pencarian Web aktif, tetapi ${providerInfo.name} tidak mendukungnya.`);
  }
  if (cfg.agentId === 'style_analyst' && providerInfo) {
    if (!providerInfo.capabilities.image) {
      warnings.push(`${providerInfo.name} tidak mendukung input Gambar/Frame.`);
    } else if (!providerInfo.capabilities.video) {
      warnings.push(`${providerInfo.name} tidak memproses Link YouTube langsung.`);
    }
  }

  const options = buildPickerOptions({
    providerId: cfg.providerId,
    catalog: isCatalogProvider(cfg.providerId)
      ? c.providerCatalogs[cfg.providerId as CatalogProviderId]?.models
      : undefined,
  });
  const testResult = c.agentTestResults[cfg.agentId];
  const testErr = c.agentTestErrors[cfg.agentId];

  return (
    <TaskScreen
      title={label(cfg.agentId)}
      subtitle={`${label(cfg.providerId)} · ${display.name}${display.costLabel ? ` · ${display.costLabel}` : ''}`}
      warnings={warnings}
      onBack={onBack}
      testing={c.testingAgentId === cfg.agentId}
      onTest={() => void c.handleTestAgent(cfg)}
      technical={
        <>
          {cfg.providerId !== 'custom' && (
          <ManualModelField
            id={`ms-${cfg.agentId}-model`}
            fieldLabel="Model (ID manual)"
            value={cfg.model}
            onChange={(model) => patch({ model })}
            onBlur={(model) =>
              void c.testPickedModel({
                taskKey: `agent-${cfg.agentId}`,
                providerId: cfg.providerId,
                model,
                kind: 'text',
                customBaseUrl: cfg.customBaseUrl,
              })
            }
          />
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center gap-1.5">
                <label
                  htmlFor={`ms-${cfg.agentId}-jsonMode`}
                  className="text-xs font-medium text-slate-200"
                >
                  Mode JSON
                </label>
                <Tooltip
                  text="Skema JSON Ketat paling aman menjaga struktur output tetap valid."
                  label={`Panduan JSON ${label(cfg.agentId)}`}
                />
              </div>
              <ChoiceChips
                fieldLabel="Pilihan Mode JSON"
                value={cfg.jsonMode}
                options={JSON_MODES.map((jm) => ({ value: jm, text: label(jm) }))}
                onChange={(v) => patch({ jsonMode: v as JsonMode })}
              />
            </div>
            <div>
              <div className="mb-1 flex items-center gap-1.5">
                <label
                  htmlFor={`ms-${cfg.agentId}-tempNull`}
                  className="text-xs font-medium text-slate-200"
                >
                  Temperature
                </label>
                <Tooltip
                  text={`Usulan referensi non-Gemini: ${rec.suggestedTemp}. Untuk Gemini 4 disarankan dibiarkan 'Bawaan model' (null).`}
                  label={`Panduan temperature ${label(cfg.agentId)}`}
                />
              </div>
              <label className="flex items-center gap-2 text-[11px] text-slate-300">
                <input
                  id={`ms-${cfg.agentId}-tempNull`}
                  type="checkbox"
                  checked={cfg.temperature === null}
                  onChange={(e) =>
                    patch({ temperature: e.target.checked ? null : rec.suggestedTemp })
                  }
                  className="h-3.5 w-3.5 accent-sky-400"
                />
                <span>Bawaan model (null)</span>
              </label>
              {cfg.temperature !== null && (
                <input
                  type="number"
                  aria-label={`Nilai temperature ${label(cfg.agentId)}`}
                  min={0}
                  max={2}
                  step={0.1}
                  value={cfg.temperature}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      patch({ temperature: Math.max(0, Math.min(2, val)) });
                    }
                  }}
                  className="mt-1.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100"
                />
              )}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`ms-${cfg.agentId}-maxTokens`}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Max Tokens (128–{MAX_TOKENS_LIMIT})
              </label>
              <input
                id={`ms-${cfg.agentId}-maxTokens`}
                type="number"
                min={128}
                max={MAX_TOKENS_LIMIT}
                step={128}
                value={cfg.maxTokens}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) {
                    patch({
                      maxTokens: Math.max(128, Math.min(MAX_TOKENS_LIMIT, Math.round(val))),
                    });
                  }
                }}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100"
              />
            </div>
            <div>
              <label
                htmlFor={`ms-${cfg.agentId}-timeoutMs`}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Timeout (ms, maks {TIMEOUT_LIMIT_MS})
              </label>
              <input
                id={`ms-${cfg.agentId}-timeoutMs`}
                type="number"
                min={1000}
                max={TIMEOUT_LIMIT_MS}
                step={1000}
                value={cfg.timeoutMs}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) {
                    patch({
                      timeoutMs: Math.max(1000, Math.min(TIMEOUT_LIMIT_MS, Math.round(val))),
                    });
                  }
                }}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100"
              />
            </div>
          </div>
          {supportsSearch && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center gap-1.5">
                  <label
                    htmlFor={`ms-${cfg.agentId}-searchMode`}
                    className="text-xs font-medium text-slate-200"
                  >
                    Mode Pencarian
                  </label>
                  <Tooltip
                    text="Dua Langkah (disarankan) melakukan pencarian fakta terlebih dahulu lalu menyusun JSON ketat agar tidak gagal validasi."
                    label="Panduan Mode Pencarian"
                  />
                </div>
                <ChoiceChips
                  fieldLabel="Pilihan Mode Pencarian"
                  value={cfg.searchMode}
                  options={SEARCH_MODES.map((sm) => ({
                    value: sm,
                    text: label(sm),
                    disabled: !cfg.useSearch,
                  }))}
                  onChange={(v) => patch({ searchMode: v as SearchMode })}
                />
              </div>
            </div>
          )}
          <div className="space-y-2 border-t border-slate-800 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                Model Cadangan Provider Sama ({cfg.fallbackModels.length}/{MAX_FALLBACKS})
                <Tooltip
                  text="Jika model utama mengalami error sementara atau limit kecepatan, server otomatis mencoba model cadangan berurutan."
                  label="Panduan Model Cadangan"
                />
              </span>
              {cfg.fallbackModels.length < MAX_FALLBACKS && (
                <button
                  type="button"
                  onClick={() => {
                    const cat = isCatalogProvider(cfg.providerId)
                      ? c.providerCatalogs[cfg.providerId]?.models
                      : undefined;
                    const nextFree = cat?.find(
                      (m) => m.isFree && m.id !== cfg.model && !cfg.fallbackModels.includes(m.id)
                    );
                    patch({ fallbackModels: [...cfg.fallbackModels, nextFree?.id ?? cfg.model] });
                  }}
                  className="inline-flex items-center gap-1 rounded border border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" /> Tambah Cadangan
                </button>
              )}
            </div>
            {cfg.fallbackModels.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-3">
                {cfg.fallbackModels.map((fb, idx) => (
                  <div key={`fb-${idx}`} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      aria-label={`Model cadangan ${idx + 1} untuk ${label(cfg.agentId)}`}
                      value={fb}
                      onChange={(e) => {
                        const next = [...cfg.fallbackModels];
                        next[idx] = e.target.value;
                        patch({ fallbackModels: next });
                      }}
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                    />
                    <button
                      type="button"
                      aria-label={`Hapus model cadangan ${idx + 1}`}
                      onClick={() =>
                        patch({ fallbackModels: cfg.fallbackModels.filter((_, i) => i !== idx) })
                      }
                      className="rounded border border-slate-700 p-1.5 text-slate-400 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="grid gap-4 border-t border-slate-800 pt-3 sm:grid-cols-2">
            <ManualModelField
              id={`ms-${cfg.agentId}-autoFreeFallback`}
              fieldLabel="Fallback Gratis Otomatis (saat limit/402)"
              value={cfg.autoFreeFallbackModel ?? ''}
              placeholder="Kosong = tidak ada fallback otomatis"
              onChange={(autoFreeFallbackModel) => patch({ autoFreeFallbackModel })}
            />
          </div>
        </>
      }
    >
      <div className="mb-2">
      <ProviderField
        c={c}
        id={`ms-${cfg.agentId}-provider`}
        fieldLabel="Provider"
        value={cfg.providerId}
        options={[...UI_PROVIDER_IDS]}
        confirmText={(next) =>
          cfg.model.trim() || cfg.fallbackModels.length > 0
            ? `Ganti provider ke ${label(next)} akan mengganti model sekarang (${cfg.model.trim() || 'kosong'})${cfg.fallbackModels.length > 0 ? ` dan menghapus ${cfg.fallbackModels.length} model cadangan` : ''}. Lanjut?`
            : null
        }
        onChange={(next) => {
          const model = defaultModelForProvider(next as ProviderId);
          patch({
            providerId: next as ProviderId,
            model,
            fallbackModels: [],
            // Cadangan gratis provider lama (mis. OpenRouter) tidak
            // boleh tertinggal sesudah ganti provider.
            autoFreeFallbackModel: suggestedAutoFreeFallbackModel(next as ProviderId),
            jsonMode: next === 'custom' || next === 'claude-login' ? 'json_object' : 'json_schema',
          });
          void c.testPickedModel({
            taskKey: `agent-${cfg.agentId}`,
            providerId: next,
            model,
            kind: 'text',
            customBaseUrl: cfg.customBaseUrl,
          });
        }}
      />
      </div>
      {cfg.providerId === 'custom' && (
        <div className="mb-2 space-y-2">
        <ManualModelField
          id={`ms-${cfg.agentId}-model`}
          fieldLabel="Model (ID manual)"
          value={cfg.model}
          onChange={(model) => patch({ model })}
          onBlur={(model) =>
            void c.testPickedModel({
              taskKey: `agent-${cfg.agentId}`,
              providerId: cfg.providerId,
              model,
              kind: 'text',
              customBaseUrl: cfg.customBaseUrl,
            })
          }
        />
        <ManualModelField
          id={`ms-${cfg.agentId}-customBaseUrl`}
          fieldLabel="Base URL Provider Kustom"
          value={cfg.customBaseUrl ?? ''}
          placeholder="Kosong = belum diatur"
          onChange={(customBaseUrl) => patch({ customBaseUrl })}
        />
        </div>
      )}
      {supportsSearch && (
        <label className="mb-2 flex items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={cfg.useSearch}
            onChange={(e) => patch({ useSearch: e.target.checked })}
            className="h-4 w-4 accent-sky-400"
          />
          <span>Aktifkan Pencarian Web</span>
        </label>
      )}
      <ModelPicker
        taskLabel={label(cfg.agentId)}
        currentModel={cfg.model}
        options={options}
        emptyHint={
          cfg.providerId === 'mock'
            ? 'Mock tidak punya daftar model — model simulasi langsung dipakai. Ganti provider di atas untuk memilih model lain.'
            : cfg.providerId === 'custom'
              ? 'Provider Kustom tidak punya katalog. Ketik ID model manual di kolom atas.'
              : 'Daftar model belum termuat. Perbarui daftar di layar Koneksi, atau ketik ID model manual di detail teknis di bawah.'
        }
        onPick={(model) => {
          patch({ model });
          void c.testPickedModel({
            taskKey: `agent-${cfg.agentId}`,
            providerId: cfg.providerId,
            model,
            kind: 'text',
            customBaseUrl: cfg.customBaseUrl,
          });
        }}
      />
      <ModelTestBanner c={c} taskKey={`agent-${cfg.agentId}`} />
      {testErr && (
        <div
          role="alert"
          className="mt-2 rounded border border-rose-500/40 bg-rose-950/60 px-2 py-1.5 text-xs text-rose-200"
        >
          {testErr}
        </div>
      )}
      {testResult && (
        <div className="mt-2 space-y-1.5 border-t border-slate-800 pt-2">
          <p className="text-xs font-semibold text-emerald-300">
            Hasil Tes Agent (Menggunakan Input Contoh Uji):
          </p>
          <AgentOutput result={testResult} />
        </div>
      )}
    </TaskScreen>
  );
};
