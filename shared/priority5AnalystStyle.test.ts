import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMockAnalyst, buildMockOrchestratorForInput, buildMockComplianceForInput, FIXTURES } from '../server/providers/mockFixtures';
import { runAgent } from '../server/agentRunner';
import { buildSystemPrompt } from '../server/promptBuilder';
import { SAMPLE_PROFILE_FOR_TEST, analystIn } from './agentInputs';
import { AGENTS } from './agentRegistry';
import { analystOut, styleAnalystOut, type AnalystOutput } from './agentSchemas';
import {
  buildHouseThresholdsBrief,
  NICHE_VALIDATION_THRESHOLDS_CONFIG,
} from './nicheValidationConfig';
import { StyleProfileSchema, type AgentResult, type StyleProfile } from './schemas';
import { mergeProfiles } from '../src/style/mergeProfiles';
import { runPipeline, type PipelineContext } from '../src/agents/pipeline';
import { DEFAULT_KNOWLEDGE } from '../src/knowledge/blocks';
import { DEFAULT_MODEL_CONFIGS } from '../src/state/defaults';

const textAttr = (value: string) => ({
  value,
  confidence: 'high' as const,
  source: 'manual' as const,
  evidenceType: 'direct_visual' as const,
});

const dramaStyleProfile: StyleProfile = {
  id: 'gaya-drama-kafe',
  name: 'Drama Kafe Malam',
  referenceIds: ['ref-drama'],
  weights: { 'ref-drama': 1 },
  edited: false,
  attributes: {
    rhythm: {
      value: { pattern: 'Cut mengikuti giliran dialog', avgShotSec: 4, cutsPerMin: 15 },
      confidence: 'high',
      source: 'manual',
      evidenceType: 'direct_visual',
    },
    hookVisual: textAttr('Close-up layar chat menyala'),
    color: {
      value: { mood: 'Hangat malam', dominantColors: ['#1F1147', '#FFD166'] },
      confidence: 'high',
      source: 'manual',
      evidenceType: 'direct_visual',
    },
    onScreenText: textAttr('Teks konflik singkat di bawah'),
    subtitle: textAttr('Subtitle putih kontras'),
    assets: textAttr('Aktor drama di kafe kecil'),
    composition: textAttr('Dua aktor bergantian medium close-up'),
    transitions: textAttr('Cut bersih antar dialog'),
    audio: textAttr('Piano lembut rendah'),
    thumbnail: textAttr('Wajah aktor kaget + gelembung chat'),
    camera: textAttr('Medium close-up statis, dorong masuk perlahan saat pengakuan'),
    lighting: textAttr('Cahaya lampu kafe hangat dari samping, latar malam gelap'),
    costume: textAttr('Pakaian kasual harian polos tanpa logo'),
    keyframePromptTemplate: textAttr(
      'Vertikal 9:16, {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera medium close-up, cahaya lampu kafe hangat dari samping, tanpa tangan cacat, tanpa teks acak, wajah tidak berubah'
    ),
    imageToVideoPromptTemplate: textAttr(
      'Gerakan dari gambar kunci mengikuti dialog {aktor}, ekspresi {emosi} berubah, kamera dorong masuk perlahan, wajah/kostum/cahaya tetap, tanpa tangan cacat, tanpa teks acak, tanpa wajah berubah/morphing'
    ),
  },
};

test('Prioritas 5: brief ambang rumah dari config existing + hierarki Shorts', () => {
  const brief = buildHouseThresholdsBrief();
  assert.equal(brief.minApvPct, NICHE_VALIDATION_THRESHOLDS_CONFIG.minApvPct);
  assert.equal(brief.minApvPct, 30);
  assert.equal(brief.minRetentionEarlyPct, 60);
  assert.equal(brief.maxCompetitionScore, 90);
  assert.deepEqual(brief.metricHierarchy, [
    'retensi 3-5 detik pertama',
    'APV (persentase rata-rata ditonton)',
    'CTR',
  ]);
  assert.match(brief.competitionNote, /proxy dari data sendiri/);
  assert.match(brief.competitionNote, /bukan data kompetitor pasar/);
  assert.match(brief.competitionNote, /jangan mengarang skor kompetisi/);
  assert.equal(brief.minImpressionsPerVideo, 1000);
  assert.equal(brief.minSampleVideos, 3);

  // Ambang kosong jujur null, tidak dikarang angka pengganti.
  const empty = buildHouseThresholdsBrief({
    minApvPct: null,
    minRetentionEarlyPct: null,
    maxCompetitionScore: null,
  });
  assert.equal(empty.minApvPct, null);
  assert.match(empty.sourceNote, /belum dikonfigurasi/);
});

