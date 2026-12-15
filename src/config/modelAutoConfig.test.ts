import test from 'node:test';
import assert from 'node:assert/strict';
import type { ProviderModelsResponse, ProviderStatus } from '../../shared/api';
import { DEFAULT_GEMINI_MODEL, DEFAULT_MODEL_CONFIGS } from '../state/defaults';
import { AUTO_CONFIG_TIERS, buildAutoConfigPlan, buildPresetConfigPlan } from './modelAutoConfig';

const MOCK_ONLY_PROVIDERS: ProviderStatus[] = [
  {
    id: 'mock',
    name: 'Mock',
    keyDetected: true,
    available: true,
    tested: true,
    statusNote: 'ok',
    capabilities: { jsonSchema: true, jsonObject: true, search: false, video: false, image: false },
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    keyDetected: false,
    available: false,
    tested: false,
    statusNote: 'missing',
    capabilities: { jsonSchema: true, jsonObject: true, search: true, video: true, image: true },
  },
];

const MIXED_PROVIDERS: ProviderStatus[] = [
  ...MOCK_ONLY_PROVIDERS.map((p) =>
    p.id === 'gemini' ? { ...p, keyDetected: true, available: true } : p
  ),
  {
    id: 'openrouter',
    name: 'OpenRouter',
    keyDetected: true,
    available: true,
    tested: false,
    statusNote: 'ok',
    capabilities: { jsonSchema: true, jsonObject: true, search: true, video: false, image: true },
  },
  {
    id: 'nous',
    name: 'Nous',
    keyDetected: true,
    available: true,
    tested: false,
    statusNote: 'ok',
    capabilities: { jsonSchema: true, jsonObject: true, search: false, video: false, image: true },
  },
];

const MIXED_CATALOGS: Partial<Record<'openrouter' | 'nous', ProviderModelsResponse>> = {
  openrouter: {
    providerId: 'openrouter',
    fetchedAt: '2026-11-24T00:00:00.000Z',
    models: [
      {
        id: 'anthropic/claude-4-opus',
        name: 'Claude 4 Opus',
        isFree: false,
        contextLength: 200_000,
        inputModalities: ['text', 'image'],
        supportsStructuredOutput: true,
        promptPricePerMillion: 15,
        completionPricePerMillion: 75,
      },
      {
        id: 'openai/gpt-4.1-mini',
        name: 'GPT-4.1 Mini',
        isFree: false,
        contextLength: 128_000,
        inputModalities: ['text', 'image'],
        supportsStructuredOutput: true,
        promptPricePerMillion: 0.4,
        completionPricePerMillion: 1.6,
      },
      {
        id: 'meta-llama/llama-3.3-70b:free',
        name: 'Llama 3.3 70B Free',
        isFree: true,
        contextLength: 128_000,
        inputModalities: ['text'],
        supportsStructuredOutput: true,
        promptPricePerMillion: 0,
        completionPricePerMillion: 0,
      },
      {
        id: 'qwen/qwen-2.5-vl-7b:free',
        name: 'Qwen 2.5 VL 7B Free',
        isFree: true,
        contextLength: 32_768,
        inputModalities: ['text', 'image'],
        supportsStructuredOutput: true,
        promptPricePerMillion: 0,
        completionPricePerMillion: 0,
      },
    ],
  },
  nous: {
    providerId: 'nous',
    fetchedAt: '2026-11-24T00:00:00.000Z',
    models: [
      {
        id: 'Hermes-4-405B',
        name: 'Hermes 4 405B',
        isFree: false,
        contextLength: 131_072,
        inputModalities: ['text'],
        supportsStructuredOutput: true,
        promptPricePerMillion: 2.5,
      },
      {
        id: 'Hermes-4-70B:free',
        name: 'Hermes 4 70B Free',
        isFree: true,
        contextLength: 65_536,
        inputModalities: ['text'],
        supportsStructuredOutput: true,
        promptPricePerMillion: 0,
      },
    ],
  },
};

