import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_FREE_FALLBACK_MODELS,
  createDefaultModelConfigs,
  createDefaultProductionModelConfigs,
  DEFAULT_ELEVENLABS_MUSIC_MODEL,
  DEFAULT_ELEVENLABS_SFX_MODEL,
  DEFAULT_KEYFRAME_MODEL,
  DEFAULT_MODEL_CONFIGS,
  DEFAULT_NOUS_MODEL,
  DEFAULT_OPENROUTER_TTS_MODEL,
  DEFAULT_OPENROUTER_TTS_VOICE,
  suggestedAutoFreeFallbackModel,
  applyClaudeAgentMigration,
  CLAUDE_AGENT_MIGRATION_VERSION,
  applyGeminiFlashLiteMigration,
  GEMINI_FLASH_LITE_MIGRATION_VERSION,
  applyModelMigrations,
  LATEST_MODEL_MIGRATION_VERSION,
  ttsConfigForPreset,
  DEFAULT_TTS_CONFIG,
} from './defaults';

// Perbaikan default Pengaturan Model dari audit 11 Des 2026.
// Semua ID di bawah terverifikasi di katalog live OpenRouter / dokumentasi
// resmi ElevenLabs pada 11 Des 2026 (lihat komentar di shared/defaults.ts).

test('TTS preset OpenRouter tidak lagi memakai gpt-4o-mini-tts (404 di katalog live)', () => {
  assert.equal(DEFAULT_OPENROUTER_TTS_MODEL, 'google/gemini-2.5-flash-tts');
  assert.notEqual(DEFAULT_OPENROUTER_TTS_MODEL, 'openai/gpt-4o-mini-tts');
  const applied = ttsConfigForPreset(
    { ...DEFAULT_TTS_CONFIG, model: '', voice: 'alloy' },
    'all_openrouter'
  );
  assert.equal(applied.model, 'google/gemini-2.5-flash-tts');
  // Suara alloy hanya berlaku untuk model OpenAI yang sudah tidak ada.
  assert.equal(applied.voice, DEFAULT_OPENROUTER_TTS_VOICE);
  // Suara pilihan user dipertahankan.
  const kept = ttsConfigForPreset(
    { ...DEFAULT_TTS_CONFIG, model: '', voice: 'nova' },
    'all_openrouter'
  );
  assert.equal(kept.voice, 'nova');
});

test('Kepatuhan independen dari Penulis Naskah; agent visual pakai model bergambar', () => {
  const byAgent = new Map(DEFAULT_MODEL_CONFIGS.map((c) => [c.agentId, c]));
  assert.notEqual(byAgent.get('compliance')!.model, byAgent.get('scriptwriter')!.model);
  assert.equal(byAgent.get('visual')!.model, 'gemini-3.5-flash-lite');
  assert.equal(byAgent.get('style_analyst')!.model, 'gemini-3.5-flash-lite');
  // Preset all_openrouter ikut aturan yang sama.
  const preset = createDefaultModelConfigs('openrouter');
  const presetByAgent = new Map(preset.map((c) => [c.agentId, c.model]));
  assert.notEqual(presetByAgent.get('compliance'), presetByAgent.get('scriptwriter'));
});

test('Fallback gratis berbeda dari model utama semua agent', () => {
  // Default Gemini: tidak ada fallback gratis OpenRouter lagi.
  for (const cfg of DEFAULT_MODEL_CONFIGS) {
    assert.equal(cfg.providerId, 'gemini');
    assert.equal(cfg.autoFreeFallbackModel ?? '', '');
  }
});

test('Slot Gambar Kunci terisi model gambar terverifikasi; image-to-video tetap kosong', () => {
  assert.equal(DEFAULT_KEYFRAME_MODEL, 'google/gemini-3.1-flash-lite-image');
  const slots = createDefaultProductionModelConfigs();
  const bySlot = new Map(slots.map((c) => [c.slotId, c]));
  assert.equal(bySlot.get('keyframe')!.providerId, 'gemini');
  assert.equal(bySlot.get('keyframe')!.model, 'gemini-3.1-flash-lite-image');
  assert.equal(bySlot.get('image_to_video')!.model, '');
});

test('ElevenLabs SFX/musik tidak lagi memakai model TTS', () => {
  assert.equal(DEFAULT_ELEVENLABS_SFX_MODEL, 'eleven_text_to_sound_v3');
  assert.equal(DEFAULT_ELEVENLABS_MUSIC_MODEL, 'music_v2_5');
  const slots = createDefaultProductionModelConfigs();
  const bySlot = new Map(slots.map((c) => [c.slotId, c]));
  assert.equal(bySlot.get('elevenlabs_dialogue')!.model, 'eleven_v4');
  assert.equal(bySlot.get('elevenlabs_sfx')!.model, 'eleven_text_to_sound_v3');
  assert.equal(bySlot.get('elevenlabs_music')!.model, 'music_v2_5');
});

test('Default Nous yang belum terverifikasi dikosongkan', () => {
  assert.equal(DEFAULT_NOUS_MODEL, '');
  assert.equal(suggestedAutoFreeFallbackModel('nous'), '');
  assert.equal(createDefaultModelConfigs('nous')[0]!.model, '');
});