test('Prioritas 5: prompt Analis menyebut hierarki + ambang tersuntik, contoh drama', () => {
  const config = DEFAULT_MODEL_CONFIGS.find((c) => c.agentId === 'analyst')!;
  const prompt = buildSystemPrompt({
    agentId: 'analyst',
    schemaId: 'analyst',
    profile: SAMPLE_PROFILE_FOR_TEST,
    blocks: DEFAULT_KNOWLEDGE,
    config,
    targetPlatform: 'youtube_shorts',
  });
  assert.match(prompt, /retensi 3-5 detik pertama > APV \(persentase rata-rata ditonton\) > CTR/);
  assert.match(prompt, /retensi 3-5 detik pertama minimal 60%/);
  assert.match(prompt, /APV minimal 30%/);
  assert.match(prompt, /skor kompetisi maksimal 90 dihitung aplikasi dari data tercatat/);
  assert.match(prompt, /jangan mengarang skor kompetisi/);
  const joined = [...AGENTS.analyst.tasks, ...(AGENTS.analyst.examples ?? [])].join('\n');
  assert.match(joined, /BAGUS \(drama percintaan Shorts\)/);
  assert.match(joined, /BURUK \(drama percintaan Shorts\)/);
  assert.match(joined, /rekomendasi wajib terikat metrik dan ambang/);
});

test('Prioritas 5+4: ambang pilihan user masuk input Analis, brief dibangun ulang server, mock jujur', async () => {
  const config = {
    ...DEFAULT_MODEL_CONFIGS.find((c) => c.agentId === 'analyst')!,
    providerId: 'mock' as const,
    model: 'mock-sim-v1',
  };
  // Ambang adalah pilihan user di UI; teks brief kiriman klien tidak
  // dipercaya dan dibangun ulang server dari tiga angka tervalidasi.
  const fakeBrief = {
    ...buildHouseThresholdsBrief(),
    minApvPct: 1,
    minRetentionEarlyPct: 1,
    competitionNote: 'catatan palsu klien',
    sourceNote: 'sumber palsu klien',
  };
  assert.equal(
    analystIn.safeParse({
      targetPlatform: 'youtube_shorts',
      metricsText: 'Judul,APV\nEpisode A,20%',
      houseThresholds: fakeBrief,
    }).success,
    true
  );
  let capturedPrompt = '';
  const result = await runAgent(
    {
      agentId: 'analyst',
      mode: 'default',
      input: {
        targetPlatform: 'youtube_shorts',
        metricsText: 'Judul,APV\nEpisode A,20%',
        houseThresholds: fakeBrief,
      },
      profile: SAMPLE_PROFILE_FOR_TEST,
      knowledge: DEFAULT_KNOWLEDGE,
      config,
    },
    {
      providerOverride: {
        id: 'mock',
        name: 'mock-capture',
        capabilities: {
          jsonSchema: true,
          jsonObject: true,
          search: false,
          video: false,
          image: false,
        },
        isAvailable: () => true,
        isTested: () => true,
        statusNote: () => 'capture',
        generate: async (req) => {
          capturedPrompt = [req.system, ...req.messages.map((m) => m.content)].join('\n');
          return {
            json: buildMockAnalyst({
              metricsText: 'Judul,APV\nEpisode A,20%',
              targetPlatform: 'youtube_shorts',
              houseThresholds: fakeBrief,
            }),
            tokens: 10,
          };
        },
        testConnection: async () => ({ latencyMs: 1, message: 'ok' }),
      },
    }
  );
  // Angka pilihan user yang masuk; catatan palsu klien tidak ikut.
  assert.match(capturedPrompt, /"minRetentionEarlyPct": 1/);
  assert.match(capturedPrompt, /"minApvPct": 1/);
  assert.match(capturedPrompt, /"maxCompetitionScore": 90/);
  assert.doesNotMatch(capturedPrompt, /catatan palsu klien|sumber palsu klien/);
  assert.equal(result.isMock, true);
  const out = result.output as AnalystOutput;
  assert.equal(analystOut.safeParse(out).success, true);
  assert.match(out.diagnosis[0].finding, /\[SIMULASI MOCK\].*APV median 20%.*ambang rumah 1%/);
  assert.match(out.dataWarnings.join(' '), /belum cukup data/i);
  assert.match(out.dataWarnings.join(' '), /Retensi 3-5 detik pertama belum tercatat/);
  assert.equal(out.mainConclusion?.mainProblem, 'belum_cukup_data');
  assert.match(out.dataWarnings.join(' '), /skor kompetisi tidak dihitung di simulasi ini/);
  assert.match(out.testPlan[0].successMetric, /ambang rumah 1% \(minRetentionEarlyPct\)/);
});

