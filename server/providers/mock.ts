import {
  buildMockActorScript,
  buildMockDramaNarrationScript,
  buildMockDramaScript,
  buildMockProductionPlan,
} from '../../shared/production';
import {
  buildMockActorResearch,
  buildMockDramaResearch,
  buildMockAnalyst,
  buildMockAudit,
  buildMockCompliance,
  buildMockOrchestrator,
  buildMockPackaging,
  buildMockStyleAnalyst,
  FIXTURES,
} from './mockFixtures';
import { ProviderCallError, type LLMProvider, type LLMRequest, type LLMResponse } from './types';

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      new ProviderCallError('timeout', 499, 'Permintaan dibatalkan.', false, {
        errorKind: 'local_timeout',
        errorName: 'AbortError',
      })
    );
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        new ProviderCallError('timeout', 499, 'Permintaan dibatalkan.', false, {
          errorKind: 'local_timeout',
          errorName: 'AbortError',
        })
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function detectSimulatedError(req: LLMRequest): string | null {
  const joined = req.messages.map((m) => m.content).join('\n');
  const match = joined.match(/\[MOCK_ERROR:(429|500|truncated|invalid_json|timeout)\]/i);
  return match ? match[1].toLowerCase() : null;
}

export const mockProvider: LLMProvider = {
  id: 'mock',
  name: 'Mock (Simulasi Lokal)',
  capabilities: {
    jsonSchema: true,
    jsonObject: true,
    search: false,
    video: false,
    image: false,
  },
  isAvailable: () => true,
  isTested: () => true,
  statusNote: () => 'Aktif tanpa biaya & tanpa kunci API. Hanya menghasilkan data simulasi.',

  async generate(req: LLMRequest, model: string): Promise<LLMResponse> {
    const start = Date.now();
    const latency = Math.min(180, Math.max(40, Math.floor(req.timeoutMs / 1000)));
    await sleep(latency, req.signal);

    const simError = detectSimulatedError(req);
    if (simError === '429') {
      throw new ProviderCallError(
        'provider_error',
        429,
        `[SIMULASI MOCK] Simulasi HTTP 429 terlalu banyak permintaan pada model ${model}.`,
        true
      );
    }
    if (simError === '500') {
      throw new ProviderCallError(
        'provider_error',
        502,
        `[SIMULASI MOCK] Simulasi error server 5xx pada model ${model}.`,
        true
      );
    }
    if (simError === 'timeout') {
      throw new ProviderCallError(
        'timeout',
        504,
        `[SIMULASI MOCK] Simulasi batas waktu habis (${req.timeoutMs} ms).`,
        false
      );
    }
    if (simError === 'truncated') {
      return {
        text: '{"incomplete": true',
        truncated: true,
        tokens: req.maxTokens,
      };
    }
    if (simError === 'invalid_json') {
      return {
        json: { invalidField: 'tidak sesuai skema' },
        tokens: 120,
      };
    }

    let fixture = structuredClone(FIXTURES[req.schemaId]) as Record<string, unknown>;
    // Tanpa mode eksplisit tidak menebak aktor = drama; default faceless.
    const mockContentMode =
      req.contentMode ?? req.dramaContext?.contentMode ?? 'faceless';
    // Periset/Packaging mock pada konteks drama: simulasi drama berlabel
    // (10 ide konflik/hook/cliffhanger; judul konflik + wajah aktor +
    // label episode), bukan fixture faceless generik menyamar drama.
    // Simulasi mengikuti mode eksplisit user, bukan keberadaan aktor:
    // drama -> formula percintaan; beraktor umum -> netral beraktor;
    // faceless -> fixture faceless walau ada aktor/kata kunci drama.
    if (req.schemaId === 'researcher' && req.dramaContext) {
      if (req.dramaContext.contentMode === 'drama_percintaan') {
        fixture = buildMockDramaResearch(req.dramaContext.actorNames) as Record<
          string,
          unknown
        >;
      } else if (req.dramaContext.contentMode === 'beraktor_umum') {
        fixture = buildMockActorResearch(req.dramaContext.actorNames) as Record<
          string,
          unknown
        >;
      }
    }
    // Packaging mock sadar konteks audit yang sama dengan gerbang model
    // asli (mode/topik/draft/analitik/revisi), berlabel simulasi.
    if (req.schemaId === 'packaging' && req.packagingContext) {
      fixture = buildMockPackaging(req.packagingContext) as Record<string, unknown>;
    }
    // Penulis mock dengan aktor: naskah drama simulasi dialog per aktor
    // (hook terucap, cliffhanger), bukan narasi edukasi satu suara.
    if (
      req.schemaId === 'scriptwriter' &&
      mockContentMode === 'drama_percintaan' &&
      req.scriptwriterActors &&
      req.scriptwriterActors.length > 0
    ) {
      fixture = buildMockDramaScript(req.scriptwriterActors) as unknown as Record<
        string,
        unknown
      >;
    } else if (
      req.schemaId === 'scriptwriter' &&
      mockContentMode === 'drama_percintaan'
    ) {
      // Drama tanpa aktor tetap drama (narasi ber-beat cliffhanger).
      fixture = buildMockDramaNarrationScript() as unknown as Record<
        string,
        unknown
      >;
    } else if (
      req.schemaId === 'scriptwriter' &&
      mockContentMode === 'beraktor_umum' &&
      req.scriptwriterActors &&
      req.scriptwriterActors.length > 0
    ) {
      fixture = buildMockActorScript(
        req.scriptwriterActors,
        req.dramaContext?.topic
      ) as unknown as Record<string, unknown>;
    } else if (req.schemaId === 'scriptwriter' && req.scriptwriterResearchBrief) {
      // Penulis mock faceless mencerminkan brief riset di buku klaim/CTA,
      // bukan menimpa hook sampai melanggar jenis/panjang hook.
      const brief = req.scriptwriterResearchBrief;
      if (brief.status === 'available' && brief.selectedIdea) {
        const angle = brief.selectedIdea.originalAngle?.trim();
        const evidence = brief.selectedIdea.evidence?.trim();
        const pillarSeries = [
          brief.contentPillars?.[0]?.name,
          brief.series?.[0]?.name,
        ]
          .filter(Boolean)
          .join(' · ');
        const evidenceInsufficient =
          !evidence || /bukti belum cukup|perlu verifikasi|belum terverifikasi/i.test(evidence);
        if (!evidenceInsufficient) {
          const claim = `[SIMULASI MOCK] ${evidence.slice(0, 180)}`;
          fixture.factualClaims = [
            {
              claim,
              basis: 'research',
              evidenceRef: `[SIMULASI MOCK] ${[evidence, angle].filter(Boolean).join(' | ').slice(0, 500)}`,
              sectionIndex: 1,
            },
          ];
          fixture.cta = `${claim}${pillarSeries ? ` Pilar/seri riset: ${pillarSeries.slice(0, 120)}` : ''}`;
        } else {
          fixture.cta = `[SIMULASI MOCK] Sudut riset: ${(angle ?? 'belum tersedia').slice(0, 160)}${pillarSeries ? ` Pilar/seri riset: ${pillarSeries.slice(0, 120)}` : ''} Bukti belum cukup, perlu verifikasi.`;
        }
      } else if (brief.status !== 'available') {
        fixture.cta =
          '[SIMULASI MOCK] Catatan: riset tidak tersedia/dilewati pada run ini; naskah simulasi ini tanpa dasar bukti riset, perlu verifikasi.';
      }
    }
    if (req.schemaId === 'scriptwriter') {
      const hints = req.scriptwriterStyleHints;
      if (
        hints &&
        (hints.rhythmPattern?.trim() ||
          hints.hookVisual?.trim() ||
          hints.avgShotSec != null ||
          hints.cutsPerMin != null)
      ) {
        fixture.styleApplied = {
          ...(hints.rhythmPattern ? { rhythmPattern: hints.rhythmPattern } : {}),
          ...(hints.avgShotSec !== undefined ? { avgShotSec: hints.avgShotSec } : {}),
          ...(hints.cutsPerMin !== undefined ? { cutsPerMin: hints.cutsPerMin } : {}),
          ...(hints.hookVisual ? { hookVisual: hints.hookVisual } : {}),
          applicationNote: `[SIMULASI MOCK] Ritme ${hints.rhythmPattern ?? 'potongan'} dan gaya hook ${hints.hookVisual ?? 'pembuka'} diterapkan pada pacing section simulasi ini.`,
        };
      }
      const memory = req.scriptwriterEpisodeMemory;
      if (memory) {
        const previous = memory.previousCliffhanger || memory.previousEnding;
        fixture.episodeMemoryReference = {
          previousCliffhangerQuote: previous.slice(0, 500),
          continuityNote:
            '[SIMULASI MOCK] Cliffhanger episode sebelumnya dilanjutkan langsung pada konflik yang sama.',
        };
        const keywords = [
          ...new Set(
            previous
              .toLowerCase()
              .replace(/\[(?:simulasi mock|input contoh tes)\]/gi, ' ')
              .replace(/[^\p{L}\p{N}\s]/gu, ' ')
              .split(/\s+/)
              .filter((word) => word.length >= 4)
          ),
        ].slice(0, 4);
        const script = fixture.script as Array<Record<string, unknown>> | undefined;
        const second = script?.[1];
        if (second && keywords.length > 0) {
          const continuity = `[SIMULASI MOCK] Soal ${keywords.join(' ')} itu belum selesai, kita lanjutkan sekarang.`;
          const dialogue = second.dialogue as Array<Record<string, unknown>> | undefined;
          if (dialogue?.length) {
            dialogue[0] = { ...dialogue[0], text: continuity };
            second.narration = dialogue.map((line) => String(line.text)).join(' ');
          } else {
            second.narration = continuity;
          }
        }
      }
      const revisionIssues = (req.scriptwriterRevisionFeedback?.issues ?? []).filter(
        (issue) => !issue.relatedAgent || issue.relatedAgent === 'scriptwriter'
      );
      if (revisionIssues.length > 0) {
        fixture.revisionApplied = {
          addressedIssues: revisionIssues.map((issue) => issue.problem),
          changes: revisionIssues.map(
            (issue) => `[SIMULASI MOCK] Perbaikan diterapkan: ${issue.fix}`
          ),
        };
        fixture.cta = `${String(fixture.cta ?? '')} [SIMULASI MOCK] Perbaikan revisi: ${revisionIssues
          .map((issue) => `${issue.problem} ${issue.fix}`)
          .join(' ')
          .slice(0, 300)}`;
      }
    }
    // Kepatuhan mock sadar konteks paket: bukti reviewedParts/checks/klaim
    // mengutip input simulasi, bukan pass generik. Run mock tetap blocked
    // lewat Orkestrator mock.
    if (req.schemaId === 'compliance' && req.complianceContext) {
      fixture = buildMockCompliance(req.complianceContext) as Record<string, unknown>;
    }
    if (req.schemaId === 'audit' && req.auditVideos) {
      fixture = buildMockAudit(req.auditVideos) as Record<string, unknown>;
    }
    // Orkestrator mock sadar konteks paket + checklist asli; penghambat
    // simulasi membuat run mock tetap blocked jujur.
    // Analis mock sadar konteks data tempelan + ambang rumah yang sama
    // dengan gerbang model asli, berlabel simulasi.
    if (req.schemaId === 'analyst' && req.analystContext) {
      fixture = buildMockAnalyst(req.analystContext) as Record<string, unknown>;
    }
    // Analis Gaya mock sadar konteks bukti referensi; link tanpa bukti
    // menghasilkan belum teramati, bukan deskripsi gaya karangan.
    if (req.schemaId === 'styleAnalyst' && req.styleAnalystContext) {
      fixture = buildMockStyleAnalyst(req.styleAnalystContext) as Record<
        string,
        unknown
      >;
    }
    if (req.schemaId === 'orchestrator' && req.orchestratorContext) {
      fixture = buildMockOrchestrator(req.orchestratorContext) as Record<string, unknown>;
    }
    // Visual mock menyelaraskan shot list dengan naskah input (jumlah +
    // durasi per section), sama seperti gerbang model asli.
    if (req.schemaId === 'visual' && req.visualScript?.script.length) {
      const baseShots = (fixture.shotList as Array<Record<string, unknown>>) ?? [];
      fixture.shotList = req.visualScript.script.map((section, index) => {
        const base = baseShots[index % Math.max(1, baseShots.length)] ?? {};
        const baseVisual = String(base.visual ?? '[SIMULASI MOCK] Adegan mengikuti naskah');
        const baseSource = String(
          base.assetSource ?? 'Aset visual dibuat sendiri, orisinal'
        );
        return {
          no: index + 1,
          visual:
            `${baseVisual} Mengikuti section ${section.section}: ${section.narration}`.slice(0, 2000),
          assetSource:
            index < baseShots.length
              ? baseSource
              : `${baseSource} untuk shot ${index + 1}`,
          durationSec: section.durationSec,
        };
      });
    }
    // Visual mock mencerminkan gaya terstruktur + revisi visual yang
    // masuk, sama seperti gerbang model asli (bukan lolos label simulasi).
    if (req.schemaId === 'visual') {
      const styleValue = (raw: unknown): string | undefined => {
        if (typeof raw === 'string') return raw.trim() || undefined;
        if (raw && typeof raw === 'object' && 'value' in raw) {
          const value = (raw as { value?: unknown }).value;
          if (typeof value === 'string') return value.trim() || undefined;
        }
        return undefined;
      };
      const summary = req.visualStyleSummary ?? {};
      const style = {
        camera: styleValue(summary.camera),
        lighting: styleValue(summary.lighting),
        costume: styleValue(summary.costume),
        keyframePromptTemplate: styleValue(summary.keyframePromptTemplate),
        imageToVideoPromptTemplate: styleValue(summary.imageToVideoPromptTemplate),
      };
      const activeStyle = Object.fromEntries(
        Object.entries(style).filter(
          ([, value]) => value && !/belum teramati|not observed|tidak teramati/i.test(value)
        )
      ) as Record<string, string>;
      if (Object.keys(activeStyle).length > 0) {
        fixture.styleApplied = {
          ...activeStyle,
          applicationNote:
            '[SIMULASI MOCK] Atribut kamera, cahaya, kostum, dan template gaya diterapkan pada shot simulasi ini.',
        };
        const fillTemplate = (template: string) =>
          template
            .replace(/\{aktor\}/gi, 'aktor terpilih')
            .replace(/\{kostum\}/gi, activeStyle.costume ?? 'kostum aktor')
            .replace(/\{emosi\}/gi, 'emosi adegan')
            .replace(/\{aksi\}/gi, 'aksi shot')
            .replace(/\{lokasi\}/gi, 'lokasi shot');
        const styleSuffix = [
          activeStyle.camera ? `Kamera gaya: ${activeStyle.camera}` : '',
          activeStyle.lighting ? `Cahaya gaya: ${activeStyle.lighting}` : '',
          activeStyle.costume ? `Kostum gaya: ${activeStyle.costume}` : '',
          activeStyle.keyframePromptTemplate
            ? `Template gambar kunci gaya: ${fillTemplate(activeStyle.keyframePromptTemplate)}`
            : '',
          activeStyle.imageToVideoPromptTemplate
            ? `Template image-to-video gaya: ${fillTemplate(activeStyle.imageToVideoPromptTemplate)}`
            : '',
        ]
          .filter(Boolean)
          .join('; ');
        const shotList = fixture.shotList as Array<Record<string, unknown>> | undefined;
        shotList?.forEach((shot) => {
          shot.visual = `${String(shot.visual)} ${styleSuffix}`.slice(0, 2000);
        });
        const editingGuide = fixture.editingGuide as string[] | undefined;
        editingGuide?.push(`[SIMULASI MOCK] Gaya terstruktur diterapkan: ${styleSuffix}`.slice(0, 2000));
      }
      const revisionIssues = (req.visualRevisionFeedback?.issues ?? []).filter(
        (issue) => !issue.relatedAgent || issue.relatedAgent === 'visual'
      );
      if (revisionIssues.length > 0) {
        fixture.revisionApplied = {
          addressedIssues: revisionIssues.map((issue) => issue.problem),
          changes: revisionIssues.map(
            (issue) => `[SIMULASI MOCK] Perbaikan visual diterapkan: ${issue.fix}`
          ),
        };
        const shotList = fixture.shotList as Array<Record<string, unknown>> | undefined;
        if (shotList?.[0]) {
          shotList[0].visual =
            `${String(shotList[0].visual)} Perbaikan revisi: ${revisionIssues
              .map((issue) => `${issue.problem} ${issue.fix}`)
              .join(' ')}`.slice(0, 2000);
        }
        const editingGuide = fixture.editingGuide as string[] | undefined;
        editingGuide?.push(
          `[SIMULASI MOCK] Revisi visual: ${revisionIssues
            .map((issue) => `${issue.problem} ${issue.fix}`)
            .join(' ')}`.slice(0, 2000)
        );
      }
    }
    // Visual mock dengan aktor wajib menghasilkan productionPlan simulasi
    // berlabel (aktor sama persis dengan input), bukan shotList saja.
    if (
      req.schemaId === 'visual' &&
      req.visualActorProfiles &&
      req.visualActorProfiles.length > 0
    ) {
      fixture.productionPlan = buildMockProductionPlan(
        req.visualActorProfiles,
        {
          script: req.visualScript,
          shotList: Array.isArray(fixture.shotList)
            ? (fixture.shotList as Array<{ visual: string; assetSource?: string; durationSec?: number }>)
            : undefined,
        },
        { targetPlatform: req.targetPlatform }
      );
      const applied = fixture.styleApplied as Record<string, string> | undefined;
      const plan = fixture.productionPlan as
        | { shots: Array<Record<string, unknown>> }
        | undefined;
      if (applied && plan) {
        const fillTemplate = (template: string) =>
          template
            .replace(/\{aktor\}/gi, 'aktor terpilih')
            .replace(/\{kostum\}/gi, applied.costume ?? 'kostum aktor')
            .replace(/\{emosi\}/gi, 'emosi adegan')
            .replace(/\{aksi\}/gi, 'aksi shot')
            .replace(/\{lokasi\}/gi, 'lokasi shot');
        plan.shots.forEach((shot) => {
          if (applied.camera) shot.camera = `${String(shot.camera)}; ${applied.camera}`;
          shot.keyframePrompt = `${String(shot.keyframePrompt)} ${[
            applied.lighting ? `Cahaya gaya: ${applied.lighting}` : '',
            applied.costume ? `Kostum gaya: ${applied.costume}` : '',
            applied.keyframePromptTemplate
              ? `Template gaya: ${fillTemplate(applied.keyframePromptTemplate)}`
              : '',
          ]
            .filter(Boolean)
            .join('; ')}`.slice(0, 2000);
          shot.imageToVideoPrompt = `${String(shot.imageToVideoPrompt)} ${
            applied.imageToVideoPromptTemplate
              ? `Template gaya: ${fillTemplate(applied.imageToVideoPromptTemplate)}`
              : ''
          }`.slice(0, 2000);
        });
      }
      const revisionIssues = (req.visualRevisionFeedback?.issues ?? []).filter(
        (issue) => !issue.relatedAgent || issue.relatedAgent === 'visual'
      );
      if (revisionIssues.length > 0 && plan?.shots[0]) {
        plan.shots[0].action =
          `${String(plan.shots[0].action)} Perbaikan revisi: ${revisionIssues
            .map((issue) => `${issue.problem} ${issue.fix}`)
            .join(' ')}`.slice(0, 1000);
      }
    }
    const elapsed = Date.now() - start;

    return {
      json: fixture,
      sources: [],
      tokens: 320 + (elapsed % 80),
      truncated: false,
    };
  },

  async testConnection(model: string): Promise<{ latencyMs: number; message: string }> {
    const start = Date.now();
    await sleep(50);
    return {
      latencyMs: Date.now() - start,
      message: `[SIMULASI MOCK] Koneksi simulasi ke ${model} berhasil (bukan panggilan API nyata).`,
    };
  },
};