test('Migrasi Claude satu kali: 3 agent ke Claude, 5 lain utuh (config lama Gemini/OpenRouter)', () => {
  const lama = createDefaultModelConfigs('gemini').map((cfg) =>
    cfg.agentId === 'scriptwriter'
      ? { ...cfg, providerId: 'openrouter' as const, model: 'google/gemma-4-31b-it:free', fallbackModels: ['x'], autoFreeFallbackModel: 'y' }
      : cfg.agentId === 'researcher'
        ? { ...cfg, model: 'gemini-2.5-pro', temperature: 0.11 }
        : cfg
  );
  const hasil = applyClaudeAgentMigration(lama, undefined);
  assert.equal(hasil.applied, true);
  assert.equal(hasil.version, CLAUDE_AGENT_MIGRATION_VERSION);
  const byId = new Map(hasil.configs.map((c) => [c.agentId, c]));
  assert.equal(byId.get('orchestrator')!.providerId, 'claude-login');
  assert.equal(byId.get('orchestrator')!.model, 'claude-sonnet-5-5');
  assert.equal(byId.get('scriptwriter')!.providerId, 'claude-login');
  assert.equal(byId.get('scriptwriter')!.model, 'claude-sonnet-5-5');
  assert.deepEqual(byId.get('scriptwriter')!.fallbackModels, []);
  assert.equal(byId.get('scriptwriter')!.autoFreeFallbackModel, '');
  assert.equal(byId.get('compliance')!.providerId, 'claude-login');
  assert.equal(byId.get('compliance')!.model, 'claude-haiku-5-5');
  for (const id of ['researcher', 'visual', 'packaging', 'analyst', 'style_analyst'] as const) {
    assert.equal(byId.get(id)!.providerId, 'gemini', id);
  }
  // Pilihan user di agent lain tidak disentuh.
  assert.equal(byId.get('researcher')!.model, 'gemini-2.5-pro');
  assert.equal(byId.get('researcher')!.temperature, 0.11);
});

test('Migrasi Claude jalan sekali saja: versi tersimpan tidak menimpa pilihan user sesudahnya', () => {
  const sekali = applyClaudeAgentMigration(createDefaultModelConfigs('gemini'), undefined);
  const diubahUser = sekali.configs.map((cfg) =>
    cfg.agentId === 'orchestrator'
      ? { ...cfg, providerId: 'gemini' as const, model: 'gemini-4-hydrogen' }
      : cfg
  );
  const kedua = applyClaudeAgentMigration(diubahUser, sekali.version);
  assert.equal(kedua.applied, false);
  assert.equal(kedua.configs.find((c) => c.agentId === 'orchestrator')!.providerId, 'gemini');
});

test('Migrasi v2: Periset + Analis Performa ke Gemini Flash-Lite, agent lain utuh', () => {
  const lama = applyClaudeAgentMigration(createDefaultModelConfigs('gemini'), undefined).configs.map(
    (cfg) =>
      cfg.agentId === 'researcher' || cfg.agentId === 'analyst'
        ? { ...cfg, model: 'gemini-4-hydrogen', fallbackModels: ['x'], autoFreeFallbackModel: 'y' }
        : cfg.agentId === 'packaging'
          ? { ...cfg, model: 'gemini-2.5-pro', temperature: 0.33 }
          : cfg
  );
  const hasil = applyGeminiFlashLiteMigration(lama, CLAUDE_AGENT_MIGRATION_VERSION);
  assert.equal(hasil.applied, true);
  assert.equal(hasil.version, GEMINI_FLASH_LITE_MIGRATION_VERSION);
  const byId = new Map(hasil.configs.map((c) => [c.agentId, c]));
  for (const id of ['researcher', 'analyst'] as const) {
    assert.equal(byId.get(id)!.providerId, 'gemini', id);
    assert.equal(byId.get(id)!.model, 'gemini-3.5-flash-lite', id);
    assert.deepEqual(byId.get(id)!.fallbackModels, [], id);
    assert.equal(byId.get(id)!.autoFreeFallbackModel, '', id);
  }
  // Agent lain tidak disentuh, termasuk pilihan user.
  assert.equal(byId.get('packaging')!.model, 'gemini-2.5-pro');
  assert.equal(byId.get('packaging')!.temperature, 0.33);
  assert.equal(byId.get('orchestrator')!.providerId, 'claude-login');
  assert.equal(byId.get('scriptwriter')!.model, 'claude-sonnet-5-5');
  assert.equal(byId.get('compliance')!.model, 'claude-haiku-5-5');
});

test('Rantai migrasi: config tanpa versi menjalankan v1+v2, versi 1 hanya v2, versi 2 tidak menimpa pilihan user', () => {
  const dariNol = applyModelMigrations(createDefaultModelConfigs('gemini'), undefined);
  assert.equal(dariNol.applied, true);
  assert.equal(dariNol.version, LATEST_MODEL_MIGRATION_VERSION);
  const byId = new Map(dariNol.configs.map((c) => [c.agentId, c]));
  assert.equal(byId.get('orchestrator')!.providerId, 'claude-login');
  assert.equal(byId.get('researcher')!.model, 'gemini-3.5-flash-lite');
  assert.equal(byId.get('analyst')!.model, 'gemini-3.5-flash-lite');

  // User mengubah Periset sesudah migrasi: tidak ditimpa lagi.
  const diubahUser = dariNol.configs.map((cfg) =>
    cfg.agentId === 'researcher'
      ? { ...cfg, providerId: 'claude-login' as const, model: 'claude-haiku-5-5' }
      : cfg
  );
  const kedua = applyModelMigrations(diubahUser, dariNol.version);
  assert.equal(kedua.applied, false);
  assert.equal(kedua.configs.find((c) => c.agentId === 'researcher')!.providerId, 'claude-login');
  assert.equal(kedua.configs.find((c) => c.agentId === 'researcher')!.model, 'claude-haiku-5-5');
});