test('Prioritas 5: atribut gaya terstruktur wajib di output Analis Gaya, profil lama tetap terbaca', () => {
  const parsed = styleAnalystOut.safeParse({
    suggestedName: 'Drama Kafe Malam',
    attributes: dramaStyleProfile.attributes,
  });
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.match(parsed.data.attributes.camera.value, /Medium close-up/);
    assert.match(parsed.data.attributes.lighting.value, /lampu kafe hangat/);
    assert.match(parsed.data.attributes.costume.value, /kasual harian/);
    assert.match(parsed.data.attributes.keyframePromptTemplate.value, /\{aktor\}.*\{kostum\}/);
    assert.match(parsed.data.attributes.imageToVideoPromptTemplate.value, /wajah\/kostum\/cahaya tetap/);
  }

  // Tanpa atribut terstruktur -> ditolak (Sutradara tidak mengarang jembatan).
  const { camera: _c, lighting: _l, costume: _k, keyframePromptTemplate: _kf, imageToVideoPromptTemplate: _iv, ...abstractOnly } =
    dramaStyleProfile.attributes;
  assert.equal(
    styleAnalystOut.safeParse({ suggestedName: 'Abstrak', attributes: abstractOnly }).success,
    false
  );

  // Profil lama tersimpan (tanpa atribut baru) tetap valid di skema profil.
  assert.equal(
    StyleProfileSchema.safeParse({ ...dramaStyleProfile, attributes: abstractOnly }).success,
    true
  );

  // Mock gaya berlabel simulasi dan memuat atribut terstruktur.
  const mock = styleAnalystOut.parse(FIXTURES.styleAnalyst);
  assert.match(mock.attributes.camera.value, /\[SIMULASI MOCK\]/);
  assert.match(mock.attributes.keyframePromptTemplate.value, /\[SIMULASI MOCK\].*\{aktor\}/);
  assert.equal(mock.attributes.camera.confidence, 'low');

  const joined = [...AGENTS.style_analyst.tasks, ...(AGENTS.style_analyst.examples ?? [])].join('\n');
  assert.match(joined, /BAGUS \(drama percintaan\)/);
  assert.match(joined, /belum teramati dari referensi/);
});

test('Prioritas 5: merge profil membawa atribut terstruktur, tidak mengarang untuk profil lama', () => {
  const legacy: StyleProfile = {
    ...dramaStyleProfile,
    id: 'gaya-lama',
    attributes: (() => {
      const { camera: _c, lighting: _l, costume: _k, keyframePromptTemplate: _kf, imageToVideoPromptTemplate: _iv, ...rest } =
        dramaStyleProfile.attributes;
      return rest;
    })(),
  };
  const merged = mergeProfiles([
    { profile: dramaStyleProfile, weight: 60 },
    { profile: legacy, weight: 40 },
  ]);
  assert.match(merged.attributes.camera?.value ?? '', /Medium close-up/);
  assert.match(merged.attributes.keyframePromptTemplate?.value ?? '', /\{aktor\}/);

  const mergedLegacy = mergeProfiles([{ profile: legacy, weight: 100 }]);
  assert.equal(mergedLegacy.attributes.camera, undefined);
  assert.equal(mergedLegacy.attributes.keyframePromptTemplate, undefined);
});