test('buildAutoConfigPlan Pintar Maksimal mixes flagship paid/server models and separates Compliance vs Scriptwriter', () => {
  const plan = buildAutoConfigPlan({
    tier: 'max',
    currentConfigs: DEFAULT_MODEL_CONFIGS,
    providers: MIXED_PROVIDERS,
    catalogs: MIXED_CATALOGS,
  });

  const byId = new Map(plan.items.map((item) => [item.agentId, item]));
  const styleAnalyst = byId.get('style_analyst')!;
  const researcher = byId.get('researcher')!;
  const scriptwriter = byId.get('scriptwriter')!;
  const compliance = byId.get('compliance')!;

  // Style Analyst harus memilih Gemini (dukungan video/YouTube URL penuh)
  assert.equal(styleAnalyst.nextConfig.providerId, 'gemini');
  assert.equal(styleAnalyst.nextConfig.model, DEFAULT_GEMINI_MODEL);
  assert.equal(styleAnalyst.nextConfig.temperature, null);

  // Researcher wajib memakai model berkapabilitas Search
  assert.equal(researcher.nextConfig.useSearch, true);
  assert.ok(
    researcher.nextConfig.providerId === 'gemini' ||
      researcher.nextConfig.providerId === 'openrouter'
  );

  // Compliance harus berbeda dari Penulis Naskah saat tersedia kandidat berbeda
  assert.notEqual(
    `${compliance.nextConfig.providerId}:${compliance.nextConfig.model}`,
    `${scriptwriter.nextConfig.providerId}:${scriptwriter.nextConfig.model}`
  );
  // Penulis Naskah memakai flagship berbayar pada mode Pintar Maksimal
  assert.equal(scriptwriter.nextConfig.model, 'anthropic/claude-4-opus');
  assert.equal(scriptwriter.costClass, 'paid');
});

test('buildAutoConfigPlan Biasa Aja prefers free models while keeping multimodal & search constraints', () => {
  const plan = buildAutoConfigPlan({
    tier: 'lite',
    currentConfigs: DEFAULT_MODEL_CONFIGS,
    providers: MIXED_PROVIDERS,
    catalogs: MIXED_CATALOGS,
  });

  const byId = new Map(plan.items.map((item) => [item.agentId, item]));
  const packaging = byId.get('packaging')!;
  const orchestrator = byId.get('orchestrator')!;
  const styleAnalyst = byId.get('style_analyst')!;

  assert.equal(packaging.costClass, 'free');
  assert.equal(orchestrator.costClass, 'free');
  // Style Analyst tetap memilih multimodal (Gemini video) meski di mode hemat
  assert.equal(styleAnalyst.nextConfig.providerId, 'gemini');
});

test('buildAutoConfigPlan Menengah assigns mid/free for lightweight roles and strong models for core roles', () => {
  const plan = buildAutoConfigPlan({
    tier: 'balanced',
    currentConfigs: DEFAULT_MODEL_CONFIGS,
    providers: MIXED_PROVIDERS,
    catalogs: MIXED_CATALOGS,
  });

  const byId = new Map(plan.items.map((item) => [item.agentId, item]));
  const packaging = byId.get('packaging')!;
  const compliance = byId.get('compliance')!;
  const scriptwriter = byId.get('scriptwriter')!;

  assert.notEqual(packaging.nextConfig.model, 'anthropic/claude-4-opus');
  assert.notEqual(
    `${compliance.nextConfig.providerId}:${compliance.nextConfig.model}`,
    `${scriptwriter.nextConfig.providerId}:${scriptwriter.nextConfig.model}`
  );
});

test('buildAutoConfigPlan falls back gracefully to Mock with explicit warning when no live provider is available', () => {
  const plan = buildAutoConfigPlan({
    tier: 'max',
    currentConfigs: DEFAULT_MODEL_CONFIGS,
    providers: MOCK_ONLY_PROVIDERS,
    catalogs: {},
  });

  assert.equal(plan.items.length, 8);
  assert.ok(plan.items.every((item) => item.nextConfig.providerId === 'mock'));
  assert.ok(plan.warnings.some((w) => w.includes('Simulasi Mock')));
});