test('Prioritas 5: atribut gaya sampai input Sutradara lewat styleSummary existing', async () => {
  const captured = new Map<string, Record<string, unknown>>();
  const ctx: PipelineContext = {
    profile: SAMPLE_PROFILE_FOR_TEST,
    styleProfiles: [dramaStyleProfile],
    modelConfigs: DEFAULT_MODEL_CONFIGS,
    knowledge: DEFAULT_KNOWLEDGE,
    history: [],
    onRunUpdate: () => {},
    onHistorySave: () => {},
    runAgentFn: async (req) => {
      captured.set(req.agentId, req.input as Record<string, unknown>);
      const fixture = FIXTURES[req.agentId as keyof typeof FIXTURES];
      if (req.agentId === 'scriptwriter') {
        const hints = (req.input as { styleHints?: Record<string, unknown> }).styleHints;
        const script = structuredClone(fixture) as Record<string, unknown>;
        if (hints) {
          script.styleApplied = {
            ...hints,
            applicationNote: `Ritme ${String(hints.rhythmPattern ?? 'cepat')} dan hook ${String(hints.hookVisual ?? 'pembuka')} diterapkan.`,
          };
        }
        return {
          agentId: req.agentId,
          output: script,
          model: 'mock-sim-v1',
          providerId: 'mock',
          isMock: true,
          latencyMs: 5,
        } satisfies AgentResult;
      }
      const visualFixture = structuredClone(fixture) as Record<string, unknown>;
      if (req.agentId === 'visual') {
        const attrs = dramaStyleProfile.attributes;
        visualFixture.styleApplied = {
          camera: attrs.camera?.value,
          lighting: attrs.lighting?.value,
          costume: attrs.costume?.value,
          keyframePromptTemplate: attrs.keyframePromptTemplate?.value,
          imageToVideoPromptTemplate: attrs.imageToVideoPromptTemplate?.value,
          applicationNote:
            'Kamera medium close-up, cahaya lampu kafe hangat, kostum kasual, dan template gaya diterapkan pada shot.',
        };
        const styleText = [
          attrs.camera?.value,
          attrs.lighting?.value,
          attrs.costume?.value,
          attrs.keyframePromptTemplate?.value,
          attrs.imageToVideoPromptTemplate?.value,
        ].join('; ');
        visualFixture.shotList = (
          visualFixture.shotList as Array<Record<string, unknown>>
        ).map((shot) => ({ ...shot, visual: `${String(shot.visual)} ${styleText}` }));
      }
      const output =
        req.agentId === 'compliance'
          ? buildMockComplianceForInput(req.input as Record<string, unknown>)
          : req.agentId === 'orchestrator'
          ? buildMockOrchestratorForInput(req.input as Record<string, unknown>)
          : req.agentId === 'visual'
            ? visualFixture
            : fixture;
      return {
        agentId: req.agentId,
        output,
        model: 'mock-sim-v1',
        providerId: 'mock',
        isMock: true,
        latencyMs: 5,
      } satisfies AgentResult;
    },
  };
  const run = await runPipeline(
    {
      topic: 'Dia Bilang Cuma Teman',
      targetPlatform: 'youtube_shorts',
      includeResearch: false,
      styleProfileId: dramaStyleProfile.id,
    },
    ctx
  );
  assert.equal(run.status, 'completed');
  const visualInput = captured.get('visual')!;
  const summary = visualInput.styleSummary as Record<
    string,
    { value: string } | undefined
  >;
  assert.match(summary.camera?.value ?? '', /Medium close-up/);
  assert.match(summary.lighting?.value ?? '', /lampu kafe hangat/);
  assert.match(summary.costume?.value ?? '', /kasual harian/);
  assert.match(summary.keyframePromptTemplate?.value ?? '', /\{aktor\}.*9:16|9:16.*\{aktor\}/);
  assert.match(summary.imageToVideoPromptTemplate?.value ?? '', /gambar kunci/);

  // Prompt Sutradara menginstruksikan memakai template itu, bukan mengarang.
  const visualPrompt = buildSystemPrompt({
    agentId: 'visual',
    schemaId: 'visual',
    profile: SAMPLE_PROFILE_FOR_TEST,
    styleProfile: dramaStyleProfile,
    blocks: DEFAULT_KNOWLEDGE,
    config: DEFAULT_MODEL_CONFIGS.find((c) => c.agentId === 'visual')!,
    targetPlatform: 'youtube_shorts',
  });
  assert.match(visualPrompt, /keyframePromptTemplate/);
  assert.match(visualPrompt, /jangan mengarang jembatan gaya sendiri/);
  assert.match(visualPrompt, /Medium close-up statis/);
});