test('buildAutoConfigPlan includes OpenRouter free and paid models when OpenRouter is active', () => {
  const providersWithOpenRouter: ProviderStatus[] = [
    ...MOCK_ONLY_PROVIDERS,
    {
      id: 'openrouter',
      name: 'OpenRouter',
      keyDetected: true,
      available: true,
      tested: false,
      statusNote: 'ok',
      capabilities: { jsonSchema: true, jsonObject: true, search: true, video: false, image: true },
    },
  ];

  const openRouterOnlyCatalog = {
    openrouter: {
      providerId: 'openrouter' as const,
      fetchedAt: '2026-11-24T00:00:00.000Z',
      models: [
        {
          id: 'deepseek/deepseek-v4.1-flash:free',
          name: 'Deepseek V4.1 Flash',
          isFree: true,
          contextLength: 1_000_000,
          inputModalities: ['text', 'image'],
          supportsStructuredOutput: true,
          promptPricePerMillion: 0,
          completionPricePerMillion: 0,
        },
        {
          id: 'qwen/qwen-3.8-max:free',
          name: 'Qwen 3.8 MAX',
          isFree: true,
          contextLength: 1_000_000,
          inputModalities: ['text', 'image'],
          supportsStructuredOutput: true,
          promptPricePerMillion: 0,
          completionPricePerMillion: 0,
        },
        {
          id: 'anthropic/claude-fable-5.1',
          name: 'Claude Fable 5.1',
          isFree: false,
          contextLength: 1_000_000,
          inputModalities: ['text', 'image'],
          supportsStructuredOutput: true,
          promptPricePerMillion: 2,
          completionPricePerMillion: 2,
        },
        {
          id: 'openai/gpt-6-astra',
          name: 'GPT 6 Astra',
          isFree: false,
          contextLength: 1_000_000,
          inputModalities: ['text', 'image'],
          supportsStructuredOutput: true,
          promptPricePerMillion: 0.5,
          completionPricePerMillion: 0.5,
        },
      ],
    },
  };

  const maxPlan = buildAutoConfigPlan({
    tier: 'max',
    currentConfigs: DEFAULT_MODEL_CONFIGS,
    providers: providersWithOpenRouter,
    catalogs: openRouterOnlyCatalog,
  });

  const maxById = new Map(maxPlan.items.map((i) => [i.agentId, i]));
  assert.equal(maxById.get('scriptwriter')?.nextConfig.providerId, 'openrouter');
  assert.equal(maxById.get('scriptwriter')?.nextConfig.model, 'anthropic/claude-fable-5.1');
  assert.equal(maxById.get('researcher')?.nextConfig.useSearch, true);
  assert.notEqual(
    maxById.get('compliance')?.nextConfig.model,
    maxById.get('scriptwriter')?.nextConfig.model
  );

  const litePlan = buildAutoConfigPlan({
    tier: 'lite',
    currentConfigs: DEFAULT_MODEL_CONFIGS,
    providers: providersWithOpenRouter,
    catalogs: openRouterOnlyCatalog,
  });
  assert.ok(litePlan.items.every((i) => i.nextConfig.providerId === 'openrouter'));
  assert.ok(litePlan.items.every((i) => i.costClass === 'free'));
});

test('V-01: buildAutoConfigPlan memfilter model yang ditolak modelPolicy server dan memberi peringatan jika mengubah rekomendasi', () => {
  const openRouterOnlyRestricted: ProviderStatus[] = [
    ...MOCK_ONLY_PROVIDERS,
    {
      id: 'openrouter',
      name: 'OpenRouter',
      keyDetected: true,
      available: true,
      tested: false,
      statusNote: 'ok',
      capabilities: { jsonSchema: true, jsonObject: true, search: true, video: false, image: true },
      modelPolicy: {
        restricted: true,
        explicit: true,
        allowlist: ['meta-llama/llama-3.3-70b:free'],
        allowFreeModels: true,
      },
    },
  ];

  const restrictedPlan = buildAutoConfigPlan({
    tier: 'max',
    currentConfigs: DEFAULT_MODEL_CONFIGS,
    providers: openRouterOnlyRestricted,
    catalogs: { openrouter: MIXED_CATALOGS.openrouter },
  });

  // Model berbayar harus dilewati sehingga tidak satupun agent memilih model paid
  assert.ok(restrictedPlan.items.every((i) => i.costClass !== 'paid'));
  assert.ok(
    restrictedPlan.warnings.some((w) => w.includes('2 model berbayar dilewati karena pembatas server'))
  );

  // Kontrol negatif: saat restricted === false, model berbayar flagship kembali dipilih tanpa warning pembatas
  const unrestrictedProviders = openRouterOnlyRestricted.map((p) =>
    p.id === 'openrouter'
      ? {
          ...p,
          modelPolicy: {
            restricted: false,
            explicit: false,
            allowlist: [],
            allowFreeModels: true,
          },
        }
      : p
  );
  const unrestrictedPlan = buildAutoConfigPlan({
    tier: 'max',
    currentConfigs: DEFAULT_MODEL_CONFIGS,
    providers: unrestrictedProviders,
    catalogs: { openrouter: MIXED_CATALOGS.openrouter },
  });
  assert.equal(
    unrestrictedPlan.items.find((i) => i.agentId === 'scriptwriter')?.nextConfig.model,
    'anthropic/claude-4-opus'
  );
  assert.equal(
    unrestrictedPlan.warnings.some((w) => w.includes('pembatas server')),
    false
  );
});

test('V-02: AUTO_CONFIG_TIERS dan alasan rekomendasi bebas klaim mutu tak terukur serta memverifikasi konteks Gemini vs katalog', () => {
  const FORBIDDEN_CLAIMS = [
    'tertinggi',
    'terbaik',
    'presisi',
    'objektif',
    'akurasi',
    'terbukti',
    'flagship terbaik',
    'penalaran',
    'kualitas',
  ];

  const maxTier = AUTO_CONFIG_TIERS.find((t) => t.id === 'max');
  const balancedTier = AUTO_CONFIG_TIERS.find((t) => t.id === 'balanced');
  const liteTier = AUTO_CONFIG_TIERS.find((t) => t.id === 'lite');
  assert.ok(maxTier && balancedTier && liteTier);
  assert.equal(maxTier.subtitle, 'Kelas model terbesar berdasarkan nama & harga katalog');
  assert.equal(maxTier.subtitle.toLowerCase().includes('penalaran'), false);
  assert.equal(balancedTier.subtitle.toLowerCase().includes('kualitas'), false);
  assert.equal(liteTier.subtitle.toLowerCase().includes('kualitas'), false);

  for (const tierMeta of AUTO_CONFIG_TIERS) {
    const joined = `${tierMeta.title} ${tierMeta.subtitle} ${tierMeta.strategy}`.toLowerCase();
    for (const phrase of FORBIDDEN_CLAIMS) {
      assert.equal(joined.includes(phrase), false, `Tier "${tierMeta.id}" masih memuat "${phrase}"`);
    }
  }

  for (const tier of ['max', 'balanced', 'lite'] as const) {
    const plan = buildAutoConfigPlan({
      tier,
      currentConfigs: DEFAULT_MODEL_CONFIGS,
      providers: MIXED_PROVIDERS,
      catalogs: MIXED_CATALOGS,
    });
    const combinedPlanText = [plan.summary, ...plan.warnings].join(' ').toLowerCase();
    for (const phrase of FORBIDDEN_CLAIMS) {
      assert.equal(combinedPlanText.includes(phrase), false);
    }
    for (const item of plan.items) {
      const itemText = `${item.reason} ${item.capabilityNote ?? ''}`.toLowerCase();
      for (const phrase of FORBIDDEN_CLAIMS) {
        assert.equal(
          itemText.includes(phrase),
          false,
          `Agent ${item.agentId} tier ${tier} memuat "${phrase}": ${item.reason}`
        );
      }
      if (item.nextConfig.providerId === 'gemini') {
        assert.equal(item.contextVerified, false);
        assert.equal(item.contextLength, undefined);
      }
      if (
        item.nextConfig.providerId === 'openrouter' &&
        item.nextConfig.model === 'anthropic/claude-4-opus'
      ) {
        assert.equal(item.contextVerified, true);
        assert.equal(item.contextLength, 200_000);
      }
    }
  }
});

test('PENYATUAN: label tier Gratis/Seimbang/Pintar dan pratinjau preset memuat TTS+produksi', () => {
  assert.deepEqual(AUTO_CONFIG_TIERS.map((t) => t.title), ['Gratis', 'Seimbang', 'Pintar']);
  const current = DEFAULT_MODEL_CONFIGS.map((c) =>
    c.agentId === 'scriptwriter' ? { ...c, fallbackModels: ['cadangan-x'] } : c
  );
  const mockPlan = buildPresetConfigPlan({
    preset: 'all_mock',
    currentConfigs: current,
    currentTtsConfig: { providerId: 'elevenlabs', model: 'eleven_v4', voice: 'v1', format: 'mp3' },
  });
  assert.equal(mockPlan.title, 'Semua Mock (Simulasi)');
  assert.equal(mockPlan.items.length, 8);
  assert.ok(mockPlan.items.every((i) => i.nextConfig.providerId === 'mock'));
  assert.ok(mockPlan.extraChanges.some((e) => e.label.includes('TTS') && e.changed));
  assert.ok(mockPlan.extraChanges.some((e) => e.label.includes('Produksi') && e.changed));
  assert.equal(mockPlan.nextTtsConfig?.providerId, 'mock');
  assert.ok(mockPlan.nextProductionConfigs?.every((c) => c.providerId === 'mock'));
  assert.ok(mockPlan.warnings.some((w) => w.includes('cadangan')));

  const geminiPlan = buildPresetConfigPlan({ preset: 'all_gemini', currentConfigs: current });
  assert.equal(geminiPlan.title, 'Semua Gemini');
  assert.ok(geminiPlan.items.every((i) => i.nextConfig.providerId === 'gemini'));
  assert.ok(geminiPlan.warnings.some((w) => w.includes('Kepatuhan sama dengan Penulis')));
});
