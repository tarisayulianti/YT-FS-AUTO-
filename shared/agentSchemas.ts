import { z } from 'zod';
import {
  ComplianceChecksSchema,
  ComplianceClaimReviewSchema,
  ComplianceOpeningSimilaritySchema,
  ComplianceReviewedPartsSchema,
  ComplianceSensitiveNicheCheckSchema,
  ConfidenceLevelSchema,
  IssueSeveritySchema,
  RevisableAgentIdSchema,
  ColorValueSchema,
  createStyleAttributeSchema,
  RhythmValueSchema,
  SimilarityRiskSchema,
  StyleAttributesSchema,
  StyleEvidenceTypeSchema,
  VerdictTypeSchema,
  type ComplianceChecks,
} from './schemas';
import {
  DialogueLineSchema,
  normalizeDialogueText,
  StrictProductionPlanSchema,
  validateProductionPlanDialogue,
  validateProductionPlanForActors,
  validateProductionPlanPacing,
  validateProductionPlanPrompts,
  type ActorProfile,
  type DialogueLine,
} from './production';
import type { ContentMode } from './contentMode';
import {
  buildHouseThresholdsBrief,
  type HouseThresholdsBrief,
} from './nicheValidationConfig';
import {
  isDramaContext,
  meaningfulResearchText,
  ResearcherOutputSchema,
  type DramaContextFacts,
  type ResearchResult,
} from './researchContext';

export const SCHEMA_IDS = [
  'orchestrator',
  'researcher',
  'scriptwriter',
  'visual',
  'packaging',
  'compliance',
  'audit',
  'analyst',
  'styleAnalyst',
] as const;

export type SchemaId = (typeof SCHEMA_IDS)[number];

/**
 * Daftar cek akhir untuk user. Orkestrator menilai paket sebelum render:
 * ready berarti siap render, bukan sudah siap upload; upload manual baru
 * siap setelah render dan QC selesai di Rakit Video. Opsional di skema
 * simpan agar output lama terbaca; gerbang kontekstual mewajibkannya.
 */
export const OrchestratorUserChecklistSchema = z.object({
  readyToRender: z
    .boolean()
    .describe('True hanya bila decision ready dan paket siap dirender.'),
  readyForManualUpload: z
    .boolean()
    .describe(
      'Selalu false pada tahap Orkestrator karena render/QC belum selesai; upload manual dilakukan user setelah render.'
    ),
  reason: z
    .string()
    .trim()
    .min(20)
    .max(1000)
    .describe(
      'Alasan sederhana status siap render / belum siap, menyebut langkah berikutnya atau penghambatnya.'
    ),
});
export type OrchestratorUserChecklist = z.infer<
  typeof OrchestratorUserChecklistSchema
>;

export const orchestratorOut = z
  .object({
    finalSummary: z
      .string()
      .describe(
        'Ringkasan akhir bermakna yang menyebut topik, hook naskah, judul utama packaging, dan langkah berikutnya; bukan ringkasan generik dan bukan perintah mengatur ulang pipeline.'
      ),
    consistencyNotes: z
      .array(z.string())
      .describe(
        'Catatan keselarasan yang masing-masing menyentuh isi naskah, visual, dan packaging nyata; tidak kosong, generik, atau duplikat.'
      ),
    decision: z.enum(['ready', 'blocked']).optional(),
    blockers: z.array(z.string()).optional(),
    userChecklist: OrchestratorUserChecklistSchema.optional(),
  })
  .superRefine((val, ctx) => {
    const blockers = (val.blockers ?? []).filter((b) => b.trim().length > 0);
    if (val.decision === 'ready' && blockers.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Decision ready wajib blockers kosong; ada penghambat berarti blocked.',
        path: ['blockers'],
      });
    }
    if (val.decision === 'blocked' && blockers.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Decision blocked wajib menyebut minimal satu penghambat konkret di blockers.',
        path: ['blockers'],
      });
    }
    if (val.userChecklist && val.decision === 'ready') {
      if (!val.userChecklist.readyToRender || val.userChecklist.readyForManualUpload) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'userChecklist decision ready wajib readyToRender true dan readyForManualUpload false (upload manual setelah render/QC).',
          path: ['userChecklist'],
        });
      }
    }
    if (val.userChecklist && val.decision === 'blocked') {
      if (val.userChecklist.readyToRender || val.userChecklist.readyForManualUpload) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'userChecklist decision blocked wajib readyToRender dan readyForManualUpload false.',
          path: ['userChecklist'],
        });
      }
    }
  });
export type OrchestratorOutput = z.infer<typeof orchestratorOut>;

/** Hook Shorts/TikTok wajib 3-5 detik pertama (selaras prompt Penulis & Shorts QA). */
export const SHORT_FORM_HOOK_MIN_SEC = 3;
export const SHORT_FORM_HOOK_MAX_SEC = 5;
/** Plafon skema generik (tanpa konteks platform); long-form memakai plafon ini. */
export const LONG_FORM_HOOK_MAX_SEC = 30;
/** Section sesudah hook Shorts/TikTok maks ±7 detik di semua mode. */
export const SHORT_FORM_SECTION_MAX_SEC = 7;
/** Plafon section long-form agar satu section tidak menelan seluruh video. */
export const LONG_FORM_SECTION_MAX_SEC = 120;

export function isShortFormPlatform(platform: string | null | undefined): boolean {
  return platform === 'youtube_shorts' || platform === 'tiktok';
}

export function hookMaxSecForPlatform(platform: string | null | undefined): number {
  return isShortFormPlatform(platform) ? SHORT_FORM_HOOK_MAX_SEC : LONG_FORM_HOOK_MAX_SEC;
}

/** Target total Shorts/TikTok ±45 detik; rentang keras wajar 30-60 detik. */
export const SHORT_FORM_TARGET_DURATION_SEC = 45;
export const SHORT_FORM_MIN_TOTAL_SEC = 30;
export const SHORT_FORM_MAX_TOTAL_SEC = 60;
/** Plafon long-form tanpa target profil yang terbaca (30 menit). */
export const LONG_FORM_MAX_TOTAL_SEC = 1800;

export interface TargetDurationRange {
  minSec: number;
  maxSec: number;
}

/** Baca target durasi profil ("30-60 detik", "5-10 menit", "10+ menit"). */
export function parseTargetDurationRange(
  targetDuration: string | null | undefined
): TargetDurationRange | null {
  const text = (targetDuration ?? '').trim().toLowerCase().replace(',', '.');
  if (!text) return null;
  const unitSec = /menit|minute|\bmin\b/.test(text) ? 60 : 1;
  const numbers = [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]) * unitSec);
  if (numbers.length === 0) return null;
  if (/bawah|kurang dari|maksimal|maks\b|<=?/.test(text)) {
    return { minSec: 0, maxSec: numbers[0] };
  }
  if (/\+|lebih|minimal|min\b|>=?/.test(text) && numbers.length === 1) {
    return { minSec: numbers[0], maxSec: LONG_FORM_MAX_TOTAL_SEC };
  }
  if (numbers.length >= 2) {
    return { minSec: Math.min(numbers[0], numbers[1]), maxSec: Math.max(numbers[0], numbers[1]) };
  }
  return { minSec: numbers[0], maxSec: numbers[0] };
}

function scriptTotalSec(
  script: readonly { durationSec: number }[] | null | undefined
): number {
  return (script ?? []).reduce((sum, section) => sum + section.durationSec, 0);
}

/** Pelanggaran total durasi naskah menurut platform + target profil. */
export function scriptTotalDurationViolation(
  script: readonly { durationSec: number }[] | null | undefined,
  platform: string | null | undefined,
  targetDuration?: string | null
): string | null {
  const total = scriptTotalSec(script);
  if (isShortFormPlatform(platform)) {
    if (total < SHORT_FORM_MIN_TOTAL_SEC || total > SHORT_FORM_MAX_TOTAL_SEC) {
      return `Total durasi naskah ${total} detik di luar rentang ${SHORT_FORM_MIN_TOTAL_SEC}-${SHORT_FORM_MAX_TOTAL_SEC} detik untuk target Shorts/TikTok (target ±${SHORT_FORM_TARGET_DURATION_SEC} detik).`;
    }
    return null;
  }
  if (platform !== 'youtube_long') return null;
  const range = parseTargetDurationRange(targetDuration);
  // Target pendek pada profil tidak mengunci long-form yang dipilih user;
  // target long-form terbaca menjadi plafon kerasnya.
  const maxSec =
    range && range.maxSec > SHORT_FORM_MAX_TOTAL_SEC
      ? range.maxSec
      : LONG_FORM_MAX_TOTAL_SEC;
  if (total > maxSec) {
    return `Total durasi naskah long-form ${total} detik melebihi batas ${maxSec} detik${
      range && range.maxSec > SHORT_FORM_MAX_TOTAL_SEC
        ? ` dari target profil "${targetDuration}"`
        : ''
    }.`;
  }
  return null;
}

/**
 * Peringatan (bukan penolakan) total di luar target ideal: Shorts di luar
 * 40-50 detik, long-form di bawah target profil terbaca.
 */
export function scriptDurationWarning(
  script: readonly { durationSec: number }[] | null | undefined,
  platform: string | null | undefined,
  targetDuration?: string | null
): string | null {
  const total = scriptTotalSec(script);
  if (!script || script.length === 0) return null;
  if (isShortFormPlatform(platform)) {
    if (total >= SHORT_FORM_MIN_TOTAL_SEC && total <= SHORT_FORM_MAX_TOTAL_SEC && (total < 40 || total > 50)) {
      return `Total durasi ${total} detik masih dalam rentang 30-60 detik, tetapi di luar target ±45 detik (40-50 detik).`;
    }
    return null;
  }
  if (platform === 'youtube_long') {
    const range = parseTargetDurationRange(targetDuration);
    if (range && range.minSec > SHORT_FORM_MAX_TOTAL_SEC && total < range.minSec) {
      return `Total durasi long-form ${total} detik di bawah target profil "${targetDuration}" (minimal ${range.minSec} detik).`;
    }
    if (!range && total <= SHORT_FORM_MAX_TOTAL_SEC) {
      return `Total durasi ${total} detik sangat pendek untuk long-form; periksa target durasi profil.`;
    }
  }
  return null;
}

export function scriptHookViolation(
  script: readonly { durationSec: number }[] | null | undefined,
  platform: string | null | undefined
): string | null {
  const first = script?.[0]?.durationSec ?? 0;
  if (isShortFormPlatform(platform)) {
    if (first >= SHORT_FORM_HOOK_MIN_SEC && first <= SHORT_FORM_HOOK_MAX_SEC) return null;
    return `Durasi section pertama (hook) ${first}s wajib ${SHORT_FORM_HOOK_MIN_SEC}-${SHORT_FORM_HOOK_MAX_SEC} detik untuk target Shorts/TikTok.`;
  }
  const max = hookMaxSecForPlatform(platform);
  if (first <= max) return null;
  return `Durasi section pertama (hook) ${first}s melebihi batas ${max} detik untuk target long-form.`;
}

/** Pelanggaran durasi per section sesudah hook menurut platform. */
export function scriptSectionDurationViolation(
  script: readonly { durationSec: number }[] | null | undefined,
  platform: string | null | undefined
): string | null {
  if (!platform || !script) return null;
  const maxSec = isShortFormPlatform(platform)
    ? SHORT_FORM_SECTION_MAX_SEC
    : LONG_FORM_SECTION_MAX_SEC;
  for (const [index, section] of script.entries()) {
    if (index === 0) continue;
    if (section.durationSec > maxSec) {
      return `Durasi section ${index + 1} ${section.durationSec} detik melebihi batas ${maxSec} detik per section untuk target ${
        isShortFormPlatform(platform) ? 'Shorts/TikTok' : 'long-form'
      }.`;
    }
  }
  return null;
}

/**
 * Output BARU Periset: skema ketat di shared/researchContext.ts (tepat
 * 10 ide, bukti/sudut orisinal wajib, formula drama wajib pada mode
 * drama). Tipe ResearcherOutput tetap bentuk simpan toleran agar hasil
 * riset lama (5-10 ide faceless) tetap terbaca di UI/riwayat/input.
 */
export const researcherOut = ResearcherOutputSchema;
export type ResearcherOutput = ResearchResult;

/** Beat drama per section: hook -> eskalasi -> cliffhanger. */
export const ScriptBeatSchema = z.enum(['hook', 'escalation', 'cliffhanger']);
export type ScriptBeat = z.infer<typeof ScriptBeatSchema>;
export type ScriptDialogueLine = DialogueLine;

/** Jenis hook terstruktur: pertanyaan, kontras/kejutan, janji hasil. */
export const ScriptHookTypeSchema = z.enum(['question', 'contrast', 'promise']);
export type ScriptHookType = z.infer<typeof ScriptHookTypeSchema>;

/**
 * Buku klaim faktual Penulis. Ini deklarasi terstruktur yang digerbang
 * terhadap riset yang tersedia; kebenaran klaim tetap dinilai Kepatuhan,
 * bukan diklaim terbukti oleh gerbang mesin ini.
 */
export const ScriptFactualClaimSchema = z.object({
  claim: z.string().trim().min(1).max(1000),
  basis: z.enum(['research', 'needs_verification', 'fiction']),
  evidenceRef: z.string().trim().min(1).max(2000).optional(),
  sectionIndex: z.number().int().min(0).max(200).optional(),
});
export type ScriptFactualClaim = z.infer<typeof ScriptFactualClaimSchema>;

export const ScriptStyleAppliedSchema = z.object({
  rhythmPattern: z.string().trim().min(1).max(2000).optional(),
  avgShotSec: z.number().positive().max(600).nullable().optional(),
  cutsPerMin: z.number().positive().max(600).nullable().optional(),
  hookVisual: z.string().trim().min(1).max(2000).optional(),
  applicationNote: z.string().trim().min(1).max(2000),
});
export type ScriptStyleApplied = z.infer<typeof ScriptStyleAppliedSchema>;

export const ScriptRevisionAppliedSchema = z.object({
  addressedIssues: z.array(z.string().trim().min(1).max(4000)).min(1).max(20),
  changes: z.array(z.string().trim().min(1).max(2000)).min(1).max(20),
});
export type ScriptRevisionApplied = z.infer<typeof ScriptRevisionAppliedSchema>;

export const ScriptEpisodeMemoryReferenceSchema = z.object({
  previousCliffhangerQuote: z.string().trim().min(1).max(1000),
  continuityNote: z.string().trim().min(1).max(2000),
});
export type ScriptEpisodeMemoryReference = z.infer<
  typeof ScriptEpisodeMemoryReferenceSchema
>;

/**
 * Output Penulis. Jalur faceless lama: `narration` satu suara, tanpa
 * dialogue/beat. Jalur drama beraktor: tiap section wajib `beat` +
 * `dialogue` per aktor (ditegakkan scriptDramaViolation dengan konteks
 * aktor input), dan `narration` adalah gabungan dialog persis agar
 * TTS/EDL/Sutradara memakai kalimat yang sama dengan yang diucapkan.
 */
export const scriptwriterOut = z
  .object({
    hooks: z.array(z.string()).length(3),
    /**
     * Jenis tiap hook sejajar `hooks`. Opsional di skema simpan agar
     * naskah lama terbaca; gerbang output baru mewajibkan tiga jenis
     * berbeda (question/contrast/promise) yang cocok penandanya.
     */
    hookTypes: z.array(ScriptHookTypeSchema).length(3).optional(),
    script: z.array(
      z.object({
        section: z.string(),
        beat: ScriptBeatSchema.optional(),
        durationSec: z.number().min(1),
        narration: z.string(),
        onScreenText: z.string(),
        dialogue: z.array(DialogueLineSchema).min(1).max(6).optional(),
      })
    ),
    cta: z.string(),
    estimatedDurationSec: z.number().min(1),
    /** Buku klaim; opsional di simpan lama, wajib di gerbang output baru. */
    factualClaims: z.array(ScriptFactualClaimSchema).max(20).optional(),
    /** Gema atribut gaya terstruktur yang benar-benar diterapkan. */
    styleApplied: ScriptStyleAppliedSchema.optional(),
    /** Issue revisi yang ditangani + perubahan konkretnya. */
    revisionApplied: ScriptRevisionAppliedSchema.optional(),
    /** Kutipan cliffhanger/akhir episode lalu yang dilanjutkan. */
    episodeMemoryReference: ScriptEpisodeMemoryReferenceSchema.optional(),
  })
  .superRefine((data, ctx) => {
    const firstSecDuration = data.script[0]?.durationSec ?? 0;
    if (firstSecDuration > LONG_FORM_HOOK_MAX_SEC) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Hook naskah wajib tercakup dalam ${LONG_FORM_HOOK_MAX_SEC} detik pertama (plafon skema generik; target Shorts/TikTok dibatasi ${SHORT_FORM_HOOK_MAX_SEC} detik oleh pipeline).`,
        path: ['script', 0, 'durationSec'],
      });
    }
    const totalDuration = data.script.reduce((sum, section) => sum + section.durationSec, 0);
    if (Math.abs(totalDuration - data.estimatedDurationSec) > 0.5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'estimatedDurationSec wajib sama dengan jumlah durationSec semua section.',
        path: ['estimatedDurationSec'],
      });
    }
    data.script.forEach((section, index) => {
      const words = section.narration.trim().split(/\s+/).filter(Boolean).length;
      if (words > Math.ceil(section.durationSec * 2.8)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Narasi terlalu padat untuk durasi section (maksimal sekitar 2,8 kata per detik).',
          path: ['script', index, 'narration'],
        });
      }
      if (section.onScreenText.length > 48) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'onScreenText maksimal 48 karakter agar terbaca.',
          path: ['script', index, 'onScreenText'],
        });
      }
    });
    // Struktur beat (drama): bila satu section memakai beat, semuanya
    // wajib lengkap berurutan hook -> eskalasi -> cliffhanger. Dialogue
    // terpisah dari beat: drama tanpa aktor boleh narasi ber-beat, dan
    // beraktor umum boleh dialog tanpa beat/cliffhanger percintaan.
    const beatShaped = data.script.some((section) => section.beat);
    if (beatShaped) {
      if (data.script.length < 3) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Naskah ber-beat drama wajib minimal 3 section: hook, eskalasi, cliffhanger.',
          path: ['script'],
        });
      }
      data.script.forEach((section, index) => {
        const expectedBeat: ScriptBeat =
          index === 0
            ? 'hook'
            : index === data.script.length - 1
              ? 'cliffhanger'
              : 'escalation';
        if (section.beat !== expectedBeat) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Beat section ${index + 1} wajib "${expectedBeat}" (urutan hook -> eskalasi -> cliffhanger).`,
            path: ['script', index, 'beat'],
          });
        }
      });
    }
    // Dialogue: bila dipakai, semua section wajib dialogue dan narration
    // adalah gabungan dialogue persis (bukan narator tambahan).
    const dialogueShaped = data.script.some((section) => section.dialogue);
    if (dialogueShaped) {
      data.script.forEach((section, index) => {
        if (!section.dialogue || section.dialogue.length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Section berdialog wajib punya dialogue per aktor di semua section.',
            path: ['script', index, 'dialogue'],
          });
          return;
        }
        const spoken = normalizeDialogueText(
          section.dialogue.map((line) => line.text).join(' ')
        );
        if (spoken !== normalizeDialogueText(section.narration)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message:
              'narration section berdialog wajib gabungan dialogue persis, bukan narasi narator terpisah.',
            path: ['script', index, 'narration'],
          });
        }
      });
    }
  });
export type ScriptwriterOutput = z.infer<typeof scriptwriterOut>;

export interface ScriptwriterResearchFacts {
  status?: 'available' | 'skipped' | 'unavailable';
  note?: string;
  selectedIdea?: {
    title?: string;
    originalAngle?: string;
    evidence?: string;
  } | null;
  /** Teks bukti/sudut riset utuh yang boleh jadi dasar klaim research. */
  evidenceText?: string;
}

export interface ScriptwriterStyleFacts {
  rhythmPattern?: string;
  avgShotSec?: number | null;
  cutsPerMin?: number | null;
  hookVisual?: string;
}

export interface ScriptwriterRevisionFacts {
  issues?: readonly {
    relatedAgent?: string;
    problem: string;
    fix: string;
  }[];
  previousOutput?: unknown;
}

export interface ScriptwriterEpisodeMemoryFacts {
  previousTopic?: string;
  previousCliffhanger?: string;
  previousEnding: string;
}

export interface ScriptModeGateOptions {
  /** Mode konten eksplisit pilihan user; menang atas aktor/kata kunci. */
  contentMode?: ContentMode | null;
  /** Platform target: pacing/durasi menurut platform ini. */
  targetPlatform?: string | null;
  /** Target durasi profil, mis. "30-60 detik" / "5-10 menit". */
  targetDuration?: string | null;
  researchBrief?: ScriptwriterResearchFacts | null;
  styleHints?: ScriptwriterStyleFacts | null;
  revisionFeedback?: ScriptwriterRevisionFacts | null;
  episodeMemory?: ScriptwriterEpisodeMemoryFacts | null;
}
export type ScriptwriterGateFacts = ScriptModeGateOptions;

const SCRIPT_STOPWORDS = new Set([
  'yang', 'dan', 'atau', 'dengan', 'untuk', 'dari', 'pada', 'dalam', 'adalah',
  'ini', 'itu', 'tidak', 'nggak', 'gak', 'akan', 'sudah', 'telah', 'juga',
  'karena', 'tetapi', 'tapi', 'namun', 'saat', 'ketika', 'oleh', 'sebagai',
  'ada', 'bisa', 'harus', 'lebih', 'sangat', 'hanya', 'cuma', 'saja', 'aja',
  'kamu', 'aku', 'dia', 'mereka', 'kita', 'anda', 'nya', 'lah', 'kah', 'pun',
  'simulasi', 'mock', 'input', 'contoh', 'tes', 'the', 'and', 'for', 'with',
]);

function scriptWords(text: string | null | undefined): string[] {
  return (text ?? '')
    .toLowerCase()
    .replace(/\[(?:simulasi mock|input contoh tes)\]/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function significantScriptWords(text: string | null | undefined): string[] {
  return [...new Set(scriptWords(text).filter((w) => w.length >= 4 && !SCRIPT_STOPWORDS.has(w)))];
}

function wordOverlapCount(a: string, b: string): number {
  const bWords = new Set(significantScriptWords(b));
  return significantScriptWords(a).filter((w) => bWords.has(w)).length;
}

function meaningfulScriptText(
  text: string | null | undefined,
  minWords = 2,
  minChars = 10
): boolean {
  const cleaned = (text ?? '')
    .replace(/\[(?:simulasi mock|input contoh tes)\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= minChars && scriptWords(cleaned).length >= minWords;
}

const HOOK_TYPE_PATTERNS: Record<ScriptHookType, RegExp> = {
  question:
    /\?|\b(kenapa|mengapa|apa|siapa|bagaimana|kapan|dimana|di mana|benarkah|pernahkah|pernah sadar)\b/i,
  contrast:
    /\b(tapi|tetapi|padahal|ternyata|bukan|justru|namun|katanya|mengira|dikira|beda|berbeda|sebaliknya)\b/i,
  promise:
    /\b(dalam\s+\d+\s*(detik|menit)|kita bedah|akan|bakal|cara|rahasia|ini alasannya|sampai akhir|tonton|simpan|membuktikan|menunjukkan|hasilnya|janji)\b/i,
};
const HOOK_TYPE_LABELS: Record<ScriptHookType, string> = {
  question: 'pertanyaan spesifik',
  contrast: 'kontras/kejutan jujur',
  promise: 'janji hasil',
};

function hookViolation(output: ScriptwriterOutput): string | null {
  const hooks = output.hooks ?? [];
  if (hooks.length !== 3) return 'Penulis wajib tepat 3 hook pembuka.';
  const normalized = hooks.map((h) => normalizeDialogueText(h));
  if (new Set(normalized).size !== hooks.length) {
    return 'Tiga hook Penulis tidak boleh duplikat; tiap alternatif wajib berbeda.';
  }
  for (const [index, hook] of hooks.entries()) {
    const words = scriptWords(hook);
    if (!meaningfulScriptText(hook, 2, 10)) {
      return `Hook ${index + 1} wajib bermakna (minimal 2 kata), bukan kosong/satu kata/generik.`;
    }
    if (words.length > 14 || hook.trim().length > 110) {
      return `Hook ${index + 1} terlalu panjang untuk 3-5 detik (maks 14 kata); ringkas hook-nya.`;
    }
  }
  for (let i = 0; i < hooks.length; i += 1) {
    for (let j = i + 1; j < hooks.length; j += 1) {
      const a = new Set(significantScriptWords(hooks[i]));
      const b = new Set(significantScriptWords(hooks[j]));
      const union = new Set([...a, ...b]).size || 1;
      const overlap = [...a].filter((w) => b.has(w)).length;
      if (overlap / union >= 0.85) {
        return `Hook ${i + 1} dan ${j + 1} terlalu mirip; alternatif hook wajib benar-benar berbeda.`;
      }
    }
  }
  const hookTypes = output.hookTypes;
  if (!hookTypes || hookTypes.length !== 3 || new Set(hookTypes).size !== 3) {
    return 'Penulis wajib hookTypes terstruktur sejajar hooks: tiga jenis berbeda question, contrast, dan promise (hooks[0] termasuk salah satunya).';
  }
  for (const [index, type] of hookTypes.entries()) {
    if (!HOOK_TYPE_PATTERNS[type].test(hooks[index])) {
      return `Hook ${index + 1} dinyatakan ${type} (${HOOK_TYPE_LABELS[type]}) tetapi penandanya tidak terlihat pada kalimat hook; sesuaikan hook atau jenisnya.`;
    }
  }
  return null;
}

const GENERIC_EMOTIONS = new Set([
  'biasa', 'biasa saja', 'normal', 'netral', 'emosi', 'datar', 'standar',
  'umum', 'sedih', 'senang', 'marah', 'takut', 'kaget',
]);

function sectionTextViolation(output: ScriptwriterOutput): string | null {
  const emotions: string[] = [];
  for (const [index, section] of output.script.entries()) {
    if (!meaningfulScriptText(section.narration, 2, 8)) {
      return `Narasi/dialog section ${index + 1} wajib bermakna, bukan kosong/generik.`;
    }
    const onScreen = section.onScreenText?.trim() ?? '';
    if (!meaningfulScriptText(onScreen, 1, 3)) {
      return `onScreenText section ${index + 1} wajib bermakna (teks layar singkat), bukan kosong/generik.`;
    }
    if (onScreen.length > 48) {
      return `onScreenText section ${index + 1} maksimal 48 karakter agar terbaca.`;
    }
    const narrationNorm = normalizeDialogueText(section.narration);
    const onScreenNorm = normalizeDialogueText(onScreen);
    const onScreenWords = significantScriptWords(onScreen);
    const copiedWords = onScreenWords.filter((w) =>
      significantScriptWords(section.narration).includes(w)
    ).length;
    if (
      onScreenNorm === narrationNorm ||
      (onScreenNorm.length >= 24 && narrationNorm.includes(onScreenNorm)) ||
      (onScreenWords.length >= 4 && copiedWords / onScreenWords.length >= 0.9 && onScreenNorm.length >= narrationNorm.length * 0.7)
    ) {
      return `onScreenText section ${index + 1} tidak boleh salinan penuh narasi/dialog; tulis teks layar singkat yang berbeda.`;
    }
    const lines = section.dialogue ?? [];
    for (const [lineIndex, line] of lines.entries()) {
      const words = scriptWords(line.text).length;
      const perLineCap = Math.max(
        4,
        Math.ceil((section.durationSec / Math.max(1, lines.length)) * 2.8 * 1.6)
      );
      if (words > perLineCap) {
        return `Dialog section ${index + 1} baris ${lineIndex + 1} terlalu padat untuk durasi section (maks sekitar ${perLineCap} kata per baris pada section ${section.durationSec} detik).`;
      }
      const emotion = line.emotion.trim().toLowerCase().replace(/\s+/g, ' ');
      if (!meaningfulScriptText(line.emotion, 1, 4) || GENERIC_EMOTIONS.has(emotion)) {
        return `Emosi dialog section ${index + 1} baris ${lineIndex + 1} wajib spesifik mengikuti beat, bukan generik ("${line.emotion}").`;
      }
      emotions.push(emotion);
      if (section.beat === 'hook' && /\b(lega|menyimpulkan|selesai|bahagia)\b/i.test(emotion)) {
        return `Emosi hook section ${index + 1} tidak mengikuti beat hook (terlalu selesai/lega untuk pembuka).`;
      }
      if (
        section.beat === 'cliffhanger' &&
        /\b(lega|menyimpulkan|selesai|bahagia|tenang sepenuhnya)\b/i.test(emotion)
      ) {
        return `Emosi cliffhanger section ${index + 1} tidak mengikuti beat cliffhanger (terlalu selesai/lega untuk akhir belum terjawab).`;
      }
    }
  }
  if (emotions.length >= 3 && new Set(emotions).size < 2) {
    return 'Emosi dialog wajib bervariasi mengikuti beat, bukan sama generik di semua baris.';
  }
  return null;
}

const CLIFFHANGER_PATTERN =
  /\?|\.\.\.|…|—\s*$|\b(tunggu|pesan masuk|tiba-tiba|belum terjawab|belum selesai|siapa|kenapa|mengapa|apa yang|jangan pergi|terpotong|baru saja|makasih semalam|rahasia|ketahuan|menghilang|tidak menjawab|belum dibalas)\b/i;
const RESOLVED_ENDING_PATTERN =
  /\b(akhirnya (mereka )?(jadian|bahagia|berdamai|selesai)|masalah selesai|konflik selesai|semua selesai|hidup bahagia|damai selamanya)\b/i;

function factualClaimsViolation(
  output: ScriptwriterOutput,
  mode: ContentMode,
  options: ScriptModeGateOptions
): string | null {
  const claims = output.factualClaims;
  if (!claims) {
    return 'Penulis wajib factualClaims terstruktur: tiap klaim faktual ditandai basis research, needs_verification, atau fiction (dialog drama). Kebenaran klaim tetap dinilai Kepatuhan.';
  }
  if (mode !== 'drama_percintaan' && claims.length === 0) {
    return 'Penulis wajib minimal satu factualClaims untuk naskah non-drama; klaim faktual tidak boleh tanpa penanda basis.';
  }
  const scriptText = [
    ...output.hooks,
    ...output.script.flatMap((s) => [s.narration, s.onScreenText]),
    output.cta,
  ].join(' ');
  const brief = options.researchBrief;
  const researchText = [
    brief?.evidenceText,
    brief?.selectedIdea?.title,
    brief?.selectedIdea?.originalAngle,
    brief?.selectedIdea?.evidence,
  ]
    .filter(Boolean)
    .join(' ');
  for (const [index, claim] of claims.entries()) {
    if (!meaningfulScriptText(claim.claim, 3, 12)) {
      return `factualClaims ${index + 1} wajib klaim bermakna, bukan kosong/generik.`;
    }
    const claimWords = significantScriptWords(claim.claim);
    const inScript =
      normalizeDialogueText(scriptText).includes(normalizeDialogueText(claim.claim)) ||
      (claimWords.length > 0 &&
        claimWords.filter((w) => significantScriptWords(scriptText).includes(w)).length /
          claimWords.length >=
          0.6);
    if (!inScript) {
      return `factualClaims ${index + 1} tidak ditemukan di naskah; buku klaim wajib menandai klaim yang benar-benar ada di naskah.`;
    }
    if (claim.sectionIndex !== undefined && claim.sectionIndex >= output.script.length) {
      return `factualClaims ${index + 1} sectionIndex di luar jumlah section naskah.`;
    }
    if (claim.basis === 'fiction' && mode === 'faceless') {
      return `factualClaims ${index + 1} basis fiction tidak berlaku untuk faceless faktual; pakai research atau needs_verification.`;
    }
    if (claim.basis === 'research') {
      if (brief && brief.status !== 'available') {
        return `factualClaims ${index + 1} basis research ditolak: riset berstatus ${brief.status}; tandai needs_verification, jangan mengarang dasar riset.`;
      }
      if (!meaningfulScriptText(claim.evidenceRef, 3, 12)) {
        return `factualClaims ${index + 1} basis research wajib evidenceRef bermakna dari riset yang tersedia.`;
      }
      if (/bukti belum cukup|perlu verifikasi|belum terverifikasi/i.test(claim.evidenceRef ?? '')) {
        return `factualClaims ${index + 1} basis research ditolak: evidenceRef sendiri menyatakan bukti belum cukup; tandai needs_verification.`;
      }
      if (
        researchText.trim() &&
        wordOverlapCount(claim.evidenceRef ?? '', researchText) < 2 &&
        !normalizeDialogueText(researchText).includes(
          normalizeDialogueText(claim.evidenceRef ?? '')
        )
      ) {
        return `factualClaims ${index + 1} evidenceRef tidak terkait bukti/sudut riset yang tersedia; jangan mengarang dasar riset.`;
      }
    }
    if (claim.basis === 'needs_verification') {
      const marker = `${claim.evidenceRef ?? ''} ${output.cta}`;
      if (!/perlu verifikasi|bukti belum cukup|belum terverifikasi|tanpa dasar/i.test(marker)) {
        return `factualClaims ${index + 1} basis needs_verification wajib ditandai eksplisit perlu verifikasi/bukti belum cukup pada evidenceRef.`;
      }
    }
  }
  if (
    brief?.status === 'available' &&
    mode !== 'drama_percintaan' &&
    meaningfulScriptText(brief.selectedIdea?.evidence, 3, 12) &&
    !/bukti belum cukup|perlu verifikasi|belum terverifikasi/i.test(
      brief.selectedIdea?.evidence ?? ''
    ) &&
    !claims.some((claim) => claim.basis === 'research')
  ) {
    return 'Riset tersedia: Penulis wajib minimal satu factualClaims basis research yang terkait bukti/sudut ide terpilih.';
  }
  // Angka/statistik yang benar-benar tertulis wajib masuk buku klaim.
  const numericTokens = [
    ...new Set(
      output.script.flatMap((s) =>
        [...s.narration.matchAll(/\d+(?:[.,]\d+)?\s*(?:%|persen|juta|miliar|ribu|tahun|detik|menit)?/gi)].map(
          (m) => m[0].trim().toLowerCase()
        )
      )
    ),
  ].filter((token) => {
    const number = Number(token.match(/\d+(?:[.,]\d+)?/)?.[0].replace(',', '.'));
    return /%|persen|juta|miliar|ribu|tahun|detik|menit/.test(token) || number >= 10;
  });
  for (const token of numericTokens) {
    const number = token.match(/\d+(?:[.,]\d+)?/)?.[0];
    if (number && !claims.some((claim) => claim.claim.toLowerCase().includes(number))) {
      return `Klaim angka "${token}" di naskah wajib masuk factualClaims dengan basis research atau needs_verification.`;
    }
  }
  return null;
}

function episodeMemoryViolation(
  output: ScriptwriterOutput,
  options: ScriptModeGateOptions
): string | null {
  const memory = options.episodeMemory;
  if (!memory) return null;
  const reference = output.episodeMemoryReference;
  const previous = memory.previousCliffhanger || memory.previousEnding;
  if (!reference) {
    return 'Memori episode tersedia: Penulis wajib episodeMemoryReference berisi kutipan cliffhanger/akhir episode sebelumnya dan catatan kontinuitasnya.';
  }
  if (!meaningfulScriptText(reference.continuityNote, 4, 20)) {
    return 'episodeMemoryReference.continuityNote wajib bermakna menjelaskan kelanjutan cliffhanger/akhir episode sebelumnya.';
  }
  const quoteNorm = normalizeDialogueText(reference.previousCliffhangerQuote);
  const previousNorm = normalizeDialogueText(previous);
  if (
    !quoteNorm ||
    (!previousNorm.includes(quoteNorm) && wordOverlapCount(reference.previousCliffhangerQuote, previous) < 2)
  ) {
    return 'episodeMemoryReference.previousCliffhangerQuote wajib mengutip cliffhanger/akhir episode sebelumnya yang benar-benar ada di memori episode.';
  }
  const scriptText = output.script.map((s) => s.narration).join(' ');
  if (wordOverlapCount(previous, scriptText) < 2) {
    return 'Naskah wajib menyentuh cliffhanger/akhir episode sebelumnya di isi naskah (kata kunci kontinuitas), bukan hanya di catatan.';
  }
  return null;
}

function styleAppliedViolation(
  output: ScriptwriterOutput,
  options: ScriptModeGateOptions
): string | null {
  const hints = options.styleHints;
  if (!hints) return null;
  const hasHints = Boolean(
    hints.rhythmPattern?.trim() ||
      hints.hookVisual?.trim() ||
      hints.avgShotSec != null ||
      hints.cutsPerMin != null
  );
  if (!hasHints) return null;
  const applied = output.styleApplied;
  if (!applied) {
    return 'Profil Gaya terstruktur tersedia: Penulis wajib styleApplied yang menggemakan atribut gaya yang diterapkan.';
  }
  if (!meaningfulScriptText(applied.applicationNote, 4, 20)) {
    return 'styleApplied.applicationNote wajib bermakna menjelaskan penerapan ritme/gaya hook pada naskah.';
  }
  if (hints.rhythmPattern?.trim() && applied.rhythmPattern?.trim() !== hints.rhythmPattern.trim()) {
    return 'styleApplied.rhythmPattern wajib sama persis dengan pola ritme Profil Gaya yang masuk.';
  }
  if (hints.hookVisual?.trim() && applied.hookVisual?.trim() !== hints.hookVisual.trim()) {
    return 'styleApplied.hookVisual wajib sama persis dengan gaya hook Profil Gaya yang masuk.';
  }
  if (hints.avgShotSec != null && applied.avgShotSec !== hints.avgShotSec) {
    return 'styleApplied.avgShotSec wajib sama dengan rata-rata durasi shot Profil Gaya yang masuk.';
  }
  if (hints.cutsPerMin != null && applied.cutsPerMin !== hints.cutsPerMin) {
    return 'styleApplied.cutsPerMin wajib sama dengan potongan per menit Profil Gaya yang masuk.';
  }
  const styleText = `${hints.rhythmPattern ?? ''} ${hints.hookVisual ?? ''}`;
  if (
    meaningfulScriptText(styleText, 2, 10) &&
    wordOverlapCount(applied.applicationNote, styleText) < 1
  ) {
    return 'styleApplied.applicationNote wajib menyentuh atribut ritme/gaya hook yang diterapkan, bukan catatan generik.';
  }
  return null;
}

function revisionAppliedViolation(
  output: ScriptwriterOutput,
  options: ScriptModeGateOptions
): string | null {
  const feedback = options.revisionFeedback;
  const issues = (feedback?.issues ?? []).filter(
    (issue) => !issue.relatedAgent || issue.relatedAgent === 'scriptwriter'
  );
  if (issues.length === 0) return null;
  const applied = output.revisionApplied;
  if (!applied) {
    return 'RevisionFeedback tersedia: Penulis wajib revisionApplied berisi issue yang ditangani dan perubahan konkretnya.';
  }
  for (const issue of issues) {
    const addressed = applied.addressedIssues.some(
      (text) =>
        normalizeDialogueText(text) === normalizeDialogueText(issue.problem) ||
        wordOverlapCount(text, issue.problem) >= 2
    );
    if (!addressed) {
      return `revisionApplied wajib menangani issue Penulis: "${issue.problem.slice(0, 160)}".`;
    }
  }
  if (!applied.changes.some((change) => meaningfulScriptText(change, 4, 20))) {
    return 'revisionApplied.changes wajib perubahan konkret bermakna, bukan generik.';
  }
  const previous = feedback?.previousOutput;
  if (previous && typeof previous === 'object' && !('truncated' in previous)) {
    const core = (value: ScriptwriterOutput) =>
      JSON.stringify({
        hooks: value.hooks,
        script: value.script,
        cta: value.cta,
        estimatedDurationSec: value.estimatedDurationSec,
      });
    if (core(previous as ScriptwriterOutput) === core(output)) {
      return 'Hasil revisi Penulis wajib berbeda dari output sebelumnya; output identik ditolak.';
    }
    const previousText = JSON.stringify(previous);
    const changedText = [
      ...output.hooks,
      ...output.script.flatMap((s) => [s.narration, s.onScreenText]),
      output.cta,
    ]
      .filter((text) => !previousText.includes(text))
      .join(' ');
    const issueText = issues.map((i) => `${i.problem} ${i.fix}`).join(' ');
    if (changedText.trim() && wordOverlapCount(changedText, issueText) < 1) {
      return 'Perubahan revisi Penulis wajib menyentuh issue/perbaikan yang ditujukan, bukan berubah di bagian lain saja.';
    }
  }
  return null;
}

/**
 * Gerbang audit Penulis (kontekstual, karena skema simpan tidak tahu mode,
 * platform, riset, gaya, revisi, dan memori episode):
 * - durasi hook/total/section menurut platform + target profil;
 * - hook bermakna, berbeda, pendek, jenis terstruktur cocok penanda;
 * - teks layar bermakna bukan salinan, kepadatan dialog per baris,
 *   emosi spesifik bervariasi mengikuti beat;
 * - mode eksplisit menang; tanpa mode tidak menebak aktor=drama
 *   (default faceless murni tanpa dialog/beat);
 * - drama beraktor hook wajib diucapkan di dialog, cliffhanger belum
 *   terjawab, memori episode disentuh isi naskah;
 * - buku klaim faktual terkait riset/perlu verifikasi/fiksi;
 * - gaya terstruktur digemakan, revisi berbeda dan menyentuh issue.
 */
export function scriptDramaViolation(
  output: ScriptwriterOutput | null | undefined,
  actorIds: readonly string[] | null | undefined,
  options: ScriptModeGateOptions = {}
): string | null {
  if (!output || !output.script || output.script.length === 0) {
    return 'Output Penulis wajib berisi section naskah.';
  }
  const actors = actorIds ?? [];
  const mode: ContentMode = options.contentMode ?? 'faceless';
  const sections = output.script;
  const allowed = new Set(actors);
  const speakers = new Set<string>();

  if (options.targetPlatform) {
    const durationViolation =
      scriptHookViolation(sections, options.targetPlatform) ??
      scriptTotalDurationViolation(sections, options.targetPlatform, options.targetDuration) ??
      scriptSectionDurationViolation(sections, options.targetPlatform);
    if (durationViolation) return durationViolation;
  }

  // Pembicara dialog hanya aktor terpilih; faceless murni tanpa dialog/beat.
  for (const [index, section] of sections.entries()) {
    if (mode === 'faceless' && ((section.dialogue?.length ?? 0) > 0 || section.beat)) {
      return `Mode faceless murni: section ${index + 1} tidak boleh dialogue aktor atau beat drama; tulis narasi satu suara.`;
    }
    for (const line of section.dialogue ?? []) {
      if (!allowed.has(line.actorId)) {
        return `Pembicara "${line.actorId}" bukan aktor terpilih; dialog hanya boleh diucapkan aktor input, bukan narator (section ${index + 1}).`;
      }
      speakers.add(line.actorId);
    }
  }

  if (mode === 'beraktor_umum' && actors.length > 0) {
    for (const [index, section] of sections.entries()) {
      if (!section.dialogue || section.dialogue.length === 0) {
        return `Section ${index + 1} beraktor umum wajib dialogue aktor terpilih; narasi satu suara tanpa aktor ditolak untuk mode ini.`;
      }
    }
  }

  if (mode === 'drama_percintaan') {
    if (sections.length < 3) {
      return 'Naskah drama percintaan wajib minimal 3 section: hook, eskalasi, cliffhanger.';
    }
    for (const [index, section] of sections.entries()) {
      const expectedBeat: ScriptBeat =
        index === 0 ? 'hook' : index === sections.length - 1 ? 'cliffhanger' : 'escalation';
      if (actors.length > 0 && (!section.dialogue || section.dialogue.length === 0)) {
        return `Section ${index + 1} drama beraktor wajib dialogue per aktor; narasi satu suara/narator ditolak.`;
      }
      if (section.beat !== expectedBeat) {
        return `Beat section ${index + 1} wajib "${expectedBeat}" (hook -> eskalasi -> cliffhanger); cliffhanger akhir episode tidak boleh hilang.`;
      }
    }
    if (actors.length > 0) {
      const silent = actors.filter((id) => !speakers.has(id));
      if (silent.length > 0) {
        return `Aktor terpilih ${silent.join(', ')} tidak pernah bicara; dialog wajib antar aktor terpilih.`;
      }
    }
    const last = sections[sections.length - 1];
    const lastText = last.dialogue?.length
      ? last.dialogue.map((line) => line.text).join(' ')
      : last.narration;
    if (!CLIFFHANGER_PATTERN.test(lastText) || RESOLVED_ENDING_PATTERN.test(lastText)) {
      return 'Cliffhanger akhir episode wajib pertanyaan/pengungkapan yang belum terjawab (mis. pesan masuk, pertanyaan terpotong), bukan konflik selesai.';
    }
  }

  const hooksViolation = hookViolation(output);
  if (hooksViolation) return hooksViolation;

  // Hook utama benar-benar dipakai di section pertama; drama beraktor
  // wajib diucapkan di dialog, bukan hanya teks layar.
  const first = sections[0];
  const hook = normalizeDialogueText(output.hooks[0] ?? '');
  if (mode === 'drama_percintaan' && actors.length > 0) {
    const spoken = normalizeDialogueText(
      (first.dialogue ?? []).map((line) => line.text).join(' ')
    );
    if (!hook || !spoken.includes(hook)) {
      return 'Hook hooks[0] drama beraktor wajib benar-benar diucapkan aktor di dialogue section pertama, bukan hanya teks layar/daftar alternatif.';
    }
  } else if (mode !== 'faceless' || options.targetPlatform) {
    const performed = normalizeDialogueText(`${first.narration} ${first.onScreenText}`);
    if (!hook || !performed.includes(hook)) {
      return 'Hook hooks[0] wajib benar-benar diucapkan/ditampilkan di section pertama, bukan hanya daftar alternatif.';
    }
  }

  return (
    sectionTextViolation(output) ??
    factualClaimsViolation(output, mode, options) ??
    episodeMemoryViolation(output, options) ??
    styleAppliedViolation(output, options) ??
    revisionAppliedViolation(output, options)
  );
}

/** Nama eksplisit gerbang audit Penulis (alias scriptDramaViolation). */
export const scriptwriterAuditViolation = scriptDramaViolation;


export const VisualStyleAppliedSchema = z.object({
  camera: z.string().trim().min(1).max(2000).optional(),
  lighting: z.string().trim().min(1).max(2000).optional(),
  costume: z.string().trim().min(1).max(2000).optional(),
  keyframePromptTemplate: z.string().trim().min(1).max(2000).optional(),
  imageToVideoPromptTemplate: z.string().trim().min(1).max(2000).optional(),
  applicationNote: z.string().trim().min(1).max(2000),
});
export type VisualStyleApplied = z.infer<typeof VisualStyleAppliedSchema>;

export const VisualRevisionAppliedSchema = ScriptRevisionAppliedSchema;
export type VisualRevisionApplied = z.infer<typeof VisualRevisionAppliedSchema>;

export const visualOut = z.object({
  shotList: z.array(
    z.object({
      no: z.number().int().min(1),
      visual: z.string(),
      assetSource: z.string(),
      durationSec: z.number().min(1),
    })
  ),
  voiceDirection: z.string(),
  editingGuide: z.array(z.string()),
  variationNotes: z.array(z.string()),
  productionPlan: StrictProductionPlanSchema.optional(),
  /** Gema atribut gaya terstruktur yang diterapkan; wajib di gerbang bila gaya masuk. */
  styleApplied: VisualStyleAppliedSchema.optional(),
  /** Issue revisi visual yang ditangani; wajib di gerbang bila revisi masuk. */
  revisionApplied: VisualRevisionAppliedSchema.optional(),
});
export type VisualOutput = z.infer<typeof visualOut>;

export interface VisualGateFacts {
  script?: {
    script: readonly { durationSec: number; narration?: string }[];
  } | null;
  actors?: readonly ActorProfile[] | null;
  targetPlatform?: string | null;
  styleSummary?: Record<string, unknown> | null;
  revisionFeedback?: ScriptwriterRevisionFacts | null;
}

const GENERIC_VISUAL_TEXT =
  /^(visual|gambar|video|b-roll|footage|adegan|shot|ilustrasi|animasi|grafik|diagram|template|stok|stock|netral|umum|standar|biasa|sederhana|bersih|menarik|bagus|sesuai|relevan)(\s+(visual|gambar|video|b-roll|footage|adegan|shot|ilustrasi|animasi|grafik|diagram|template|stok|stock|netral|umum|standar|biasa|sederhana|bersih|menarik|bagus|sesuai|relevan))*$/i;

function meaningfulVisualText(
  text: string | null | undefined,
  minWords = 4,
  minChars = 20
): boolean {
  if (!meaningfulScriptText(text, minWords, minChars)) return false;
  const cleaned = normalizeDialogueText(text ?? '');
  return !GENERIC_VISUAL_TEXT.test(cleaned);
}

function visualSimilarity(a: string, b: string): number {
  const aWords = new Set(significantScriptWords(a));
  const bWords = new Set(significantScriptWords(b));
  const union = new Set([...aWords, ...bWords]).size;
  if (union === 0) return 1;
  return [...aWords].filter((word) => bWords.has(word)).length / union;
}

const SPECIFIC_ASSET_SOURCE =
  /(lisensi|license|cc0|cc-by|creative commons|domain publik|public domain|pexels|pixabay|unsplash|wikimedia|openverse|youtube audio library|arsip|rekaman sendiri|dibuat sendiri|buatan sendiri|aset orisinal|milik sendiri|milik channel|template channel|template penutup channel|foto referensi aktor|gambar kunci|image-to-video|motion graphic[^.]{0,80}(dibuat sendiri|orisinal|milik)|diagram[^.]{0,80}(dibuat sendiri|orisinal|milik)|grafik[^.]{0,80}(dibuat sendiri|orisinal|milik)|animasi[^.]{0,80}(dibuat sendiri|orisinal|milik)|ilustrasi[^.]{0,80}(dibuat sendiri|orisinal|milik|berlisensi)|screen recording|rekaman layar)/i;
const GENERIC_ASSET_SOURCE =
  /^(footage stok|stok video|video stok|gambar stok|footage|b-roll|animasi|motion graphic|grafik|diagram|ilustrasi|template|internet|online|stok netral|rekaman stok netral)([^a-z0-9]+(netral|umum|sederhana|bersih|standar|biasa))*$/i;

function assetSourceViolation(source: string, shotNo: number): string | null {
  if (!meaningfulVisualText(source, 3, 16)) {
    return `assetSource shot ${shotNo} wajib bermakna dan spesifik, bukan kosong/generik.`;
  }
  const cleaned = normalizeDialogueText(source);
  if (GENERIC_ASSET_SOURCE.test(cleaned) || !SPECIFIC_ASSET_SOURCE.test(source)) {
    return `assetSource shot ${shotNo} wajib sumber/lisensi spesifik (mis. Pexels/Pixabay berlisensi, CC-BY, rekaman/dibuat sendiri, aset orisinal, foto referensi aktor), bukan "${source.slice(0, 100)}".`;
  }
  if (/\b(dari internet|internet|online|google|youtube)\b/i.test(source) &&
      !/(lisensi|license|cc0|cc-by|domain publik|public domain|youtube audio library)/i.test(source)) {
    return `assetSource shot ${shotNo} tidak boleh sumber internet generik tanpa lisensi spesifik.`;
  }
  return null;
}

function directionListViolation(
  label: string,
  items: readonly string[],
  minWords = 4
): string | null {
  if (!items || items.length === 0) {
    return `${label} Sutradara wajib minimal satu arahan bermakna.`;
  }
  const normalized = items.map((item) => normalizeDialogueText(item));
  if (new Set(normalized).size !== normalized.length) {
    return `${label} Sutradara tidak boleh duplikat.`;
  }
  for (const [index, item] of items.entries()) {
    if (!meaningfulVisualText(item, minWords, 20)) {
      return `${label} ${index + 1} wajib arahan spesifik bermakna, bukan generik/kosong.`;
    }
  }
  return null;
}

function styleAttributeValue(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw.trim() || undefined;
  if (raw && typeof raw === 'object' && 'value' in raw) {
    const value = (raw as { value?: unknown }).value;
    if (typeof value === 'string') return value.trim() || undefined;
  }
  return undefined;
}

function styleReflectionViolation(
  output: VisualOutput,
  facts: VisualGateFacts
): string | null {
  const summary = facts.styleSummary;
  if (!summary) return null;
  const keys = [
    'camera',
    'lighting',
    'costume',
    'keyframePromptTemplate',
    'imageToVideoPromptTemplate',
  ] as const;
  const attributes = Object.fromEntries(
    keys
      .map((key) => [key, styleAttributeValue(summary[key])] as const)
      .filter(([, value]) =>
        Boolean(value && !/belum teramati|not observed|tidak teramati/i.test(value))
      )
  ) as Partial<Record<(typeof keys)[number], string>>;
  if (Object.keys(attributes).length === 0) return null;

  const applied = output.styleApplied;
  if (!applied) {
    return 'Atribut gaya terstruktur tersedia: Sutradara wajib styleApplied yang menggemakan camera/lighting/costume/template yang diterapkan.';
  }
  if (!meaningfulVisualText(applied.applicationNote, 4, 20)) {
    return 'styleApplied.applicationNote wajib bermakna menjelaskan penerapan atribut gaya pada shot/prompt.';
  }
  for (const key of keys) {
    if (attributes[key] && applied[key]?.trim() !== attributes[key]) {
      return `styleApplied.${key} wajib sama persis dengan atribut gaya terstruktur yang masuk.`;
    }
  }

  const plan = output.productionPlan;
  const shotText = [
    ...output.shotList.map((shot) => shot.visual),
    ...(plan?.shots.flatMap((shot) => [
      shot.camera,
      shot.keyframePrompt,
      shot.imageToVideoPrompt,
    ]) ?? []),
  ].join(' ');
  const promptText = plan
    ? plan.shots.map((shot) => `${shot.keyframePrompt} ${shot.imageToVideoPrompt}`).join(' ')
    : output.shotList.map((shot) => shot.visual).join(' ');
  const reflected = (value: string, text: string, minOverlap = 2): boolean => {
    const words = significantScriptWords(
      value.replace(/\{(?:aktor|kostum|emosi|aksi|lokasi)\}/gi, ' ')
    );
    if (words.length === 0) return true;
    return wordOverlapCount(value, text) >= Math.min(minOverlap, words.length);
  };

  if (attributes.camera && !reflected(attributes.camera, shotText)) {
    return 'Atribut gaya camera wajib tercermin di kamera/visual/prompt shot Sutradara.';
  }
  if (attributes.lighting && !reflected(attributes.lighting, shotText)) {
    return 'Atribut gaya lighting wajib tercermin di visual/prompt shot Sutradara.';
  }
  if (attributes.costume) {
    const actorWardrobes = (facts.actors ?? []).map((actor) => actor.wardrobe).join(' ');
    // Kostum aktor input menang atas pola kostum gaya umum bila bertentangan.
    if (!reflected(attributes.costume, shotText) && !reflected(actorWardrobes, shotText, 1)) {
      return 'Atribut gaya costume (atau kostum aktor input yang menang) wajib tercermin di visual/prompt shot Sutradara.';
    }
  }
  if (attributes.keyframePromptTemplate && !reflected(attributes.keyframePromptTemplate, promptText, 3)) {
    return 'keyframePromptTemplate gaya wajib tercermin terisi placeholder-nya di prompt/visual shot Sutradara.';
  }
  if (
    attributes.imageToVideoPromptTemplate &&
    !reflected(attributes.imageToVideoPromptTemplate, promptText, 3)
  ) {
    return 'imageToVideoPromptTemplate gaya wajib tercermin terisi placeholder-nya di prompt/visual shot Sutradara.';
  }
  return null;
}

function visualRevisionViolation(
  output: VisualOutput,
  facts: VisualGateFacts
): string | null {
  const issues = (facts.revisionFeedback?.issues ?? []).filter(
    (issue) => !issue.relatedAgent || issue.relatedAgent === 'visual'
  );
  if (issues.length === 0) return null;
  const applied = output.revisionApplied;
  if (!applied) {
    return 'RevisionFeedback tersedia: Sutradara wajib revisionApplied berisi issue visual yang ditangani dan perubahan konkretnya.';
  }
  for (const issue of issues) {
    const addressed = applied.addressedIssues.some(
      (text) =>
        normalizeDialogueText(text) === normalizeDialogueText(issue.problem) ||
        wordOverlapCount(text, issue.problem) >= 2
    );
    if (!addressed) {
      return `revisionApplied wajib menangani issue visual: "${issue.problem.slice(0, 160)}".`;
    }
  }
  if (!applied.changes.some((change) => meaningfulVisualText(change, 4, 20))) {
    return 'revisionApplied.changes wajib perubahan konkret bermakna, bukan generik.';
  }
  const previous = facts.revisionFeedback?.previousOutput;
  if (previous && typeof previous === 'object' && !('truncated' in previous)) {
    const core = (value: VisualOutput) =>
      JSON.stringify({
        shotList: value.shotList,
        voiceDirection: value.voiceDirection,
        editingGuide: value.editingGuide,
        variationNotes: value.variationNotes,
        productionPlan: value.productionPlan,
      });
    if (core(previous as VisualOutput) === core(output)) {
      return 'Hasil revisi Sutradara wajib berbeda dari output sebelumnya; output identik ditolak.';
    }
    const previousText = JSON.stringify(previous);
    const changedText = [
      ...output.shotList.flatMap((shot) => [shot.visual, shot.assetSource]),
      output.voiceDirection,
      ...output.editingGuide,
      ...output.variationNotes,
      ...(output.productionPlan?.shots.flatMap((shot) => [
        shot.location,
        shot.emotion,
        shot.action,
        shot.camera,
        shot.keyframePrompt,
        shot.imageToVideoPrompt,
      ]) ?? []),
    ]
      .filter((text) => !previousText.includes(text))
      .join(' ');
    const issueText = issues.map((issue) => `${issue.problem} ${issue.fix}`).join(' ');
    if (changedText.trim() && wordOverlapCount(changedText, issueText) < 1) {
      return 'Perubahan revisi Sutradara wajib menyentuh issue/perbaikan visual yang ditujukan, bukan berubah di bagian lain saja.';
    }
  }
  return null;
}

/**
 * Gerbang audit Sutradara & Editor AI (kontekstual): shot list selaras
 * naskah, visual/sumber spesifik tidak duplikat/statis, arahan bermakna,
 * prompt produksi cocok kostum/emosi/lokasi/aksi/rasio, gaya terstruktur
 * tercermin, revisi berbeda dan menyentuh issue. Plan/dialog/pacing/
 * foto referensi tetap digerbang fungsi production existing.
 */
export function visualAuditViolation(
  output: VisualOutput | null | undefined,
  facts: VisualGateFacts = {}
): string | null {
  if (!output || !output.shotList || output.shotList.length === 0) {
    return 'Output Sutradara wajib shotList berisi shot per section naskah.';
  }
  const sections = facts.script?.script;
  if (sections && sections.length > 0) {
    if (output.shotList.length !== sections.length) {
      return `Jumlah shot Sutradara (${output.shotList.length}) wajib sama dengan jumlah section naskah (${sections.length}).`;
    }
    for (const [index, shot] of output.shotList.entries()) {
      if (Math.abs(shot.durationSec - sections[index].durationSec) > 0.5) {
        return `durationSec shot ${index + 1} (${shot.durationSec}) wajib sama dengan section naskah pasangannya (${sections[index].durationSec}).`;
      }
    }
  }

  const seenVisuals = new Map<string, number>();
  const seenSources = new Map<string, number>();
  for (const [index, shot] of output.shotList.entries()) {
    if (shot.no !== index + 1) {
      return `Nomor shot Sutradara wajib berurutan mulai 1; shot posisi ${index + 1} bernomor ${shot.no}.`;
    }
    if (!meaningfulVisualText(shot.visual, 4, 20)) {
      return `Visual shot ${shot.no} wajib subjek/aksi spesifik bermakna, bukan kosong/generik.`;
    }
    const visualKey = normalizeDialogueText(shot.visual);
    if (seenVisuals.has(visualKey)) {
      return `Visual shot ${shot.no} duplikat shot ${seenVisuals.get(visualKey)}; tiap shot wajib visual berbeda mengikuti narasi.`;
    }
    seenVisuals.set(visualKey, shot.no);
    if (index > 0 && visualSimilarity(shot.visual, output.shotList[index - 1].visual) >= 0.85) {
      return `Visual shot ${shot.no} nyaris identik berurutan dengan shot sebelumnya; slideshow statis ditolak, visual wajib berubah mengikuti narasi.`;
    }
    const sourceViolation = assetSourceViolation(shot.assetSource, shot.no);
    if (sourceViolation) return sourceViolation;
    const sourceKey = normalizeDialogueText(shot.assetSource);
    if (seenSources.has(sourceKey)) {
      return `assetSource shot ${shot.no} duplikat shot ${seenSources.get(sourceKey)}; sumber aset tiap shot wajib spesifik per shot.`;
    }
    seenSources.set(sourceKey, shot.no);
  }

  // Shot rencana produksi juga tidak boleh statis identik berurutan.
  const planShots = output.productionPlan?.shots ?? [];
  for (let index = 1; index < planShots.length; index += 1) {
    const current = `${planShots[index].location} ${planShots[index].action} ${planShots[index].camera}`;
    const previous = `${planShots[index - 1].location} ${planShots[index - 1].action} ${planShots[index - 1].camera}`;
    if (normalizeDialogueText(current) === normalizeDialogueText(previous)) {
      return `Shot produksi ${planShots[index].shotNo} identik berurutan dengan shot sebelumnya; slideshow statis ditolak.`;
    }
  }

  if (!meaningfulVisualText(output.voiceDirection, 4, 20)) {
    return 'voiceDirection Sutradara wajib arahan suara spesifik bermakna, bukan generik/kosong.';
  }
  if (
    !/(tempo|artikulasi|jeda|intonasi|emosi|dialog|narasi|kata per menit|kecepatan|nada|volume|napas|penekanan)/i.test(
      output.voiceDirection
    )
  ) {
    return 'voiceDirection Sutradara wajib menyebut aspek suara konkret (tempo/artikulasi/jeda/intonasi/emosi/dialog).';
  }
  const editingViolation = directionListViolation('editingGuide', output.editingGuide);
  if (editingViolation) return editingViolation;
  const variationViolation = directionListViolation('variationNotes', output.variationNotes);
  if (variationViolation) return variationViolation;

  if (output.productionPlan) {
    const promptCheck = validateProductionPlanPrompts(output);
    if (!promptCheck.ok) return promptCheck.reason;
  }

  return styleReflectionViolation(output, facts) ?? visualRevisionViolation(output, facts);
}

export const packagingOut = z
  .object({
    titles: z
      .array(
        z
          .string()
          .max(70)
          .refine((t) => t.trim().length > 0, { message: 'Judul tidak boleh kosong.' })
      )
      .length(5),
    thumbnailConcepts: z
      .array(
        z.object({
          mainText: z.string().max(24),
          visualElements: z.string(),
          colors: z.string(),
          /**
           * Wajah aktor pada thumbnail drama: nama aktor + ekspresi
           * konfliknya. Opsional di skema simpan (packaging faceless
           * lama); wajib tiap konsep pada konteks drama (gerbang
           * packagingDramaViolation).
           */
          actorFace: z
            .string()
            .trim()
            .min(1)
            .max(300)
            .describe(
              'Thumbnail drama: wajah aktor yang tampil (sebut nama aktor) dan ekspresi konfliknya.'
            )
            .optional(),
        })
      )
      .min(2)
      .max(3),
    captions: z.array(z.string()).min(2).max(3),
    keywords: z.array(z.string()).min(5).max(10),
    hashtags: z.array(z.string()).min(3).max(5),
    playlistSuggestion: z.string(),
    /**
     * Label episode/seri drama (mis. "Chat Terakhir — Episode
     * Berikutnya"). Opsional di skema simpan; wajib pada konteks drama.
     */
    episodeLabel: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe(
        'Label episode/seri drama; sebut nomor episode hanya bila nomornya ada di input.'
      )
      .optional(),
    /**
     * Gema draft judul+thumbnail user. Opsional di skema simpan (output
     * lama); wajib di gerbang output baru bila draft masuk input:
     * sudut draft dipertahankan (kept_angle) atau diubah dengan alasan
     * eksplisit (changed), bukan diabaikan diam-diam.
     */
    draftApplied: z
      .object({
        draftTitleQuote: z.string().trim().min(1).max(300),
        disposition: z.enum(['kept_angle', 'changed']),
        note: z.string().trim().min(1).max(1000),
      })
      .optional(),
    /**
     * Pola analitik yang benar-benar dipakai. Opsional di simpan lama;
     * wajib di gerbang output baru bila analyticsSummary masuk input.
     */
    analyticsApplied: z
      .object({
        patternUsed: z.string().trim().min(1).max(1000),
        note: z.string().trim().min(1).max(1000),
      })
      .optional(),
    /** Issue revisi packaging yang ditangani + perubahan konkretnya. */
    revisionApplied: ScriptRevisionAppliedSchema.optional(),
  })
  .superRefine((val, ctx) => {
    const normalized = val.titles.map((t) => t.trim().toLowerCase().replace(/\s+/g, ' '));
    if (new Set(normalized).size !== normalized.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Judul packaging tidak boleh duplikat; 5 alternatif wajib berbeda.',
        path: ['titles'],
      });
    }
    // Packaging berlabel episode (drama) tidak boleh setengah: label
    // episode + wajah aktor di semua konsep. actorFace tanpa label
    // episode sah untuk beraktor umum (wajah aktor, bukan formula drama).
    const dramaShaped = Boolean(val.episodeLabel?.trim());
    if (dramaShaped) {
      if (!meaningfulResearchText(val.episodeLabel, 8)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'Packaging drama wajib episodeLabel bermakna (label episode/seri).',
          path: ['episodeLabel'],
        });
      }
      val.thumbnailConcepts.forEach((concept, index) => {
        if (!meaningfulResearchText(concept.actorFace, 8)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Konsep thumbnail drama ${index + 1} wajib actorFace (wajah aktor + ekspresi konflik).`,
            path: ['thumbnailConcepts', index, 'actorFace'],
          });
        }
      });
    }
  });
export type PackagingOutput = z.infer<typeof packagingOut>;

export interface PackagingDramaFacts extends DramaContextFacts {
  /** Nama seri dari riset/input, bila ada, untuk label episode/seri. */
  seriesLabel?: string | null;
}

const PACKAGING_CONFLICT_PATTERN =
  /[?…]|\.\.\.|\b(tapi|ternyata|rahasia|mantan|cemburu|chat|cuma teman|kenapa|siapa|jangan|terakhir|belum|masih|diam-diam|ketahuan|dibalas|menunggu|kepastian|gengsi|restu|putus|selingkuh|bohong|curiga|ghosting|friendzone)\b/i;

/** Formula percintaan yang tidak boleh dipaksakan ke beraktor umum. */
const PACKAGING_ROMANCE_FORMULA_PATTERN =
  /\b(cuma teman|chat terakhir|mantan|cemburu|menunggu kepastian|friendzone|kisah cinta|drama percintaan|percintaan|romansa|pacaran|gebetan|pdkt)\b/i;

/** Frasa penyelesaian akhir episode yang membocorkan cliffhanger drama. */
const PACKAGING_SPOILER_PATTERN =
  /\b(akhirnya (mereka |dia )?(jadian|bahagia|bersama|menikah|balikan)|happy ending|akhir bahagia|mereka balikan|resmi pacaran|ternyata (dia|mereka) (jadian|balikan|menikah))\b/i;

/**
 * Gerbang drama Packaging (kontekstual): pada konteks drama percintaan,
 * judul/teks thumbnail wajib formula konflik/cliffhanger, tiap konsep
 * thumbnail wajib wajah aktor (nama aktor bila diketahui), dan wajib
 * label episode/seri. Batas existing (judul maks 70, mainText maks 24,
 * jumlah judul/konsep/caption/keyword/hashtag) tetap di skema.
 * Di luar konteks drama (faceless lama) selalu lolos (null).
 */
export function packagingDramaViolation(
  output: PackagingOutput | null | undefined,
  facts: PackagingDramaFacts
): string | null {
  if (facts.contentMode === 'faceless') {
    // Faceless murni: label episode/wajah aktor adalah formula beraktor,
    // ditolak walau ada aktor terdaftar/kata kunci drama di topik.
    if (output?.episodeLabel?.trim()) {
      return 'Packaging faceless wajib tanpa episodeLabel; label episode hanya untuk drama percintaan.';
    }
    if (output?.thumbnailConcepts.some((concept) => concept.actorFace?.trim())) {
      return 'Packaging faceless wajib tanpa actorFace; wajah aktor hanya untuk mode beraktor/drama.';
    }
    return null;
  }
  if (facts.contentMode === 'beraktor_umum') {
    // Beraktor umum: wajah aktor wajib di thumbnail, tanpa label episode
    // dan tanpa formula percintaan.
    if (!output) return 'Output Packaging tidak tersedia untuk mode beraktor umum.';
    if (output.episodeLabel?.trim()) {
      return 'Packaging beraktor umum wajib tanpa episodeLabel drama percintaan.';
    }
    const romanceText = [...output.titles, ...output.captions, output.playlistSuggestion].join(' ');
    if (PACKAGING_ROMANCE_FORMULA_PATTERN.test(romanceText)) {
      return 'Packaging beraktor umum ditolak: formula percintaan (cuma teman/chat terakhir/mantan/cemburu/kisah cinta) tidak boleh dipaksakan ke niche beraktor umum.';
    }
    const actorNames = facts.actorNames ?? [];
    for (const [index, concept] of output.thumbnailConcepts.entries()) {
      const actorFace = concept.actorFace ?? '';
      const mentionsActor =
        actorNames.length === 0
          ? /aktor|pemeran/i.test(actorFace)
          : actorNames.some((name) =>
              actorFace.toLowerCase().includes(name.trim().toLowerCase())
            ) || /aktor terdaftar/i.test(actorFace);
      if (
        !meaningfulResearchText(actorFace, 8) ||
        !/wajah|ekspresi/i.test(actorFace) ||
        !mentionsActor
      ) {
        return `Konsep thumbnail beraktor umum ${index + 1} wajib actorFace: wajah aktor (${actorNames.join(', ')}) dengan ekspresinya.`;
      }
      if (!/wajah/i.test(concept.visualElements)) {
        return `Konsep thumbnail beraktor umum ${index + 1}: visualElements wajib menyebut wajah aktor sebagai subjek dominan.`;
      }
    }
    return null;
  }
  if (!isDramaContext(facts)) return null;
  if (!output) return 'Output Packaging tidak tersedia untuk konteks drama.';
  const episodeLabel = output.episodeLabel ?? '';
  const seriesLabel = facts.seriesLabel?.trim() ?? '';
  const labelOk =
    meaningfulResearchText(episodeLabel, 8) &&
    (/eps|episode|seri|part|bagian/i.test(episodeLabel) ||
      (seriesLabel.length > 0 &&
        episodeLabel.toLowerCase().includes(seriesLabel.toLowerCase())));
  if (!labelOk) {
    return 'Packaging drama wajib episodeLabel (label episode/seri, mis. nama seri + "Episode Berikutnya"; nomor hanya bila ada di input).';
  }
  const actorNames = facts.actorNames ?? [];
  const mentionsActor = (text: string): boolean =>
    actorNames.length === 0
      ? /aktor|pemeran/i.test(text)
      : actorNames.some((name) =>
          text.toLowerCase().includes(name.trim().toLowerCase())
        ) || /aktor terdaftar/i.test(text);
  for (const [index, concept] of output.thumbnailConcepts.entries()) {
    const actorFace = concept.actorFace ?? '';
    if (
      !meaningfulResearchText(actorFace, 8) ||
      !/wajah|ekspresi/i.test(actorFace) ||
      !mentionsActor(actorFace)
    ) {
      return `Konsep thumbnail drama ${index + 1} wajib actorFace: wajah aktor${actorNames.length ? ` (${actorNames.join(', ')})` : ''} dengan ekspresi konfliknya.`;
    }
    if (!/wajah/i.test(concept.visualElements) || !mentionsActor(concept.visualElements)) {
      return `Konsep thumbnail drama ${index + 1}: visualElements wajib menyebut wajah aktor sebagai subjek dominan, bukan ilustrasi generik.`;
    }
  }
  const conflictTitles = output.titles.filter((title) =>
    PACKAGING_CONFLICT_PATTERN.test(title)
  ).length;
  if (conflictTitles < 3) {
    return 'Judul drama wajib formula konflik/cliffhanger: minimal 3 dari 5 judul memuat konflik relate atau pertanyaan cliffhanger yang belum terjawab, bukan judul generik.';
  }
  if (output.titles.some((title) => PACKAGING_SPOILER_PATTERN.test(title))) {
    return 'Judul drama ditolak: membocorkan penyelesaian akhir episode (jadian/bahagia/balikan); cliffhanger wajib belum terjawab.';
  }
  const conflictMainText = output.thumbnailConcepts.some((concept) =>
    PACKAGING_CONFLICT_PATTERN.test(concept.mainText)
  );
  if (!conflictMainText) {
    return 'Teks thumbnail drama (mainText) wajib teks konflik/cliffhanger singkat, bukan label generik.';
  }
  return null;
}

export interface PackagingGateFacts extends PackagingDramaFacts {
  topic?: string | null;
  scriptSummary?: string | null;
  hooks?: readonly string[] | null;
  draftTitleThumbnail?: {
    selectedTitle: string;
    thumbnailConcept?: { mainText?: string } | null;
  } | null;
  analyticsSummary?: string | null;
  revisionFeedback?: ScriptwriterRevisionFacts | null;
}

// Clickbait ringan boleh (kata pemancing penasaran, tanda seru wajar,
// kapital sebagian). Yang ditolak hanya janji palsu/berlebihan.
const PACKAGING_FALSE_PROMISE_PATTERN =
  /\b(viral|dijamin|pasti (viral|kaya|berhasil|meledak|sukses|cuan)|100\s?%|nomor satu|no\.?\s?1|auto (kaya|viral|cuan)|langsung kaya|penghasilan pasti|cuan pasti)\b|!{3,}/i;

function packagingNumbers(text: string): string[] {
  return [...text.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) =>
    String(Number(m[0].replace(',', '.')))
  );
}

function packagingRevisionViolation(
  output: PackagingOutput,
  facts: PackagingGateFacts
): string | null {
  const issues = (facts.revisionFeedback?.issues ?? []).filter(
    (issue) => !issue.relatedAgent || issue.relatedAgent === 'packaging'
  );
  if (issues.length === 0) return null;
  const applied = output.revisionApplied;
  if (!applied) {
    return 'RevisionFeedback tersedia: Packaging wajib revisionApplied berisi issue yang ditangani dan perubahan konkretnya.';
  }
  for (const issue of issues) {
    const addressed = applied.addressedIssues.some(
      (text) =>
        normalizeDialogueText(text) === normalizeDialogueText(issue.problem) ||
        wordOverlapCount(text, issue.problem) >= 2
    );
    if (!addressed) {
      return `revisionApplied wajib menangani issue packaging: "${issue.problem.slice(0, 160)}".`;
    }
  }
  if (!applied.changes.some((change) => meaningfulScriptText(change, 4, 20))) {
    return 'revisionApplied.changes wajib perubahan konkret bermakna, bukan generik.';
  }
  const previous = facts.revisionFeedback?.previousOutput;
  if (previous && typeof previous === 'object' && !('truncated' in previous)) {
    const core = (value: PackagingOutput) =>
      JSON.stringify({
        titles: value.titles,
        thumbnailConcepts: value.thumbnailConcepts,
        captions: value.captions,
        keywords: value.keywords,
        hashtags: value.hashtags,
        playlistSuggestion: value.playlistSuggestion,
        episodeLabel: value.episodeLabel,
      });
    if (core(previous as PackagingOutput) === core(output)) {
      return 'Hasil revisi Packaging wajib berbeda dari output sebelumnya; output identik ditolak.';
    }
    const previousText = JSON.stringify(previous);
    const changedText = [
      ...output.titles,
      ...output.thumbnailConcepts.flatMap((c) => [c.mainText, c.visualElements, c.colors]),
      ...output.captions,
      ...output.keywords,
      output.playlistSuggestion,
    ]
      .filter((text) => !previousText.includes(text))
      .join(' ');
    const issueText = issues.map((i) => `${i.problem} ${i.fix}`).join(' ');
    if (changedText.trim() && wordOverlapCount(changedText, issueText) < 1) {
      return 'Perubahan revisi Packaging wajib menyentuh issue/perbaikan yang ditujukan, bukan berubah di bagian lain saja.';
    }
  }
  return null;
}

/**
 * Gerbang audit Packaging (kontekstual, output baru): judul bermakna dan
 * nyambung topik/hook/naskah, clickbait ringan boleh tapi janji palsu ditolak, judul tidak
 * mengulang persis teks thumbnail, thumbnail/caption/keyword/hashtag/
 * playlist bermakna tidak duplikat, mode (drama/beraktor/faceless),
 * draft user digemakan, analitik dipakai tanpa angka karangan, revisi
 * menyentuh issue. Skema simpan tetap toleran untuk output lama.
 */
export function packagingAuditViolation(
  output: PackagingOutput | null | undefined,
  facts: PackagingGateFacts = {}
): string | null {
  if (!output) return 'Output Packaging tidak tersedia.';

  const contextText = [facts.topic, facts.scriptSummary, ...(facts.hooks ?? [])]
    .filter(Boolean)
    .join(' ');
  const hasContext = significantScriptWords(contextText).length >= 2;

  for (const [index, title] of output.titles.entries()) {
    if (!meaningfulScriptText(title, 3, 12)) {
      return `Judul ${index + 1} wajib bermakna (minimal 3 kata), bukan kosong/generik.`;
    }
    if (PACKAGING_FALSE_PROMISE_PATTERN.test(title)) {
      return `Judul ${index + 1} ditolak: janji palsu/berlebihan (viral/dijamin/100%/penghasilan pasti) tidak boleh dipakai; clickbait ringan boleh.`;
    }
  }
  if (hasContext) {
    const connected = output.titles.filter(
      (title) => wordOverlapCount(title, contextText) >= 1
    ).length;
    if (connected < 3) {
      return 'Judul Packaging wajib nyambung topik/hook/naskah: minimal 3 dari 5 judul berbagi kata kunci dengan konteks video.';
    }
  }

  const seenMainText = new Set<string>();
  const seenVisual = new Set<string>();
  const seenColors = new Set<string>();
  for (const [index, concept] of output.thumbnailConcepts.entries()) {
    const mainWords = scriptWords(concept.mainText);
    if (mainWords.length === 0 || mainWords.length > 4 || concept.mainText.trim().length > 24) {
      return `Teks thumbnail konsep ${index + 1} wajib 1-4 kata dan maks 24 karakter.`;
    }
    if (!meaningfulScriptText(concept.visualElements, 3, 12)) {
      return `visualElements konsep thumbnail ${index + 1} wajib bermakna spesifik, bukan generik/kosong.`;
    }
    if (!meaningfulScriptText(concept.colors, 2, 6)) {
      return `colors konsep thumbnail ${index + 1} wajib bermakna (sebut warna/kontrasnya).`;
    }
    for (const [seen, value, label] of [
      [seenMainText, concept.mainText, 'mainText'],
      [seenVisual, concept.visualElements, 'visualElements'],
      [seenColors, concept.colors, 'colors'],
    ] as const) {
      const key = normalizeDialogueText(value);
      if (seen.has(key)) {
        return `Konsep thumbnail tidak boleh duplikat: ${label} konsep ${index + 1} sama dengan konsep sebelumnya.`;
      }
      seen.add(key);
    }
    const mainKey = normalizeDialogueText(concept.mainText);
    if (output.titles.some((title) => normalizeDialogueText(title) === mainKey)) {
      return 'Judul tidak boleh mengulang persis teks thumbnail; judul dan mainText wajib saling melengkapi.';
    }
  }

  const dupCheck = (values: readonly string[], label: string): string | null => {
    const seen = new Set<string>();
    for (const value of values) {
      const key = normalizeDialogueText(value);
      if (seen.has(key)) return `${label} Packaging tidak boleh duplikat.`;
      seen.add(key);
    }
    return null;
  };
  for (const [index, caption] of output.captions.entries()) {
    if (!meaningfulScriptText(caption, 4, 16)) {
      return `Caption ${index + 1} wajib bermakna, bukan kosong/generik.`;
    }
  }
  const captionDup = dupCheck(output.captions, 'Caption');
  if (captionDup) return captionDup;
  for (const keyword of output.keywords) {
    if (keyword.trim().length < 3 || !meaningfulScriptText(keyword, 1, 3)) {
      return 'Keyword Packaging wajib bermakna, bukan kosong/spam satu-dua huruf.';
    }
  }
  const keywordDup = dupCheck(output.keywords, 'Keyword');
  if (keywordDup) return keywordDup;
  if (hasContext) {
    const relevant = output.keywords.filter(
      (keyword) =>
        wordOverlapCount(keyword, `${contextText} ${output.titles.join(' ')}`) >= 1
    ).length;
    if (relevant < 2) {
      return 'Keyword Packaging wajib relevan topik: minimal 2 keyword berbagi kata kunci dengan topik/hook/naskah/judul.';
    }
  }
  for (const hashtag of output.hashtags) {
    if (!/^#[\p{L}\p{N}_]+$/u.test(hashtag.trim())) {
      return `Hashtag "${hashtag}" wajib format #kata tanpa spasi/simbol.`;
    }
  }
  const hashtagDup = dupCheck(
    output.hashtags.map((h) => h.toLowerCase()),
    'Hashtag'
  );
  if (hashtagDup) return hashtagDup;
  if (!meaningfulScriptText(output.playlistSuggestion, 2, 8)) {
    return 'playlistSuggestion Packaging wajib bermakna, bukan kosong/generik.';
  }

  const modeViolation = packagingDramaViolation(output, facts);
  if (modeViolation) return modeViolation;

  const draft = facts.draftTitleThumbnail;
  if (draft?.selectedTitle?.trim()) {
    const applied = output.draftApplied;
    if (!applied) {
      return 'Draft judul user tersedia: Packaging wajib draftApplied (sudut draft dipertahankan atau diubah dengan alasan), bukan mengabaikan draft.';
    }
    if (
      normalizeDialogueText(applied.draftTitleQuote) !==
        normalizeDialogueText(draft.selectedTitle) &&
      wordOverlapCount(applied.draftTitleQuote, draft.selectedTitle) < 2
    ) {
      return 'draftApplied.draftTitleQuote wajib mengutip judul draft user yang benar-benar masuk input.';
    }
    if (!meaningfulScriptText(applied.note, 4, 16)) {
      return 'draftApplied.note wajib catatan bermakna soal sudut draft yang dipertahankan/diubah.';
    }
    if (applied.disposition === 'kept_angle') {
      const echoed =
        output.titles.some((title) => wordOverlapCount(title, draft.selectedTitle) >= 2) ||
        (draft.thumbnailConcept?.mainText
          ? output.thumbnailConcepts.some(
              (concept) =>
                normalizeDialogueText(concept.mainText) ===
                normalizeDialogueText(draft.thumbnailConcept!.mainText!)
            )
          : false);
      if (!echoed) {
        return 'draftApplied kept_angle wajib benar-benar menggemakan sudut draft di judul/teks thumbnail final.';
      }
    } else if (
      !/(bertentangan|tidak ditepati|melebihi|batas|clickbait|tidak sesuai|berubah karena|melanggar|generik)/i.test(
        applied.note
      )
    ) {
      return 'draftApplied changed wajib alasan ubah eksplisit (draft bertentangan naskah/melebihi batas/clickbait/tidak sesuai).';
    }
  }

  const analytics = facts.analyticsSummary?.trim();
  if (analytics) {
    const applied = output.analyticsApplied;
    if (!applied) {
      return 'Ringkasan analitik tersedia: Packaging wajib analyticsApplied menyebut pola judul/thumbnail yang dipakai dari data itu.';
    }
    if (
      !meaningfulScriptText(applied.patternUsed, 3, 12) ||
      wordOverlapCount(applied.patternUsed, analytics) < 2
    ) {
      return 'analyticsApplied.patternUsed wajib pola yang benar-benar ada di ringkasan analitik, bukan karangan.';
    }
    if (!meaningfulScriptText(applied.note, 4, 16)) {
      return 'analyticsApplied.note wajib catatan bermakna bagaimana pola analitik diterapkan.';
    }
    const allowedNumbers = new Set(
      packagingNumbers(
        `${contextText} ${analytics} ${draft?.selectedTitle ?? ''} ${output.episodeLabel ?? ''}`
      )
    );
    const outputNumbers = packagingNumbers(
      [
        ...output.titles,
        ...output.thumbnailConcepts.map((c) => c.mainText),
        ...output.captions,
        ...output.keywords,
        ...output.hashtags,
        output.playlistSuggestion,
        applied.patternUsed,
      ].join(' ')
    );
    const invented = outputNumbers.find((n) => !allowedNumbers.has(n));
    if (invented) {
      return `Angka "${invented}" di Packaging tidak ada di ringkasan analitik/konteks; angka karangan ditolak.`;
    }
  }

  return packagingRevisionViolation(output, facts);
}

/**
 * Teks label AI/disclosure terencana yang sama dengan yang dicantumkan
 * metadata upload. Kepatuhan memeriksa teks ini benar-benar direncanakan;
 * konfirmasi label saat upload tetap gerbang QA final di Rakit Video.
 */
export const AI_DISCLOSURE_PLANNED_TEXT =
  'Label AI: Konten ini dibuat/dibantu AI (naskah, suara, dan/atau visual sintetis). Aktifkan label konten AI/sintetis saat upload.';

/** Bukti cek wajib spesifik per cek: menyebut hal yang benar-benar diperiksa. */
const COMPLIANCE_EVIDENCE_PATTERNS = {
  actorConsent: /consentConfirmed|konsen|consent|izin|persetujuan|tanpa aktor|tidak ada aktor|faceless/i,
  aiDisclosure: /label ai|disclosure|konten sintetis|sintetis|transparansi/i,
  musicLicense:
    /lisensi|license|elevenlabs|audio library|cc-by|tanpa musik|tidak ada musik/i,
} as const;
type ComplianceCheckId = keyof typeof COMPLIANCE_EVIDENCE_PATTERNS;
const COMPLIANCE_CHECK_LABELS: Record<ComplianceCheckId, string> = {
  actorConsent: 'konsen aktor',
  aiDisclosure: 'label AI/disclosure',
  musicLicense: 'lisensi musik',
};

function complianceEvidenceSpecific(
  checkId: ComplianceCheckId,
  evidence: string
): boolean {
  const cleaned = evidence
    .replace(/\[(?:simulasi mock|input contoh tes)\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 24 && COMPLIANCE_EVIDENCE_PATTERNS[checkId].test(cleaned);
}

const GENERIC_COMPLIANCE_TEXT =
  /^(sudah diperiksa|aman|semua aman|tidak ada masalah|baik|oke|ok|sesuai|beres|aman semua|tidak ditemukan masalah)[.! ]*$/i;

function meaningfulComplianceText(
  text: string | null | undefined,
  minWords = 4,
  minChars = 24
): boolean {
  const cleaned = (text ?? '')
    .replace(/\[(?:simulasi mock|input contoh tes)\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (
    cleaned.length >= minChars &&
    scriptWords(cleaned).length >= minWords &&
    !GENERIC_COMPLIANCE_TEXT.test(cleaned)
  );
}

function complianceIssueProblem(issue: {
  problem: string;
  evidence?: string;
  fix: string;
}): string | null {
  if (!meaningfulComplianceText(issue.problem, 3, 16)) {
    return 'problem issue Kepatuhan wajib bermakna dan spesifik, bukan generik.';
  }
  if (!meaningfulComplianceText(issue.evidence, 4, 24)) {
    return 'evidence issue Kepatuhan wajib ada berupa kutipan/penunjuk bagian bermasalah yang spesifik.';
  }
  if (
    !/(["“”']|section|shot|judul|thumbnail|naskah|dialog|visual|packaging|caption|keyword|hashtag|musik|label|klaim|hook|teks layar)/i.test(
      issue.evidence ?? ''
    )
  ) {
    return 'evidence issue Kepatuhan wajib mengutip atau menunjuk bagian bermasalah (section/shot/judul/thumbnail/klaim dan sejenisnya).';
  }
  if (
    !meaningfulComplianceText(issue.fix, 3, 16) ||
    !/\b(ubah|ganti|hapus|tambah|cantumkan|perbaiki|gunakan|sebutkan|catat|tulis|kurangi|hindari|jelaskan|verifikasi|ganti|sesuaikan|tandai)\b/i.test(
      issue.fix
    )
  ) {
    return 'fix issue Kepatuhan wajib perbaikan konkret bermakna (kata kerja tindakan + yang diubah).';
  }
  return null;
}

function complianceNotesProblem(notes: string): string | null {
  if (!meaningfulComplianceText(notes, 8, 40)) {
    return 'Verdict pass wajib notes bermakna menyebut bukti/bagian yang diperiksa; notes generik/kosong ditolak.';
  }
  const mentionsScript = /\b(naskah|dialog|klaim|hook|section)\b/i.test(notes);
  const mentionsVisual = /\b(visual|shot|rencana produksi|storyboard|gambar kunci)\b/i.test(notes);
  const mentionsPackaging = /\b(packaging|judul|thumbnail|caption)\b/i.test(notes);
  if (!mentionsScript || !mentionsVisual || !mentionsPackaging) {
    return 'Verdict pass wajib notes menyebut bagian naskah, visual, dan packaging yang benar-benar diperiksa.';
  }
  return null;
}

export const complianceOut = z
  .object({
    verdict: VerdictTypeSchema,
    issues: z.array(
      z.object({
        severity: IssueSeveritySchema,
        relatedAgent: RevisableAgentIdSchema,
        problem: z.string(),
        evidence: z.string(),
        fix: z.string(),
      })
    ),
    /**
     * Cek wajib konsen aktor + label AI/disclosure + lisensi musik.
     * Opsional di skema simpan (output lama), tetapi gerbang kontekstual
     * (complianceGateViolation, dipakai server & pipeline) mewajibkannya:
     * pass tanpa checks/bukti spesifik ditolak.
     */
    checks: ComplianceChecksSchema.optional(),
    /** Bukti tiga bagian paket diperiksa; wajib di gerbang kontekstual. */
    reviewedParts: ComplianceReviewedPartsSchema.optional(),
    sensitiveNicheCheck: ComplianceSensitiveNicheCheckSchema.optional(),
    claimReviews: z.array(ComplianceClaimReviewSchema).max(20).optional(),
    openingSimilarity: ComplianceOpeningSimilaritySchema.optional(),
    similarityRisks: z.array(SimilarityRiskSchema).optional(),
    notes: z.string(),
  })
  .superRefine((val, ctx) => {
    if (val.checks) {
      (Object.keys(COMPLIANCE_EVIDENCE_PATTERNS) as ComplianceCheckId[]).forEach(
        (checkId) => {
          const check = val.checks![checkId];
          if (val.verdict === 'pass' && check.status === 'fail') {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Verdict pass ditolak: cek ${COMPLIANCE_CHECK_LABELS[checkId]} berstatus fail.`,
              path: ['checks', checkId, 'status'],
            });
          }
          if (
            val.verdict === 'pass' &&
            !complianceEvidenceSpecific(checkId, check.evidence)
          ) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Verdict pass ditolak: bukti cek ${COMPLIANCE_CHECK_LABELS[checkId]} wajib spesifik menyebut yang diperiksa, bukan generik.`,
              path: ['checks', checkId, 'evidence'],
            });
          }
        }
      );
    }
    val.issues.forEach((issue, index) => {
      const problem = complianceIssueProblem(issue);
      if (problem) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Issue ${index + 1}: ${problem}`,
          path: ['issues', index],
        });
      }
    });
    if (val.verdict === 'pass') {
      const notesProblem = complianceNotesProblem(val.notes);
      if (notesProblem) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: notesProblem,
          path: ['notes'],
        });
      }
    }
    if (val.verdict === 'pass' && val.issues.some((i) => i.severity !== 'low')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Verdict pass tidak boleh memiliki issue severity medium/high.',
        path: ['issues'],
      });
    }
    if (val.verdict === 'revise' && val.issues.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Verdict revise wajib memiliki minimal satu issue.',
        path: ['issues'],
      });
    }
    if (val.verdict === 'reject' && !val.issues.some((i) => i.severity === 'high')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Verdict reject wajib memiliki minimal satu issue dengan severity high.',
        path: ['issues'],
      });
    }
  });
export type ComplianceOutput = z.infer<typeof complianceOut>;
export type { ComplianceChecks };

/** Fakta aktor untuk cek konsen Kepatuhan (tanpa foto/voiceId). */
export interface ComplianceActorFact {
  actorId: string;
  characterName?: string;
  consentConfirmed: boolean;
}

export interface ComplianceRecentVideoFact {
  title: string;
  hook?: string;
  openingPattern?: string;
}

export interface ComplianceGateFacts {
  actors?: readonly ComplianceActorFact[] | null;
  /** Teks label AI/disclosure terencana; kosong = disclosure belum beres. */
  aiDisclosurePlannedText?: string | null;
  /** Output Sutradara untuk menurunkan rute lisensi musik yang direncanakan. */
  visual?: VisualOutput | null;
  /** Paket yang diperiksa, untuk bukti reviewedParts/issue/klaim. */
  script?: ScriptwriterOutput | null;
  packaging?: PackagingOutput | null;
  topic?: string | null;
  researchSummary?: string | null;
  recentVideos?: readonly ComplianceRecentVideoFact[] | null;
  activeStyleReferenceIds?: readonly string[] | null;
  styleActive?: boolean;
  sensitiveNiche?: boolean;
}

type MusicLicenseRoute =
  | { kind: 'none' }
  | { kind: 'elevenlabs_plan'; direction: string }
  | { kind: 'licensed_source'; source: string }
  | { kind: 'unresolved'; source: string };

/**
 * Rute lisensi musik pada tahap rencana. Musik ElevenLabs yang direncanakan
 * beres sebagai rute (bukti ID+tanggal dicatat saat audio benar-benar dibuat
 * dan digerbang QA final); musik dari sumber lain wajib menyebut lisensinya;
 * musik tanpa rute lisensi = belum beres.
 */
function deriveMusicLicenseRoute(visual: VisualOutput | null | undefined): MusicLicenseRoute {
  const plan = visual?.productionPlan;
  if (plan) {
    if (!plan.audio.music) return { kind: 'none' };
    const direction = plan.shots[0]?.musicDirection?.trim() ?? '';
    if (direction.replace(/\[(?:simulasi mock|input contoh tes)\]/gi, '').trim().length < 8) {
      return { kind: 'unresolved', source: direction || 'musicDirection kosong' };
    }
    return { kind: 'elevenlabs_plan', direction };
  }
  for (const shot of visual?.shotList ?? []) {
    const text = `${shot.visual} ${shot.assetSource}`;
    if (!/musik|music|lagu|soundtrack|backsound/i.test(text)) continue;
    if (/lisensi|berlisensi|audio library|cc-by|elevenlabs|royalty/i.test(text)) {
      return { kind: 'licensed_source', source: shot.assetSource };
    }
    return { kind: 'unresolved', source: shot.assetSource };
  }
  return { kind: 'none' };
}

function complianceScriptText(script: ScriptwriterOutput | null | undefined): string {
  if (!script) return '';
  return [
    ...script.hooks,
    ...script.script.flatMap((s) => [s.section, s.narration, s.onScreenText]),
    script.cta,
    ...(script.factualClaims ?? []).flatMap((c) => [c.claim, c.evidenceRef ?? '']),
  ].join(' ');
}

function complianceVisualText(visual: VisualOutput | null | undefined): string {
  if (!visual) return '';
  const plan = visual.productionPlan;
  return [
    ...visual.shotList.flatMap((s) => [s.visual, s.assetSource]),
    visual.voiceDirection,
    ...visual.editingGuide,
    ...visual.variationNotes,
    ...(plan
      ? [
          plan.title,
          plan.genre,
          ...(plan.shots ?? []).flatMap((s) => [
            s.location,
            s.emotion,
            s.action,
            s.camera,
            s.keyframePrompt,
            s.imageToVideoPrompt,
            s.musicDirection,
            s.subtitleText,
            ...(s.dialogue ?? []).map((d) => d.text),
          ]),
        ]
      : []),
  ].join(' ');
}

function compliancePackagingText(packaging: PackagingOutput | null | undefined): string {
  if (!packaging) return '';
  return [
    ...packaging.titles,
    ...packaging.thumbnailConcepts.flatMap((c) => [
      c.mainText,
      c.visualElements,
      c.colors,
      c.actorFace ?? '',
    ]),
    ...packaging.captions,
    ...packaging.keywords,
    ...packaging.hashtags,
    packaging.playlistSuggestion,
    packaging.episodeLabel ?? '',
  ].join(' ');
}

const PERSONAL_ADVICE_PATTERN =
  /\b(kamu|anda|lo|elu)\b[^.!?]{0,80}\b(harus|wajib|sebaiknya|perlu|jangan)\b[^.!?]{0,80}\b(minum obat|dosis|obat ini|terapi|diagnosis|investasi|beli saham|jual saham|pinjaman|gugat|tanda tangan kontrak|asuransi)\b|\b(saran|rekomendasi) (saya|kami) untuk (kondisi|keuangan|kasus) (kamu|anda)\b|\bdiagnosis (kamu|anda) (adalah|ialah)\b/i;

const FALSE_PROMISE_PATTERN =
  /\b(pasti viral|dijamin viral|100%\s*(pasti|viral|berhasil)|penghasilan pasti|cuan pasti|auto kaya|dijamin berhasil)\b/i;

function complianceReviewedPartsViolation(
  output: ComplianceOutput,
  facts: ComplianceGateFacts
): string | null {
  const reviewed = output.reviewedParts;
  if (!reviewed) {
    return 'Output Kepatuhan wajib reviewedParts: bukti bagian naskah, visual, dan packaging yang benar-benar diperiksa.';
  }
  const parts: Array<[keyof typeof reviewed, string, string]> = [
    ['script', 'naskah', complianceScriptText(facts.script)],
    ['visual', 'visual', complianceVisualText(facts.visual)],
    ['packaging', 'packaging', compliancePackagingText(facts.packaging)],
  ];
  for (const [key, label, sourceText] of parts) {
    const evidence = reviewed[key];
    if (!meaningfulComplianceText(evidence, 5, 32)) {
      return `reviewedParts.${key} wajib bukti bermakna bagian ${label} yang diperiksa, bukan generik.`;
    }
    if (sourceText.trim() && wordOverlapCount(evidence, sourceText) < 2) {
      return `reviewedParts.${key} wajib menyebut isi ${label} yang benar-benar ada di paket (kata kunci/kutipan bagian itu), bukan klaim memeriksa saja.`;
    }
  }
  return null;
}

function complianceClaimReviewsViolation(
  output: ComplianceOutput,
  facts: ComplianceGateFacts
): string | null {
  const claims = facts.script?.factualClaims;
  if (!facts.script) return null;
  if (!claims || claims.length === 0) {
    return output.verdict === 'pass'
      ? 'Verdict pass ditolak: naskah tanpa buku klaim factualClaims; klaim faktual belum ditandai basisnya.'
      : null;
  }
  const reviews = output.claimReviews;
  if (!reviews || reviews.length === 0) {
    return 'Kepatuhan wajib claimReviews: tiap klaim buku klaim Penulis dinilai terhadap riset/basisnya.';
  }
  for (const [index, claim] of claims.entries()) {
    const review = reviews.find(
      (r) =>
        normalizeDialogueText(r.claim) === normalizeDialogueText(claim.claim) ||
        wordOverlapCount(r.claim, claim.claim) >=
          Math.min(3, Math.max(1, significantScriptWords(claim.claim).length))
    );
    if (!review) {
      return `claimReviews wajib mencakup klaim ${index + 1} buku klaim Penulis ("${claim.claim.slice(0, 80)}").`;
    }
    if (review.basis !== claim.basis) {
      return `claimReviews klaim ${index + 1} basisnya wajib sama dengan buku klaim (${claim.basis}), bukan diganti diam-diam.`;
    }
    if (!meaningfulComplianceText(review.evidence, 4, 24)) {
      return `claimReviews klaim ${index + 1} wajib evidence bermakna, bukan generik.`;
    }
    if (claim.basis === 'research') {
      if (review.status !== 'supported') {
        return `claimReviews klaim ${index + 1} basis research wajib status supported bila dinilai berdasar riset.`;
      }
      const researchText = `${facts.researchSummary ?? ''} ${claim.evidenceRef ?? ''}`;
      if (!facts.researchSummary?.trim()) {
        return output.verdict === 'pass'
          ? `Verdict pass ditolak: klaim ${index + 1} basis research tetapi ringkasan riset tidak tersedia untuk dibandingkan.`
          : null;
      }
      if (/bukti belum cukup|perlu verifikasi|belum terverifikasi/i.test(claim.evidenceRef ?? '')) {
        return output.verdict === 'pass'
          ? `Verdict pass ditolak: klaim ${index + 1} basis research tetapi evidenceRef menyatakan bukti belum cukup.`
          : null;
      }
      if (wordOverlapCount(review.evidence, researchText) < 2) {
        return `claimReviews klaim ${index + 1} evidence wajib terkait bukti riset/evidenceRef yang benar-benar ada.`;
      }
    }
    if (claim.basis === 'needs_verification') {
      if (review.status !== 'needs_verification') {
        return `claimReviews klaim ${index + 1} basis needs_verification wajib status needs_verification, bukan dianggap supported.`;
      }
      if (!/perlu verifikasi|bukti belum cukup|belum terverifikasi/i.test(review.evidence)) {
        return `claimReviews klaim ${index + 1} wajib evidence menyatakan perlu verifikasi/bukti belum cukup secara eksplisit.`;
      }
      if (output.verdict === 'pass') {
        const flaggedInNotes = /perlu verifikasi|bukti belum cukup|belum terverifikasi/i.test(
          output.notes
        );
        const flaggedInIssue = output.issues.some(
          (issue) =>
            issue.severity === 'low' &&
            /perlu verifikasi|bukti belum cukup|belum terverifikasi/i.test(
              `${issue.problem} ${issue.evidence} ${issue.fix}`
            )
        );
        if (!flaggedInNotes || !flaggedInIssue) {
          return `Verdict pass ditolak: klaim ${index + 1} needs_verification tidak boleh lolos diam-diam; wajib ditandai eksplisit di notes dan issue low.`;
        }
      }
    }
    if (claim.basis === 'fiction') {
      if (review.status !== 'fiction') {
        return `claimReviews klaim ${index + 1} basis fiction wajib status fiction (dialog fiksi, bukan klaim faktual).`;
      }
      if (!/fiksi|dialog|adegan|drama/i.test(review.evidence)) {
        return `claimReviews klaim ${index + 1} evidence wajib menyebut fiksi/dialog adegan.`;
      }
    }
  }
  return null;
}

function complianceSensitiveViolation(
  output: ComplianceOutput,
  facts: ComplianceGateFacts
): string | null {
  const packageText = `${complianceScriptText(facts.script)} ${compliancePackagingText(facts.packaging)}`;
  const personalAdvice = PERSONAL_ADVICE_PATTERN.test(packageText);
  const check = output.sensitiveNicheCheck;
  if (facts.sensitiveNiche) {
    if (!check) {
      return 'Niche sensitif: Kepatuhan wajib sensitiveNicheCheck terstruktur (edukasi/analisis bersumber, bukan saran personal).';
    }
    if (!meaningfulComplianceText(check.evidence, 5, 32)) {
      return 'sensitiveNicheCheck.evidence wajib bermakna menyebut framing edukasi/analisis dan sumbernya.';
    }
    if (output.verdict === 'pass') {
      if (check.status !== 'pass' || !['education', 'analysis'].includes(check.framing)) {
        return 'Verdict pass ditolak: niche sensitif wajib framing education/analysis berstatus pass, bukan saran personal.';
      }
      if (!/edukasi|analisis|bersumber|sumber|penjelasan umum/i.test(check.evidence)) {
        return 'Verdict pass ditolak: sensitiveNicheCheck.evidence wajib menyebut edukasi/analisis bersumber.';
      }
    }
  }
  if (personalAdvice && output.verdict === 'pass') {
    return 'Verdict pass ditolak: terdeteksi saran personal pada naskah/packaging; niche sensitif hanya boleh edukasi/analisis bersumber.';
  }
  if (check?.framing === 'personal_advice' && output.verdict === 'pass') {
    return 'Verdict pass ditolak: sensitiveNicheCheck menyatakan framing personal_advice.';
  }
  return null;
}

function complianceSimilarityViolation(
  output: ComplianceOutput,
  facts: ComplianceGateFacts
): string | null {
  const activeIds = (facts.activeStyleReferenceIds ?? []).filter(Boolean);
  if (facts.styleActive || activeIds.length > 0) {
    const risks = output.similarityRisks;
    if (!risks || risks.length === 0) {
      return 'Profil Gaya aktif: Kepatuhan wajib similarityRisks risiko kemiripan gaya.';
    }
    const seen = new Set<string>();
    for (const [index, risk] of risks.entries()) {
      if (!meaningfulComplianceText(risk.reason, 5, 32)) {
        return `similarityRisks ${index + 1} wajib reason bermakna, bukan generik.`;
      }
      if (activeIds.length > 0 && !activeIds.includes(risk.referenceId)) {
        return `similarityRisks ${index + 1} referenceId wajib salah satu referensi gaya aktif (${activeIds.join(', ')}).`;
      }
      if (seen.has(risk.referenceId)) {
        return 'similarityRisks tidak boleh duplikat referenceId yang sama.';
      }
      seen.add(risk.referenceId);
    }
  }

  const recent = (facts.recentVideos ?? []).slice(0, 3);
  if (recent.length > 0) {
    const opening = output.openingSimilarity;
    if (!opening) {
      return 'recentVideos tersedia: Kepatuhan wajib openingSimilarity terstruktur membandingkan pola pembuka dengan video terakhir.';
    }
    const expectedTitles = recent.map((video) => video.title);
    const compared = opening.comparedTitles.map((title) => normalizeDialogueText(title));
    const missing = expectedTitles.filter(
      (title) => !compared.includes(normalizeDialogueText(title))
    );
    if (missing.length > 0) {
      return `openingSimilarity.comparedTitles wajib menyebut judul video terakhir yang dibandingkan (${missing.join('; ')}).`;
    }
    if (!meaningfulComplianceText(opening.evidence, 5, 32)) {
      return 'openingSimilarity.evidence wajib bermakna menyebut pola pembuka yang dibandingkan.';
    }
    const recentText = recent
      .flatMap((video) => [video.title, video.hook ?? '', video.openingPattern ?? ''])
      .join(' ');
    const openingText = `${facts.script?.hooks?.[0] ?? ''} ${facts.script?.script?.[0]?.narration ?? ''}`;
    if (
      wordOverlapCount(opening.evidence, `${recentText} ${openingText}`) < 2
    ) {
      return 'openingSimilarity.evidence wajib terkait hook/pola pembuka video terakhir atau pembuka naskah ini.';
    }
    if (opening.status === 'not_applicable') {
      return 'openingSimilarity.status tidak boleh not_applicable bila recentVideos tersedia.';
    }
    if (
      opening.status === 'similar' &&
      output.verdict === 'pass' &&
      !output.issues.some((issue) =>
        /kemiripan|pembuka|opening|repetitif/i.test(
          `${issue.problem} ${issue.evidence} ${issue.fix}`
        )
      )
    ) {
      return 'Verdict pass ditolak: pola pembuka mirip video terakhir wajib ditandai issue kemiripan pembuka, bukan lolos diam-diam.';
    }
  }
  return null;
}

function complianceMusicRouteViolation(
  evidence: string,
  route: MusicLicenseRoute
): string | null {
  const text = evidence.toLowerCase();
  if (route.kind === 'none') {
    if (!/tanpa musik|tidak ada musik|no music/.test(text)) {
      return 'Verdict pass ditolak: rencana tanpa musik, bukti lisensi musik wajib menyatakan tanpa/tidak ada musik.';
    }
    if (/elevenlabs|audio library|cc-by/.test(text)) {
      return 'Verdict pass ditolak: bukti lisensi musik menyebut rute ElevenLabs/Audio Library/CC-BY padahal rencana tanpa musik.';
    }
    return null;
  }
  if (route.kind === 'elevenlabs_plan') {
    if (!/elevenlabs/.test(text)) {
      return 'Verdict pass ditolak: musik direncanakan lewat ElevenLabs, bukti lisensi musik wajib menyebut ElevenLabs.';
    }
    if (!/(id|tanggal|bukti lisensi|dicatat|catat)/.test(text)) {
      return 'Verdict pass ditolak: bukti lisensi musik ElevenLabs wajib menyebut pencatatan ID+tanggal/bukti lisensi saat audio dibuat.';
    }
    if (/audio library|cc-by/.test(text)) {
      return 'Verdict pass ditolak: bukti lisensi musik menyebut Audio Library/CC-BY padahal rute rencana ElevenLabs.';
    }
    return null;
  }
  if (route.kind === 'licensed_source') {
    const source = route.source.toLowerCase();
    if (/audio library/.test(source) && !/audio library|youtube audio/.test(text)) {
      return 'Verdict pass ditolak: sumber musik YouTube Audio Library, bukti lisensi wajib menyebut rute itu.';
    }
    if (/cc-by/.test(source) && !/cc-by/.test(text)) {
      return 'Verdict pass ditolak: sumber musik CC-BY, bukti lisensi wajib menyebut CC-BY dan kreditnya.';
    }
    if (/elevenlabs/.test(source) && !/elevenlabs/.test(text)) {
      return 'Verdict pass ditolak: sumber musik ElevenLabs, bukti lisensi wajib menyebut ElevenLabs.';
    }
    if (
      !/audio library|cc-by|elevenlabs/.test(source) &&
      wordOverlapCount(evidence, route.source) < 2
    ) {
      return 'Verdict pass ditolak: bukti lisensi musik wajib menyebut sumber lisensi yang benar-benar ada di rencana visual.';
    }
  }
  return null;
}

/**
 * Gerbang Kepatuhan kontekstual: verdict pass hanya bila konsen aktor,
 * label AI/disclosure, dan lisensi musik benar-benar beres menurut fakta
 * input (bukan klaim model) dan checks menyebut bukti spesifiknya.
 * Mengembalikan pesan pelanggaran pertama, atau null bila lulus.
 */
export function complianceGateViolation(
  output: ComplianceOutput | null | undefined,
  facts: ComplianceGateFacts
): string | null {
  if (!output) return 'Output Kepatuhan tidak tersedia.';
  const checks = output.checks;
  if (!checks) {
    return 'Output Kepatuhan wajib berisi checks konsen aktor, label AI/disclosure, dan lisensi musik dengan bukti spesifik; pass generik tanpa checks ditolak.';
  }
  const reviewedViolation = complianceReviewedPartsViolation(output, facts);
  if (reviewedViolation) return reviewedViolation;
  for (const [index, issue] of output.issues.entries()) {
    const issueProblem = complianceIssueProblem(issue);
    if (issueProblem) return `Issue ${index + 1}: ${issueProblem}`;
    const packageText = `${complianceScriptText(facts.script)} ${complianceVisualText(facts.visual)} ${compliancePackagingText(facts.packaging)}`;
    if (
      packageText.trim() &&
      wordOverlapCount(issue.evidence, packageText) < 2 &&
      !/(section|shot|judul|thumbnail)\s*\d+/i.test(issue.evidence)
    ) {
      return `Issue ${index + 1}: evidence wajib mengutip/menunjuk isi paket yang benar-benar ada, bukan karangan.`;
    }
  }
  const claimViolation = complianceClaimReviewsViolation(output, facts);
  if (claimViolation) return claimViolation;
  const sensitiveViolation = complianceSensitiveViolation(output, facts);
  if (sensitiveViolation) return sensitiveViolation;
  const similarityViolation = complianceSimilarityViolation(output, facts);
  if (similarityViolation) return similarityViolation;
  if (output.verdict !== 'pass') return null;

  const notesProblem = complianceNotesProblem(output.notes);
  if (notesProblem) return notesProblem;
  const packageText = `${complianceScriptText(facts.script)} ${complianceVisualText(facts.visual)} ${compliancePackagingText(facts.packaging)}`;
  if (packageText.trim() && wordOverlapCount(output.notes, packageText) < 2) {
    return 'Verdict pass ditolak: notes wajib menyebut isi paket yang benar-benar diperiksa, bukan generik panjang.';
  }
  // Clickbait ringan boleh; yang ditolak hanya janji palsu di judul.
  const falsePromiseTitle = (facts.packaging?.titles ?? []).find((title) =>
    FALSE_PROMISE_PATTERN.test(title)
  );
  if (falsePromiseTitle) {
    return `Verdict pass ditolak: judul "${falsePromiseTitle.slice(0, 80)}" berisi janji palsu; clickbait ringan boleh, janji viral/pasti tidak.`;
  }

  const actors = facts.actors ?? [];
  const consentCheck = checks.actorConsent;
  if (actors.length > 0) {
    const unconsented = actors.filter((actor) => actor.consentConfirmed !== true);
    if (unconsented.length > 0) {
      return `Verdict pass ditolak: konsen aktor ${unconsented
        .map((actor) => actor.characterName ?? actor.actorId)
        .join(', ')} belum terkonfirmasi (consentConfirmed bukan true).`;
    }
    if (consentCheck.status !== 'pass') {
      return 'Verdict pass ditolak: run beraktor wajib cek konsen aktor berstatus pass, bukan fail/not_applicable.';
    }
  } else if (consentCheck.status === 'fail') {
    return 'Verdict pass ditolak: cek konsen aktor berstatus fail.';
  }
  if (!complianceEvidenceSpecific('actorConsent', consentCheck.evidence)) {
    return 'Verdict pass ditolak: bukti cek konsen aktor wajib spesifik (sebut aktor dan consentConfirmed-nya, atau nyatakan tanpa aktor).';
  }
  if (actors.length > 0) {
    const unnamed = actors.filter(
      (actor) =>
        !consentCheck.evidence
          .toLowerCase()
          .includes((actor.characterName ?? actor.actorId).toLowerCase())
    );
    if (unnamed.length > 0) {
      return `Verdict pass ditolak: bukti konsen wajib menyebut nama aktor ${unnamed
        .map((actor) => actor.characterName ?? actor.actorId)
        .join(', ')}.`;
    }
  }

  const plannedText = facts.aiDisclosurePlannedText?.trim() ?? '';
  if (!/label ai|disclosure|sintetis/i.test(plannedText)) {
    return 'Verdict pass ditolak: label AI/disclosure belum beres (teks disclosure terencana tidak tersedia pada input Kepatuhan).';
  }
  if (checks.aiDisclosure.status !== 'pass') {
    return 'Verdict pass ditolak: cek label AI/disclosure wajib berstatus pass untuk konten berbantuan AI.';
  }
  if (!complianceEvidenceSpecific('aiDisclosure', checks.aiDisclosure.evidence)) {
    return 'Verdict pass ditolak: bukti cek label AI/disclosure wajib spesifik menyebut teks label/disclosure yang direncanakan.';
  }
  if (
    !normalizeDialogueText(checks.aiDisclosure.evidence).includes(
      normalizeDialogueText(plannedText)
    )
  ) {
    return 'Verdict pass ditolak: bukti label AI wajib mengutip teks disclosure terencana persis.';
  }

  const musicRoute = deriveMusicLicenseRoute(facts.visual);
  const musicCheck = checks.musicLicense;
  if (musicRoute.kind === 'unresolved') {
    return `Verdict pass ditolak: lisensi musik belum beres (sumber/rute musik "${musicRoute.source.slice(0, 120)}" tanpa keterangan lisensi).`;
  }
  if (musicRoute.kind === 'none') {
    if (musicCheck.status === 'fail') {
      return 'Verdict pass ditolak: cek lisensi musik berstatus fail.';
    }
  } else if (musicCheck.status !== 'pass') {
    return 'Verdict pass ditolak: musik direncanakan, cek lisensi musik wajib berstatus pass dengan rute lisensinya.';
  }
  if (!complianceEvidenceSpecific('musicLicense', musicCheck.evidence)) {
    return 'Verdict pass ditolak: bukti cek lisensi musik wajib spesifik menyebut rute lisensi (mis. ElevenLabs/YouTube Audio Library/CC-BY) atau ketiadaan musik.';
  }
  const musicRouteViolation = complianceMusicRouteViolation(
    musicCheck.evidence,
    musicRoute
  );
  if (musicRouteViolation) return musicRouteViolation;
  return null;
}

export interface OrchestratorGateFacts {
  /** Topik run yang wajib tercermin di ringkasan akhir. */
  topic?: string | null;
  /** Langkah yang dilewati apa adanya dari input Orkestrator. */
  skippedSteps?: readonly string[] | null;
  /** True bila Orkestrator berjalan di provider Mock/simulasi lokal. */
  isMockSimulation?: boolean;
  stepStatuses?: Record<string, string> | null;
  complianceSkipped?: boolean;
  complianceOutput?: ComplianceOutput | null;
  scriptOutput?: ScriptwriterOutput | null;
  visualOutput?: VisualOutput | null;
  packagingOutput?: PackagingOutput | null;
  actors?: readonly ActorProfile[] | null;
  /** Mode konten eksplisit run; menang atas aktor/kata kunci. */
  contentMode?: ContentMode | null;
  targetPlatform?: string | null;
  targetDuration?: string | null;
  /** Fakta audit Penulis (riset/gaya/revisi/memori) bila pemanggil punya. */
  scriptwriterFacts?: ScriptwriterGateFacts | null;
  aiDisclosurePlannedText?: string | null;
  researchSummary?: string | null;
  recentVideos?: readonly ComplianceRecentVideoFact[] | null;
  activeStyleReferenceIds?: readonly string[] | null;
  styleActive?: boolean;
  sensitiveNiche?: boolean;
}

/**
 * Checklist kelayakan Orkestrator: ready/completed hanya bila langkah wajib
 * selesai, Kepatuhan tidak dilewati dan pass dengan checks beres, rencana
 * produksi lengkap bila beraktor, dan pacing/dialog lolos gerbang existing.
 * Mengembalikan daftar penghambat konkret (kosong = layak ready).
 */
export function orchestratorReadinessBlockers(
  facts: OrchestratorGateFacts
): string[] {
  const blockers: string[] = [];
  const statuses = facts.stepStatuses ?? {};
  const stepDone = (stepId: string, output: unknown): boolean =>
    statuses[stepId] ? statuses[stepId] === 'done' : Boolean(output);

  if (facts.isMockSimulation) {
    blockers.push(
      '[SIMULASI MOCK] Hasil simulasi; wajib ditinjau manual sebelum publikasi.'
    );
  }

  if (!stepDone('scriptwriter', facts.scriptOutput)) {
    blockers.push('Langkah Penulis Naskah belum selesai.');
  }
  if (!stepDone('visual', facts.visualOutput)) {
    blockers.push('Langkah Sutradara & Editor AI belum selesai.');
  }
  if (!stepDone('packaging', facts.packagingOutput)) {
    blockers.push('Langkah Packaging belum selesai.');
  }

  const complianceSkipped =
    facts.complianceSkipped === true || statuses.compliance === 'skipped';
  if (complianceSkipped) {
    blockers.push(
      'Kepatuhan dilewati (belum diperiksa Kepatuhan); run tidak boleh ready/completed.'
    );
  } else if (statuses.compliance && statuses.compliance !== 'done') {
    blockers.push('Langkah Kepatuhan belum selesai; run tidak boleh ready/completed.');
  } else if (!facts.complianceOutput) {
    blockers.push('Output Kepatuhan tidak tersedia; run tidak boleh ready/completed.');
  } else if (facts.complianceOutput.verdict !== 'pass') {
    blockers.push(
      `Verdict Kepatuhan bukan pass (${facts.complianceOutput.verdict}); paket belum layak ready.`
    );
  } else {
    const actors = facts.actors ?? [];
    const gateViolation = complianceGateViolation(facts.complianceOutput, {
      actors: actors.map((actor) => ({
        actorId: actor.id,
        characterName: actor.characterName,
        consentConfirmed: actor.consentConfirmed === true,
      })),
      aiDisclosurePlannedText:
        facts.aiDisclosurePlannedText ?? AI_DISCLOSURE_PLANNED_TEXT,
      visual: facts.visualOutput,
      script: facts.scriptOutput,
      packaging: facts.packagingOutput,
      researchSummary: facts.researchSummary,
      recentVideos: facts.recentVideos,
      activeStyleReferenceIds: facts.activeStyleReferenceIds,
      styleActive: facts.styleActive,
      sensitiveNiche: facts.sensitiveNiche,
    });
    if (gateViolation) blockers.push(gateViolation);
  }

  const script = facts.scriptOutput;
  const actors = facts.actors ?? [];
  if (script) {
    // Satu gerbang audit Penulis yang sama dengan server/pipeline.
    const scriptViolation = scriptDramaViolation(
      script,
      actors.map((actor) => actor.id),
      {
        ...facts.scriptwriterFacts,
        contentMode: facts.contentMode ?? facts.scriptwriterFacts?.contentMode,
        targetPlatform: facts.targetPlatform ?? facts.scriptwriterFacts?.targetPlatform,
        targetDuration: facts.targetDuration ?? facts.scriptwriterFacts?.targetDuration,
      }
    );
    if (scriptViolation) blockers.push(scriptViolation);
  }
  if (facts.visualOutput) {
    const visualViolation = visualAuditViolation(facts.visualOutput, {
      script,
      actors,
      targetPlatform: facts.targetPlatform,
    });
    if (visualViolation) blockers.push(visualViolation);
  }
  if (actors.length > 0) {
    const visual = facts.visualOutput ?? undefined;
    const planCheck = validateProductionPlanForActors(actors, visual);
    if (!planCheck.ok) blockers.push(planCheck.reason);
    const pacingCheck = validateProductionPlanPacing(visual, facts.targetPlatform);
    if (!pacingCheck.ok) blockers.push(pacingCheck.reason);
    const dialogueCheck = validateProductionPlanDialogue(script ?? undefined, visual);
    if (!dialogueCheck.ok) blockers.push(dialogueCheck.reason);
    const promptCheck = validateProductionPlanPrompts(visual);
    if (!promptCheck.ok) blockers.push(promptCheck.reason);
  }
  return blockers;
}

const ORCHESTRATOR_STEP_LABELS: Record<string, string> = {
  researcher: 'Periset',
  scriptwriter: 'Penulis Naskah',
  visual: 'Sutradara & Editor AI',
  packaging: 'Packaging',
  compliance: 'Kepatuhan',
  orchestrator: 'Orkestrator',
};

const GENERIC_ORCHESTRATOR_SUMMARY =
  /^(ringkasan|paket|video|konten|hasil)(nya)?\s+(sudah\s+)?(lengkap|siap|baik|bagus|aman|beres|sesuai|oke|ok)[.! ]*$/i;

const ORCHESTRATOR_PIPELINE_COMMAND =
  /\b(jalankan ulang|ulangi|rerun|restart|mulai ulang)\b[^.]{0,60}\b(pipeline|langkah|agent|penulis|sutradara|packaging|kepatuhan|orkestrator)\b|\b(ubah|atur ulang|ganti|pindahkan|lewati|skip)\b[^.]{0,60}\b(urutan|alur|pipeline|langkah)\b|\b(mulai|lanjutkan|kembali)\b[^.]{0,40}\b(dari|ke)\s+(langkah|agent)\b/i;

function orchestratorScriptText(facts: OrchestratorGateFacts): string {
  const script = facts.scriptOutput;
  if (!script) return '';
  return [
    ...(script.hooks ?? []),
    ...(script.script ?? []).flatMap((section) => [
      section.section,
      section.narration,
      section.onScreenText,
      ...(section.dialogue ?? []).map((line) => `${line.text} ${line.emotion}`),
    ]),
    script.cta,
  ]
    .filter(Boolean)
    .join(' ');
}

function orchestratorVisualText(facts: OrchestratorGateFacts): string {
  const visual = facts.visualOutput;
  if (!visual) return '';
  return [
    ...(visual.shotList ?? []).flatMap((shot) => [shot.visual, shot.assetSource]),
    visual.voiceDirection,
    ...(visual.editingGuide ?? []),
    ...(visual.variationNotes ?? []),
    ...(visual.productionPlan?.shots ?? []).flatMap((shot) => [
      shot.location,
      shot.emotion,
      shot.action,
      shot.camera,
      shot.subtitleText,
      ...(shot.dialogue ?? []).map((line) => line.text),
    ]),
  ]
    .filter(Boolean)
    .join(' ');
}

function orchestratorPackagingText(facts: OrchestratorGateFacts): string {
  const packaging = facts.packagingOutput;
  if (!packaging) return '';
  return [
    ...(packaging.titles ?? []),
    ...(packaging.thumbnailConcepts ?? []).flatMap((concept) => [
      concept.mainText,
      concept.visualElements,
      concept.colors,
      concept.actorFace,
    ]),
    ...(packaging.captions ?? []),
    ...(packaging.keywords ?? []),
    ...(packaging.hashtags ?? []),
    packaging.playlistSuggestion,
    packaging.episodeLabel,
  ]
    .filter(Boolean)
    .join(' ');
}

function orchestratorSkippedSteps(facts: OrchestratorGateFacts): string[] {
  const skipped = new Set<string>(facts.skippedSteps ?? []);
  for (const [stepId, status] of Object.entries(facts.stepStatuses ?? {})) {
    if (status === 'skipped') skipped.add(stepId);
  }
  if (facts.complianceSkipped) skipped.add('compliance');
  // Periset memang opsional (includeResearch=false); yang wajib dinyatakan
  // adalah langkah paket wajib yang dilewati.
  return [...skipped].filter((stepId) =>
    ['scriptwriter', 'visual', 'packaging', 'compliance'].includes(stepId)
  );
}

function orchestratorBlockerMatches(outputBlocker: string, actualBlocker: string): boolean {
  const outputNorm = normalizeDialogueText(outputBlocker);
  const actualNorm = normalizeDialogueText(actualBlocker);
  if (!outputNorm || !actualNorm) return false;
  if (outputNorm === actualNorm || outputNorm.includes(actualNorm) || actualNorm.includes(outputNorm)) {
    return true;
  }
  const outputWords = new Set(significantScriptWords(outputBlocker));
  const actualWords = new Set(significantScriptWords(actualBlocker));
  const overlap = [...outputWords].filter((word) => actualWords.has(word)).length;
  const smaller = Math.min(outputWords.size, actualWords.size);
  return overlap >= 3 && smaller > 0 && overlap / smaller >= 0.65;
}

function orchestratorSummaryViolation(
  output: OrchestratorOutput,
  facts: OrchestratorGateFacts,
  actualBlockers: readonly string[]
): string | null {
  const summary = output.finalSummary ?? '';
  const cleaned = summary
    .replace(/\[(?:simulasi mock|input contoh tes)\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    !meaningfulScriptText(summary, 14, 80) ||
    GENERIC_ORCHESTRATOR_SUMMARY.test(cleaned)
  ) {
    return 'finalSummary Orkestrator wajib bermakna dan menyebut isi paket nyata, bukan ringkasan generik/kosong.';
  }
  if (ORCHESTRATOR_PIPELINE_COMMAND.test(summary)) {
    return 'finalSummary Orkestrator dilarang berisi perintah mengatur ulang pipeline/langkah; Orkestrator hanya menilai paket.';
  }
  const summaryNorm = normalizeDialogueText(summary);
  const topicWords = significantScriptWords(facts.topic ?? '');
  if (topicWords.length > 0) {
    const needed = Math.min(2, topicWords.length);
    if (wordOverlapCount(summary, facts.topic ?? '') < needed) {
      return `finalSummary Orkestrator wajib menyebut topik run "${facts.topic}" apa adanya.`;
    }
  }
  const hook = facts.scriptOutput?.hooks?.[0]?.trim();
  if (hook) {
    if (!summaryNorm.includes(normalizeDialogueText(hook))) {
      return `finalSummary Orkestrator wajib mengutip hook naskah "${hook}" apa adanya.`;
    }
  } else if (!/\b(naskah|penulis)\b[^.]{0,50}\b(dilewati|belum|tidak tersedia|kosong)\b/i.test(summary)) {
    return 'finalSummary Orkestrator wajib menyatakan naskah/hook belum tersedia atau langkah Penulis dilewati.';
  }
  const title = facts.packagingOutput?.titles?.[0]?.trim();
  if (title) {
    if (!summaryNorm.includes(normalizeDialogueText(title))) {
      return `finalSummary Orkestrator wajib mengutip judul utama/terpilih packaging "${title}" apa adanya.`;
    }
  } else if (!/\b(packaging|judul)\b[^.]{0,50}\b(dilewati|belum|tidak tersedia|kosong)\b/i.test(summary)) {
    return 'finalSummary Orkestrator wajib menyatakan packaging/judul belum tersedia atau langkah Packaging dilewati.';
  }
  const nextStepPattern =
    output.decision === 'ready'
      ? /\b(langkah berikutnya|selanjutnya|render|rakit video|upload manual|unggah manual)\b/i
      : /\b(langkah berikutnya|selanjutnya|perbaiki|tinjau manual|belum siap|penghambat)\b/i;
  if (!nextStepPattern.test(summary)) {
    return output.decision === 'ready'
      ? 'finalSummary Orkestrator ready wajib menyebut langkah berikutnya: render di Rakit Video lalu upload manual setelah QC.'
      : 'finalSummary Orkestrator blocked wajib menyebut langkah berikutnya untuk memperbaiki penghambatnya.';
  }
  for (const stepId of orchestratorSkippedSteps(facts)) {
    const label = ORCHESTRATOR_STEP_LABELS[stepId] ?? stepId;
    const mentioned =
      summaryNorm.includes(normalizeDialogueText(label)) ||
      summaryNorm.includes(normalizeDialogueText(stepId));
    if (!mentioned || !/\b(dilewati|belum diperiksa|belum selesai|tidak tersedia)\b/i.test(summary)) {
      return `finalSummary Orkestrator wajib menyebut langkah ${label} dilewati/belum selesai apa adanya.`;
    }
  }
  const complianceNotPass =
    facts.complianceSkipped ||
    facts.stepStatuses?.compliance === 'skipped' ||
    !facts.complianceOutput ||
    facts.complianceOutput.verdict !== 'pass';
  if (complianceNotPass) {
    const verdict = facts.complianceSkipped || facts.stepStatuses?.compliance === 'skipped'
      ? 'dilewati'
      : facts.complianceOutput?.verdict;
    if (
      !/\bkepatuhan\b/i.test(summary) ||
      (verdict && !summaryNorm.includes(normalizeDialogueText(verdict)) && !/\bbukan pass\b/i.test(summary))
    ) {
      return `finalSummary Orkestrator wajib menyatakan Kepatuhan ${verdict ?? 'belum tersedia'} / bukan pass apa adanya.`;
    }
  }
  if (output.decision === 'ready' && /\b(belum siap|tidak siap|blocked|diblokir)\b/i.test(summary)) {
    return 'finalSummary Orkestrator bertentangan dengan decision ready (menyebut belum siap/blocked).';
  }
  if (
    output.decision === 'blocked' &&
    actualBlockers.length > 0 &&
    !/\b(belum siap|blocked|diblokir|penghambat|perbaiki|tinjau manual)\b/i.test(summary)
  ) {
    return 'finalSummary Orkestrator blocked wajib menyatakan paket belum siap dan penghambat/langkah perbaikannya.';
  }
  return null;
}

function orchestratorConsistencyNotesViolation(
  output: OrchestratorOutput,
  facts: OrchestratorGateFacts
): string | null {
  const notes = output.consistencyNotes ?? [];
  if (notes.length < 3) {
    return 'consistencyNotes Orkestrator wajib minimal 3 catatan: naskah, visual, dan packaging.';
  }
  const normalized = notes.map((note) => normalizeDialogueText(note));
  if (new Set(normalized).size !== notes.length) {
    return 'consistencyNotes Orkestrator tidak boleh duplikat.';
  }
  for (const [index, note] of notes.entries()) {
    if (!meaningfulScriptText(note, 6, 36)) {
      return `consistencyNotes Orkestrator ${index + 1} wajib bermakna dan spesifik, bukan kosong/generik.`;
    }
    if (ORCHESTRATOR_PIPELINE_COMMAND.test(note)) {
      return 'consistencyNotes Orkestrator dilarang berisi perintah mengatur ulang pipeline/langkah.';
    }
  }
  const domains: Array<{
    label: string;
    pattern: RegExp;
    text: string;
    available: boolean;
  }> = [
    {
      label: 'naskah',
      pattern: /\b(naskah|dialog|hook|section|klaim)\b/i,
      text: orchestratorScriptText(facts),
      available: Boolean(facts.scriptOutput),
    },
    {
      label: 'visual',
      pattern: /\b(visual|shot|storyboard|rencana produksi|gambar kunci|adegan)\b/i,
      text: orchestratorVisualText(facts),
      available: Boolean(facts.visualOutput),
    },
    {
      label: 'packaging',
      pattern: /\b(packaging|judul|thumbnail|caption|keyword|hashtag)\b/i,
      text: orchestratorPackagingText(facts),
      available: Boolean(facts.packagingOutput),
    },
  ];
  for (const domain of domains) {
    const domainNotes = notes.filter((note) => domain.pattern.test(note));
    if (domainNotes.length === 0) {
      return `consistencyNotes Orkestrator wajib memuat catatan keselarasan ${domain.label}.`;
    }
    if (domain.available) {
      if (!domainNotes.some((note) => wordOverlapCount(note, domain.text) >= 2)) {
        return `consistencyNotes Orkestrator soal ${domain.label} wajib menyentuh isi ${domain.label} nyata, bukan catatan generik.`;
      }
    } else if (
      !domainNotes.some((note) =>
        /\b(dilewati|belum|tidak tersedia|kosong)\b/i.test(note)
      )
    ) {
      return `consistencyNotes Orkestrator wajib menyatakan ${domain.label} dilewati/belum tersedia apa adanya.`;
    }
  }
  return null;
}

function orchestratorChecklistViolation(
  output: OrchestratorOutput,
  actualBlockers: readonly string[]
): string | null {
  const checklist = output.userChecklist;
  if (!checklist) {
    return 'Output Orkestrator wajib userChecklist terstruktur (siap render, siap upload manual, alasan).';
  }
  if (!meaningfulScriptText(checklist.reason, 6, 36)) {
    return 'userChecklist.reason Orkestrator wajib alasan bermakna, bukan generik.';
  }
  if (ORCHESTRATOR_PIPELINE_COMMAND.test(checklist.reason)) {
    return 'userChecklist.reason Orkestrator dilarang berisi perintah mengatur ulang pipeline/langkah.';
  }
  if (output.decision === 'ready') {
    if (!checklist.readyToRender || checklist.readyForManualUpload) {
      return 'userChecklist Orkestrator ready wajib siap render true dan siap upload manual false (upload setelah render/QC).';
    }
    if (!/\b(render|rakit video)\b/i.test(checklist.reason) || !/\b(upload manual|unggah manual)\b/i.test(checklist.reason)) {
      return 'userChecklist.reason Orkestrator ready wajib menyebut siap render dan upload manual setelah render/QC.';
    }
  } else {
    if (checklist.readyToRender || checklist.readyForManualUpload) {
      return 'userChecklist Orkestrator blocked wajib belum siap render dan belum siap upload manual.';
    }
    if (!/\b(belum|penghambat|perbaiki|tinjau manual)\b/i.test(checklist.reason)) {
      return 'userChecklist.reason Orkestrator blocked wajib menyebut belum siap dan penghambat/langkah perbaikannya.';
    }
    if (
      actualBlockers.length > 0 &&
      !actualBlockers.some((blocker) => orchestratorBlockerMatches(checklist.reason, blocker)) &&
      wordOverlapCount(checklist.reason, actualBlockers.join(' ')) < 2
    ) {
      return 'userChecklist.reason Orkestrator blocked wajib menyentuh penghambat asli dari checklist kelayakan.';
    }
  }
  return null;
}

/**
 * Gerbang Orkestrator kontekstual: decision wajib eksplisit dan cocok
 * checklist kelayakan asli; ringkasan/catatan wajib menyentuh paket nyata;
 * blockers wajib penghambat asli (bukan karangan, tidak ada yang hilang);
 * semua beres wajib ready. Mengembalikan pesan pelanggaran, atau null.
 */
export function orchestratorGateViolation(
  output: OrchestratorOutput | null | undefined,
  facts: OrchestratorGateFacts
): string | null {
  if (!output) return 'Output Orkestrator tidak tersedia.';
  if (!output.decision) {
    return 'Output Orkestrator wajib decision eksplisit (ready atau blocked); decision kosong tidak boleh dianggap completed.';
  }
  const actualBlockers = orchestratorReadinessBlockers(facts);
  const outputBlockers = (output.blockers ?? []).filter((b) => b.trim().length > 0);
  if (output.decision === 'ready') {
    if (actualBlockers.length > 0) {
      return `Decision ready ditolak, checklist kelayakan belum lengkap: ${actualBlockers.join(' ')}`;
    }
    if (outputBlockers.length > 0) {
      return 'Decision ready Orkestrator wajib blockers kosong.';
    }
  } else {
    if (actualBlockers.length === 0) {
      return 'Decision blocked Orkestrator ditolak: checklist kelayakan semua beres, wajib decision ready.';
    }
    if (outputBlockers.length === 0) {
      return `Decision blocked Orkestrator wajib blockers penghambat asli: ${actualBlockers.join(' ')}`;
    }
    for (const blocker of outputBlockers) {
      if (!meaningfulScriptText(blocker, 3, 16)) {
        return 'blockers Orkestrator wajib penghambat konkret bermakna, bukan generik.';
      }
      if (!actualBlockers.some((actual) => orchestratorBlockerMatches(blocker, actual))) {
        return `blockers Orkestrator "${blocker}" tidak cocok penghambat asli checklist kelayakan (${actualBlockers.join(' ')}); jangan mengarang penghambat.`;
      }
    }
    for (const actual of actualBlockers) {
      if (!outputBlockers.some((blocker) => orchestratorBlockerMatches(blocker, actual))) {
        return `blockers Orkestrator wajib menyebut semua penghambat asli, termasuk: ${actual}`;
      }
    }
  }
  return (
    orchestratorSummaryViolation(output, facts, actualBlockers) ??
    orchestratorConsistencyNotesViolation(output, facts) ??
    orchestratorChecklistViolation(output, actualBlockers)
  );
}

export const auditOut = z
  .object({
    perVideo: z
      .array(
        z.object({
          title: z.string().trim().min(1).max(500),
          riskLevel: z.enum(['low', 'medium', 'high']),
          reasons: z.array(z.string()).min(1).max(10),
        })
      )
      .min(1)
      .max(10),
    variationScore: z.number().min(0).max(100),
    findings: z.array(
      z.object({
        severity: IssueSeveritySchema,
        problem: z.string(),
        fix: z.string(),
      })
    ),
    notes: z.string(),
  })
  .superRefine((val, ctx) => {
    const titles = val.perVideo.map((video) => normalizeDialogueText(video.title));
    if (new Set(titles).size !== titles.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Audit perVideo tidak boleh duplikat judul video yang sama.',
        path: ['perVideo'],
      });
    }
    const allReasons: string[] = [];
    val.perVideo.forEach((video, index) => {
      if (!meaningfulComplianceText(video.title, 2, 8)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Audit video ${index + 1} wajib judul bermakna.`,
          path: ['perVideo', index, 'title'],
        });
      }
      video.reasons.forEach((reason, reasonIndex) => {
        if (!meaningfulComplianceText(reason, 5, 32)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Audit video ${index + 1} alasan ${reasonIndex + 1} wajib bermakna spesifik, bukan generik.`,
            path: ['perVideo', index, 'reasons', reasonIndex],
          });
        }
        allReasons.push(normalizeDialogueText(reason));
      });
    });
    if (new Set(allReasons).size !== allReasons.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Audit alasan per video tidak boleh duplikat generik antar video.',
        path: ['perVideo'],
      });
    }
    const findingKeys = val.findings.map((finding) =>
      normalizeDialogueText(`${finding.problem} ${finding.fix}`)
    );
    if (new Set(findingKeys).size !== findingKeys.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Audit findings tidak boleh duplikat.',
        path: ['findings'],
      });
    }
    val.findings.forEach((finding, index) => {
      if (
        !meaningfulComplianceText(finding.problem, 4, 24) ||
        !meaningfulComplianceText(finding.fix, 3, 16) ||
        !/\b(ubah|ganti|hapus|tambah|cantumkan|perbaiki|gunakan|sebutkan|catat|tulis|kurangi|hindari|jelaskan|verifikasi|sesuaikan|tandai|variasikan)\b/i.test(
          finding.fix
        )
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Audit finding ${index + 1} wajib problem bermakna dan fix konkret.`,
          path: ['findings', index],
        });
      }
    });
    if (!meaningfulComplianceText(val.notes, 6, 32)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Audit notes wajib bermakna menyebut dasar skor variasi, bukan generik.',
        path: ['notes'],
      });
    }
    const highRisk = val.perVideo.filter((video) => video.riskLevel === 'high').length;
    if (highRisk > 0 && val.variationScore > 60) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Audit variationScore tidak konsisten: ada video risiko high, skor variasi tidak boleh di atas 60.',
        path: ['variationScore'],
      });
    }
    if (
      val.perVideo.every((video) => video.riskLevel === 'low') &&
      val.findings.some((finding) => finding.severity === 'high')
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Audit tidak konsisten: semua video risiko low tetapi ada finding severity high.',
        path: ['findings'],
      });
    }
  });
export type AuditOutput = z.infer<typeof auditOut>;

export interface AuditGateFacts {
  videos?: readonly { title: string; summary?: string }[] | null;
}

/** Gerbang mode audit: tiap video input dinilai persis, alasan terkait isinya. */
export function auditGateViolation(
  output: AuditOutput | null | undefined,
  facts: AuditGateFacts
): string | null {
  if (!output) return 'Output audit Kepatuhan tidak tersedia.';
  const videos = facts.videos ?? [];
  if (videos.length === 0) return null;
  if (output.perVideo.length !== videos.length) {
    return `Audit wajib menilai tepat ${videos.length} video input, bukan ${output.perVideo.length}.`;
  }
  for (const [index, video] of videos.entries()) {
    const assessed = output.perVideo.find(
      (item) => normalizeDialogueText(item.title) === normalizeDialogueText(video.title)
    );
    if (!assessed) {
      return `Audit wajib menilai video input ${index + 1} dengan judul persis "${video.title.slice(0, 80)}".`;
    }
    const sourceText = `${video.title} ${video.summary ?? ''}`;
    if (
      assessed.reasons.some((reason) => wordOverlapCount(reason, sourceText) < 2)
    ) {
      return `Audit alasan video "${video.title.slice(0, 80)}" wajib terkait judul/ringkasan video itu, bukan generik.`;
    }
  }
  return null;
}

/**
 * Kesimpulan akhir Analis Performa satu baris untuk user: masalah utama
 * hook, isi, judul, belum cukup data, atau tidak ada masalah utama bila
 * ambang rumah tercapai. Opsional di skema simpan agar output lama
 * terbaca; gerbang kontekstual mewajibkannya dan mengecek konsistensinya
 * dengan diagnosis/data.
 */
export const AnalystMainProblemSchema = z.enum([
  'hook',
  'isi',
  'judul',
  'belum_cukup_data',
  'tidak_ada_masalah_utama',
]);
export type AnalystMainProblem = z.infer<typeof AnalystMainProblemSchema>;

export const AnalystMainConclusionSchema = z.object({
  mainProblem: AnalystMainProblemSchema.describe(
    'Masalah utama: hook (retensi awal gagal ambang), isi (APV gagal ambang), judul (hanya sinyal CTR/judul), belum_cukup_data, atau tidak_ada_masalah_utama bila ambang tercapai.'
  ),
  summary: z
    .string()
    .trim()
    .min(20)
    .max(500)
    .describe(
      'Kesimpulan akhir satu baris sederhana untuk user, konsisten dengan diagnosis dan hanya memakai angka dari data tempelan/ambang rumah.'
    ),
});
export type AnalystMainConclusion = z.infer<typeof AnalystMainConclusionSchema>;

export const analystOut = z.object({
  diagnosis: z
    .array(
      z.object({
        finding: z.string().trim().min(1).max(2000),
        evidence: z
          .string()
          .trim()
          .min(1)
          .max(2000)
          .describe(
            'Bukti angka persis dari data tempelan user (dan ambang rumah bila dibandingkan); dilarang angka karangan.'
          ),
        confidence: ConfidenceLevelSchema,
      })
    )
    .min(1)
    .max(20),
  recommendations: z.array(z.string().trim().min(1).max(2000)).min(1).max(20),
  testPlan: z
    .array(
      z.object({
        hypothesis: z.string().trim().min(1).max(2000),
        change: z
          .string()
          .trim()
          .min(1)
          .max(2000)
          .describe('Satu perubahan utama saja yang diuji.'),
        sampleSize: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .optional()
          .describe('Wajib diisi gerbang: jumlah video/sampel tes, mis. "5 video berikutnya".'),
        duration: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .optional()
          .describe('Wajib diisi gerbang: lama tes, mis. "14 hari" atau "sampai 5 video terbit".'),
        successMetric: z
          .string()
          .trim()
          .min(1)
          .max(2000)
          .describe(
            'Metrik keberhasilan beserta target angkanya dari ambang rumah/data tempelan.'
          ),
      })
    )
    .min(1)
    .max(10),
  dataWarnings: z.array(z.string().trim().min(1).max(2000)).max(20),
  mainConclusion: AnalystMainConclusionSchema.optional(),
});
export type AnalystOutput = z.infer<typeof analystOut>;

export interface AnalystGateFacts {
  metricsText?: string | null;
  targetPlatform?: string | null;
  period?: string | null;
  houseThresholds?: Partial<HouseThresholdsBrief> | null;
  isMockSimulation?: boolean;
}

export type AnalystMetricId = 'retentionEarly' | 'apv' | 'ctr';

export interface AnalystParsedMetrics {
  values: Record<AnalystMetricId, number[]>;
  impressions: number[];
  durationsSec: number[];
  videoCount: number | null;
  /** Dimensi yang terbaca tidak sebanding: platform/format/durasi. */
  mixedDimensions: string[];
  /** Semua angka yang benar-benar ada di data tempelan (+ interpretasi format Indonesia). */
  dataNumbers: Set<string>;
}

const ANALYST_METRIC_PATTERNS: Record<AnalystMetricId, RegExp> = {
  retentionEarly:
    /(retensi\s*(3\s*[-–]\s*5|awal|detik)|retention\s*(early|3)|viewed\s*(vs\.?|versus)?\s*swiped|swiped\s*away|lanjut\s*nonton)/i,
  apv: /(\bapv\b|average\s*percentage\s*viewed|persentase\s*rata-rata\s*(ditonton|tonton)|rata-rata\s*persentase\s*(ditonton|tonton)|avg\.?\s*view\s*(percent|percentage))/i,
  ctr: /(\bctr\b|click[-\s]?through|rasio\s*klik|persentase\s*klik)/i,
};
const ANALYST_METRIC_LABELS: Record<AnalystMetricId, string> = {
  retentionEarly: 'retensi 3-5 detik pertama',
  apv: 'APV',
  ctr: 'CTR',
};
const ANALYST_METRIC_ORDER: AnalystMetricId[] = ['retentionEarly', 'apv', 'ctr'];

const ANALYST_NUMBER_TOKEN =
  /\d{1,3}(?:[.\u00a0 ]\d{3})+(?:,\d+)?|\d{1,3},\d+|\d+(?:\.\d+)?/g;

function analystNumberKey(value: number): string {
  return String(Math.round(value * 10000) / 10000);
}

/** Angka format Indonesia: 15.400 = 15400, 6,2 = 6.2; interpretasi lain ikut diizinkan. */
function parseAnalystNumberToken(token: string): { value: number; alternatives: number[] } {
  const cleaned = token.replace(/[\u00a0 ]/g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    return {
      value: Number(cleaned.replace(/\./g, '').replace(',', '.')),
      alternatives: [Number(cleaned.replace(',', '.'))],
    };
  }
  if (/^\d+,\d+$/.test(cleaned)) {
    const alternatives = /^\d+,\d{3}$/.test(cleaned)
      ? [Number(cleaned.replace(',', ''))]
      : [];
    return { value: Number(cleaned.replace(',', '.')), alternatives };
  }
  return { value: Number(cleaned), alternatives: [] };
}

function analystNumbersIn(text: string): Array<{ value: number; index: number; token: string }> {
  return [...text.matchAll(ANALYST_NUMBER_TOKEN)].map((match) => ({
    value: parseAnalystNumberToken(match[0]).value,
    index: match.index ?? 0,
    token: match[0],
  }));
}

function analystMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function analystMetricCellValue(cell: string): number | null {
  const numbers = analystNumbersIn(cell);
  if (numbers.length === 0) return null;
  let value = numbers[0].value;
  // Pecahan 0,45 tanpa tanda % pada kolom persen dibaca 45%.
  if (value > 0 && value <= 1 && /[.,]/.test(numbers[0].token) && !cell.includes('%')) {
    value *= 100;
  }
  return value;
}

function classifyAnalystHeaderCell(
  cell: string
): AnalystMetricId | 'impressions' | 'duration' | 'platform' | 'format' | null {
  const text = cell.trim().toLowerCase();
  if (ANALYST_METRIC_PATTERNS.retentionEarly.test(text)) return 'retentionEarly';
  if (ANALYST_METRIC_PATTERNS.apv.test(text)) return 'apv';
  if (ANALYST_METRIC_PATTERNS.ctr.test(text)) return 'ctr';
  if (/\b(impresi|impressions?|tayangan|penayangan|views?)\b/.test(text)) return 'impressions';
  if (/\b(durasi|duration)\b/.test(text)) return 'duration';
  if (/\bplatform\b/.test(text)) return 'platform';
  if (/\b(format|jenis)\b/.test(text)) return 'format';
  return null;
}

/**
 * Baca data tempelan user sejauh terbaca mesin: tabel CSV/TSV berkepala
 * kolom maupun teks bebas "retensi awal 45%, APV 25%, CTR 5%". Tidak
 * menebak metrik yang tidak tertulis.
 */
export function parseAnalystMetrics(facts: AnalystGateFacts): AnalystParsedMetrics {
  const text = facts.metricsText ?? '';
  const values: Record<AnalystMetricId, number[]> = {
    retentionEarly: [],
    apv: [],
    ctr: [],
  };
  const impressions: number[] = [];
  const durationsSec: number[] = [];
  const platformValues = new Set<string>();
  const formatValues = new Set<string>();
  let videoCount: number | null = null;

  const dataNumbers = new Set<string>();
  for (const match of text.matchAll(ANALYST_NUMBER_TOKEN)) {
    const parsed = parseAnalystNumberToken(match[0]);
    dataNumbers.add(analystNumberKey(parsed.value));
    for (const alt of parsed.alternatives) dataNumbers.add(analystNumberKey(alt));
  }

  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const headerLineIndexes = new Set<number>();
  for (const [lineIndex, line] of lines.entries()) {
    const delimiter = ['\t', ';', '|', ','].find(
      (candidate) => line.split(candidate).length >= 2
    );
    if (!delimiter) continue;
    const headerCells = line.split(delimiter).map((cell) => cell.replace(/^"|"$/g, ''));
    const columns = headerCells.map(classifyAnalystHeaderCell);
    if (!columns.some((column) => column !== null)) continue;
    // Baris data (sel ber-% / angka besar) bukan kepala kolom, walau
    // memuat kata metrik; kepala kolom adalah label pendek.
    if (headerCells.some((cell) => cell.includes('%') || /\d{2,}/.test(cell))) continue;
    headerLineIndexes.add(lineIndex);
    let rows = 0;
    for (const rowLine of lines.slice(lineIndex + 1)) {
      const cells = rowLine.split(delimiter).map((cell) => cell.replace(/^"|"$/g, '').trim());
      if (cells.length < 2) continue;
      let rowHasData = false;
      columns.forEach((column, columnIndex) => {
        const cell = cells[columnIndex] ?? '';
        if (!column || !cell) return;
        if (column === 'platform') {
          platformValues.add(cell.toLowerCase());
          rowHasData = true;
        } else if (column === 'format') {
          formatValues.add(cell.toLowerCase());
          rowHasData = true;
        } else if (column === 'duration') {
          const mmss = cell.match(/(\d+):([0-5]\d)/);
          if (mmss) {
            durationsSec.push(Number(mmss[1]) * 60 + Number(mmss[2]));
            rowHasData = true;
          } else {
            const numeric = analystNumbersIn(cell)[0];
            if (numeric) {
              durationsSec.push(
                /menit|min/i.test(headerCells[columnIndex]) ? numeric.value * 60 : numeric.value
              );
              rowHasData = true;
            }
          }
        } else {
          const numeric = analystMetricCellValue(cell);
          if (numeric !== null && Number.isFinite(numeric)) {
            if (column === 'impressions') impressions.push(numeric);
            else values[column].push(numeric);
            rowHasData = true;
          }
        }
      });
      if (rowHasData) rows += 1;
    }
    if (rows > 0) videoCount = Math.max(videoCount ?? 0, rows);
    break;
  }

  // Teks bebas per baris (baris kepala tabel dilewati agar angka baris
  // berikutnya tidak salah ditempel ke metrik kepala kolom).
  for (const [lineIndex, line] of lines.entries()) {
    if (headerLineIndexes.has(lineIndex)) continue;
    for (const metric of ANALYST_METRIC_ORDER) {
      const pattern = new RegExp(ANALYST_METRIC_PATTERNS[metric].source, 'gi');
      for (const match of line.matchAll(pattern)) {
        const afterStart = (match.index ?? 0) + match[0].length;
        const after = line.slice(afterStart, afterStart + 48);
        const afterNumber = analystNumbersIn(after).find(
          (candidate) => !/^\s*(detik|menit|video)\b/i.test(after.slice(candidate.index + candidate.token.length))
        );
        if (afterNumber) {
          let value = afterNumber.value;
          if (value > 0 && value <= 1 && /[.,]/.test(afterNumber.token) && !after.includes('%')) {
            value *= 100;
          }
          if (!values[metric].some((existing) => Math.abs(existing - value) < 1e-9)) {
            values[metric].push(value);
          }
          continue;
        }
        const before = line.slice(Math.max(0, (match.index ?? 0) - 24), match.index ?? 0);
        const beforeNumbers = analystNumbersIn(before);
        const last = beforeNumbers[beforeNumbers.length - 1];
        if (last && before.slice(last.index + last.token.length).includes('%')) {
          if (!values[metric].some((existing) => Math.abs(existing - last.value) < 1e-9)) {
            values[metric].push(last.value);
          }
        }
      }
    }
    const impressionsMatch = line.match(
      /\b(impresi|impressions?|tayangan|penayangan)\b[^0-9]{0,24}(\d{1,3}(?:[.\u00a0 ]\d{3})+(?:,\d+)?|\d{1,3},\d+|\d+(?:\.\d+)?)/i
    );
    if (impressionsMatch) {
      const value = parseAnalystNumberToken(impressionsMatch[2]).value;
      if (!impressions.some((existing) => Math.abs(existing - value) < 1e-9)) {
        impressions.push(value);
      }
    }
    for (const durationMatch of line.matchAll(
      /\bdurasi\b[^0-9]{0,24}(\d+(?:[.,]\d+)?)\s*(detik|menit|sec|s)\b/gi
    )) {
      const value = parseAnalystNumberToken(durationMatch[1]).value;
      durationsSec.push(/menit/i.test(durationMatch[2]) ? value * 60 : value);
    }
  }

  if (videoCount === null) {
    const countMatch = `${text} ${facts.period ?? ''}`.match(
      /(\d+)\s*(video|unggahan|konten)\b/i
    );
    if (countMatch) videoCount = Number(countMatch[1]);
  }

  const mixedDimensions: string[] = [];
  const platformMentions = new Set<string>();
  if (/youtube[_\s-]?shorts|\bshorts\b/i.test(text)) platformMentions.add('shorts');
  if (/tiktok/i.test(text)) platformMentions.add('tiktok');
  if (/youtube[_\s-]?long|long[-\s]?form|video panjang/i.test(text)) {
    platformMentions.add('long');
  }
  if (platformValues.size > 1 || platformMentions.size > 1) {
    mixedDimensions.push('platform');
  }
  const formatMentions = new Set<string>();
  if (/\bshorts\b|format pendek|vertikal/i.test(text)) formatMentions.add('pendek');
  if (/long[-\s]?form|format panjang|video panjang|horizontal/i.test(text)) {
    formatMentions.add('panjang');
  }
  if (formatValues.size > 1 || formatMentions.size > 1) {
    mixedDimensions.push('format');
  }
  if (
    durationsSec.length > 1 &&
    ((Math.min(...durationsSec) <= 60 && Math.max(...durationsSec) > 60) ||
      Math.max(...durationsSec) / Math.max(1, Math.min(...durationsSec)) >= 4)
  ) {
    mixedDimensions.push('durasi');
  }

  return { values, impressions, durationsSec, videoCount, mixedDimensions, dataNumbers };
}

function analystBrief(facts: AnalystGateFacts): HouseThresholdsBrief {
  const defaults = buildHouseThresholdsBrief();
  const sent = facts.houseThresholds;
  if (!sent) return defaults;
  return {
    ...defaults,
    minRetentionEarlyPct:
      sent.minRetentionEarlyPct === undefined
        ? defaults.minRetentionEarlyPct
        : sent.minRetentionEarlyPct,
    minApvPct: sent.minApvPct === undefined ? defaults.minApvPct : sent.minApvPct,
    maxCompetitionScore:
      sent.maxCompetitionScore === undefined
        ? defaults.maxCompetitionScore
        : sent.maxCompetitionScore,
    minSampleVideos: sent.minSampleVideos ?? defaults.minSampleVideos,
    minImpressionsPerVideo:
      sent.minImpressionsPerVideo ?? defaults.minImpressionsPerVideo,
  };
}

function analystIsShortForm(facts: AnalystGateFacts): boolean {
  return facts.targetPlatform === 'youtube_shorts' || facts.targetPlatform === 'tiktok';
}

export interface AnalystDataSufficiency {
  /** Data terlalu sedikit/tidak terbaca untuk vonis pola. */
  insufficient: boolean;
  reasons: string[];
}

export function analystDataSufficiency(
  facts: AnalystGateFacts,
  parsed: AnalystParsedMetrics = parseAnalystMetrics(facts)
): AnalystDataSufficiency {
  const brief = analystBrief(facts);
  const reasons: string[] = [];
  if (parsed.videoCount === null) {
    reasons.push('jumlah video belum tercatat');
  } else if (parsed.videoCount < brief.minSampleVideos) {
    reasons.push(
      `baru ${parsed.videoCount} video dari minimum ${brief.minSampleVideos} video`
    );
  }
  const medianImpressions = analystMedian(parsed.impressions);
  if (medianImpressions !== null && medianImpressions < brief.minImpressionsPerVideo) {
    reasons.push(
      `median impresi ${analystNumberKey(medianImpressions)} di bawah minimum ${brief.minImpressionsPerVideo} impresi per video`
    );
  }
  return { insufficient: reasons.length > 0, reasons };
}

/** Masalah utama yang konsisten dengan data + ambang rumah dari config. */
export function expectedAnalystMainProblem(
  facts: AnalystGateFacts,
  parsed: AnalystParsedMetrics = parseAnalystMetrics(facts)
): AnalystMainProblem {
  if (analystDataSufficiency(facts, parsed).insufficient) return 'belum_cukup_data';
  const brief = analystBrief(facts);
  const retentionMedian = analystMedian(parsed.values.retentionEarly);
  const apvMedian = analystMedian(parsed.values.apv);
  if (!analystIsShortForm(facts)) {
    if (parsed.values.ctr.length > 0 && parsed.values.apv.length === 0) return 'judul';
    if (parsed.values.apv.length > 0 && parsed.values.ctr.length === 0) return 'isi';
    return 'tidak_ada_masalah_utama';
  }
  if (retentionMedian === null) return 'belum_cukup_data';
  if (
    brief.minRetentionEarlyPct !== null &&
    retentionMedian < brief.minRetentionEarlyPct
  ) {
    return 'hook';
  }
  if (apvMedian === null) return 'belum_cukup_data';
  if (brief.minApvPct !== null && apvMedian < brief.minApvPct) return 'isi';
  if (
    brief.minRetentionEarlyPct === null &&
    brief.minApvPct === null &&
    parsed.values.ctr.length > 0
  ) {
    return 'judul';
  }
  return 'tidak_ada_masalah_utama';
}

const GENERIC_ANALYST_TEXT =
  /^(buat|bikin)?\s*(konten|video)?\s*(lebih\s+)?(menarik|bagus|baik|berkualitas|konsisten|optimal)[.! ]*$|tingkatkan kualitas( konten| video)?[.! ]*$/i;

function meaningfulAnalystText(
  text: string | null | undefined,
  minWords = 5,
  minChars = 28
): boolean {
  const cleaned = (text ?? '')
    .replace(/\[(?:simulasi mock|input contoh tes)\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (
    cleaned.length >= minChars &&
    scriptWords(cleaned).length >= minWords &&
    !GENERIC_ANALYST_TEXT.test(cleaned)
  );
}

function analystMetricOfText(text: string): AnalystMetricId | null {
  let best: { metric: AnalystMetricId; index: number } | null = null;
  for (const metric of ANALYST_METRIC_ORDER) {
    const match = text.match(ANALYST_METRIC_PATTERNS[metric]);
    if (match && (best === null || (match.index ?? 0) < best.index)) {
      best = { metric, index: match.index ?? 0 };
    }
  }
  return best?.metric ?? null;
}

function analystSentences(text: string): string[] {
  return text
    .split(/[.;\n]+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/**
 * Gerbang audit Analis Performa: bukti angka data tempelan, urutan
 * retensi awal > APV > CTR, perbandingan ambang rumah config,
 * rekomendasi terikat angka gagal ambang, data sedikit = keyakinan
 * rendah, perbandingan sejenis, testPlan lengkap satu perubahan,
 * anti angka karangan, kesimpulan akhir konsisten.
 */
export function analystGateViolation(
  output: AnalystOutput | null | undefined,
  facts: AnalystGateFacts
): string | null {
  if (!output) return 'Output Analis Performa tidak tersedia.';
  const brief = analystBrief(facts);
  const parsed = parseAnalystMetrics(facts);
  const shortForm = analystIsShortForm(facts);
  const sufficiency = analystDataSufficiency(facts, parsed);
  const thresholds: Record<'retentionEarly' | 'apv', number | null> = {
    retentionEarly: brief.minRetentionEarlyPct,
    apv: brief.minApvPct,
  };
  const medians: Record<AnalystMetricId, number | null> = {
    retentionEarly: analystMedian(parsed.values.retentionEarly),
    apv: analystMedian(parsed.values.apv),
    ctr: analystMedian(parsed.values.ctr),
  };
  const failing = (['retentionEarly', 'apv'] as const).filter(
    (metric) =>
      shortForm &&
      medians[metric] !== null &&
      thresholds[metric] !== null &&
      (medians[metric] as number) < (thresholds[metric] as number)
  );

  // 1. Diagnosis bermakna, tidak duplikat, bukti angka data tempelan.
  if (!output.diagnosis || output.diagnosis.length === 0) {
    return 'Analis wajib minimal satu diagnosis berbasis data tempelan.';
  }
  const findingKeys = output.diagnosis.map((item) => normalizeDialogueText(item.finding));
  if (new Set(findingKeys).size !== findingKeys.length) {
    return 'Diagnosis Analis tidak boleh duplikat.';
  }
  for (const [index, item] of output.diagnosis.entries()) {
    if (!meaningfulAnalystText(item.finding, 5, 28)) {
      return `Diagnosis Analis ${index + 1} wajib bermakna spesifik, bukan kosong/generik.`;
    }
    if (!meaningfulAnalystText(item.evidence, 4, 24)) {
      return `Evidence diagnosis Analis ${index + 1} wajib bukti bermakna dari data tempelan, bukan generik.`;
    }
    const evidenceNumbers = analystNumbersIn(item.evidence).map((n) =>
      analystNumberKey(n.value)
    );
    const citesDataNumber = evidenceNumbers.some((number) => parsed.dataNumbers.has(number));
    const noMetricData =
      ANALYST_METRIC_ORDER.every((metric) => parsed.values[metric].length === 0) &&
      /tidak ada angka|belum tercatat|tidak memuat angka|belum cukup data/i.test(item.evidence);
    if (!citesDataNumber && !noMetricData) {
      return `Evidence diagnosis Analis ${index + 1} wajib mengutip angka persis dari data tempelan user, bukan bukti tanpa angka/angka karangan.`;
    }
  }

  // 2. Urutan hierarki Shorts + metrik yang ada wajib didiagnosis.
  const diagnosedMetrics = output.diagnosis.map((item) =>
    analystMetricOfText(`${item.finding} ${item.evidence}`)
  );
  for (const metric of ANALYST_METRIC_ORDER) {
    if (parsed.values[metric].length > 0 && !diagnosedMetrics.includes(metric)) {
      return `Analis wajib mendiagnosis ${ANALYST_METRIC_LABELS[metric]} karena angkanya ada di data tempelan.`;
    }
  }
  if (shortForm) {
    const ranks = diagnosedMetrics
      .filter((metric): metric is AnalystMetricId => metric !== null)
      .map((metric) => ANALYST_METRIC_ORDER.indexOf(metric));
    for (let i = 1; i < ranks.length; i += 1) {
      if (ranks[i] < ranks[i - 1]) {
        return 'Urutan diagnosis Analis Shorts wajib retensi 3-5 detik pertama, lalu APV, lalu CTR; CTR tidak boleh dibahas mendahului retensi/APV.';
      }
    }
  }

  // 3. Perbandingan ambang rumah + status lolos/belum yang benar.
  const diagnosisAndRecommendations = [
    ...output.diagnosis.map((item) => `${item.finding}. ${item.evidence}`),
    ...output.recommendations,
  ].join('. ');
  const sentences = analystSentences(diagnosisAndRecommendations);
  if (shortForm) {
    for (const metric of ['retentionEarly', 'apv'] as const) {
      const label = ANALYST_METRIC_LABELS[metric];
      const metricSentences = sentences.filter((sentence) =>
        ANALYST_METRIC_PATTERNS[metric].test(sentence)
      );
      if (parsed.values[metric].length === 0) {
        const warned = output.dataWarnings.some(
          (warning) =>
            ANALYST_METRIC_PATTERNS[metric].test(warning) &&
            /belum tercatat|tidak ada|belum ada|tidak tercatat/i.test(warning)
        );
        if (!warned) {
          return `Data tempelan tidak memuat ${label}: dataWarnings Analis wajib menyebut ${label} belum tercatat, bukan ditebak.`;
        }
        continue;
      }
      const threshold = thresholds[metric];
      if (threshold === null) {
        const noted = [...metricSentences, ...output.dataWarnings].some((sentence) =>
          /belum dikonfigurasi/i.test(sentence)
        );
        if (!noted) {
          return `Ambang rumah ${label} belum dikonfigurasi: Analis wajib menandainya belum dikonfigurasi, jangan mengarang angka pengganti.`;
        }
        continue;
      }
      const metricText = metricSentences.join('. ');
      const mentionsThreshold = analystNumbersIn(metricText).some(
        (number) => Math.abs(number.value - threshold) < 1e-9
      );
      if (!mentionsThreshold) {
        return `Analis wajib membandingkan ${label} terhadap ambang rumah ${threshold}% secara eksplisit.`;
      }
      const isFailing = failing.includes(metric);
      // Status dinilai dari finding diagnosis metrik itu sendiri, bukan
      // gabungan teks (rekomendasi "di bawah ambang" tidak boleh menutupi
      // finding yang keliru menyatakan lolos).
      const metricFinding =
        output.diagnosis.find(
          (item) => analystMetricOfText(`${item.finding} ${item.evidence}`) === metric
        )?.finding ?? metricText;
      const hasFailPhrase =
        /belum|di bawah|kurang dari|tidak mencapai|gagal/i.test(metricFinding);
      const passText = metricFinding
        .replace(/belum\s+(lolos|mencapai|memenuhi)/gi, ' ')
        .replace(/tidak\s+(mencapai|memenuhi|lolos)/gi, ' ');
      const hasPassPhrase = /lolos|mencapai|di atas|melebihi|memenuhi/i.test(passText);
      if (isFailing && hasPassPhrase) {
        return `Analis tidak boleh menyatakan ${label} lolos ambang padahal angka data tempelan di bawah ambang rumah ${threshold}%.`;
      }
      if (isFailing && !hasFailPhrase) {
        return `Analis wajib menyatakan ${label} belum lolos/di bawah ambang rumah ${threshold}% sesuai angka data tempelan.`;
      }
      if (!isFailing && !hasPassPhrase) {
        return `Analis wajib menyatakan ${label} lolos/mencapai ambang rumah ${threshold}% sesuai angka data tempelan.`;
      }
    }
  }
  if (/kompetisi[^.]{0,60}\b(lulus|gagal)\b/i.test(diagnosisAndRecommendations)) {
    return 'Analis dilarang menyatakan lulus/gagal kompetisi: skor kompetisi placeholder belum terhitung di aplikasi.';
  }

  // 4. Rekomendasi konkret terikat angka yang gagal ambang.
  if (!output.recommendations || output.recommendations.length === 0) {
    return 'Analis wajib minimal satu rekomendasi konkret.';
  }
  const recommendationKeys = output.recommendations.map((item) =>
    normalizeDialogueText(item)
  );
  if (new Set(recommendationKeys).size !== recommendationKeys.length) {
    return 'Rekomendasi Analis tidak boleh duplikat.';
  }
  const concreteDomains: Record<string, RegExp> = {
    retentionEarly: /hook|dialog|pembuka|kalimat|visual awal|teks layar|catat/i,
    apv: /pacing|cliffhanger|isi|potong|ritme|struktur|adegan|catat/i,
    ctr: /judul|thumbnail|catat/i,
  };
  for (const [index, recommendation] of output.recommendations.entries()) {
    if (!meaningfulAnalystText(recommendation, 6, 32)) {
      return `Rekomendasi Analis ${index + 1} wajib konkret bermakna, bukan saran umum generik.`;
    }
    if (
      !/\b(ubah|ganti|perbaiki|tambah|kurangi|potong|catat|kumpulkan|uji|pertahankan|gunakan|tulis|sebutkan|hindari|variasikan)\b/i.test(
        recommendation
      )
    ) {
      return `Rekomendasi Analis ${index + 1} wajib perubahan konkret (kata kerja tindakan + yang diubah).`;
    }
    const metric = analystMetricOfText(recommendation);
    const hasNumber = analystNumbersIn(recommendation).length > 0;
    if (!metric && !/hook|judul|thumbnail|pacing|cliffhanger/i.test(recommendation)) {
      return `Rekomendasi Analis ${index + 1} wajib terikat metrik hierarki (retensi awal/APV/CTR), bukan saran umum.`;
    }
    if (!hasNumber && ANALYST_METRIC_ORDER.some((m) => parsed.values[m].length > 0)) {
      return `Rekomendasi Analis ${index + 1} wajib menyebut angka data/ambang yang jadi dasarnya.`;
    }
  }
  for (const metric of failing) {
    const tied = output.recommendations.some(
      (recommendation) =>
        ANALYST_METRIC_PATTERNS[metric].test(recommendation) &&
        analystNumbersIn(recommendation).some(
          (number) =>
            Math.abs(number.value - (thresholds[metric] as number)) < 1e-9 ||
            parsed.dataNumbers.has(analystNumberKey(number.value))
        ) &&
        concreteDomains[metric].test(recommendation)
    );
    if (!tied) {
      return `Rekomendasi Analis wajib nyambung angka ${ANALYST_METRIC_LABELS[metric]} yang gagal ambang rumah ${thresholds[metric]}% dengan perubahan konkretnya.`;
    }
  }

  // 5. Data sedikit: keyakinan rendah + peringatan belum cukup data.
  const warningsText = output.dataWarnings.join(' ');
  if (sufficiency.insufficient) {
    if (output.diagnosis.some((item) => item.confidence !== 'low')) {
      return `Data belum cukup (${sufficiency.reasons.join('; ')}): confidence diagnosis Analis wajib low, jangan sok menyimpulkan pola.`;
    }
    if (!/belum cukup data/i.test(warningsText)) {
      return `Data belum cukup (${sufficiency.reasons.join('; ')}): dataWarnings Analis wajib menyatakan belum cukup data.`;
    }
  }
  if (parsed.impressions.length === 0 && parsed.videoCount !== null && !sufficiency.insufficient) {
    if (!/impresi[^.]{0,60}(belum tercatat|tidak ada|belum ada)/i.test(warningsText)) {
      return 'Impresi per video tidak ada di data tempelan: dataWarnings Analis wajib menyebut impresi belum tercatat.';
    }
  }

  // 6. Perbandingan hanya video sejenis.
  for (const dimension of parsed.mixedDimensions) {
    const warned = output.dataWarnings.some(
      (warning) =>
        new RegExp(dimension, 'i').test(warning) &&
        /tidak sebanding|beda|berbeda|tidak bisa dibandingkan|jangan dibandingkan|pisahkan/i.test(
          warning
        )
    );
    if (!warned) {
      return `Data tempelan mencampur ${dimension} yang berbeda: dataWarnings Analis wajib memperingatkan perbandingan ${dimension} tidak sebanding dan harus dipisahkan.`;
    }
  }

  // 7. testPlan lengkap: satu perubahan, sampel, durasi, target angka.
  if (!output.testPlan || output.testPlan.length === 0) {
    return 'Analis wajib minimal satu testPlan terukur.';
  }
  const changeDomains: Array<[string, RegExp]> = [
    ['hook/pembuka', /hook|pembuka|kalimat pertama/i],
    ['judul', /judul/i],
    ['thumbnail', /thumbnail/i],
    ['pacing/ritme', /pacing|ritme/i],
    ['cliffhanger', /cliffhanger/i],
    ['musik/audio', /musik|audio/i],
    ['caption', /caption/i],
    ['durasi', /durasi video|panjang video/i],
    ['visual', /visual|gambar/i],
    ['naskah/dialog', /naskah|dialog/i],
  ];
  for (const [index, plan] of output.testPlan.entries()) {
    if (!meaningfulAnalystText(plan.hypothesis, 6, 32)) {
      return `testPlan Analis ${index + 1} hypothesis wajib bermakna spesifik.`;
    }
    if (!meaningfulAnalystText(plan.change, 4, 24)) {
      return `testPlan Analis ${index + 1} change wajib satu perubahan konkret bermakna.`;
    }
    const domainsHit = changeDomains.filter(([, pattern]) => pattern.test(plan.change));
    if (domainsHit.length > 1 || /sekaligus|dan juga|serta mengubah/i.test(plan.change)) {
      return `testPlan Analis ${index + 1} wajib satu perubahan utama saja, bukan mengubah ${domainsHit.map(([name]) => name).join(' + ')} sekaligus.`;
    }
    if (
      !plan.sampleSize ||
      analystNumbersIn(plan.sampleSize).length === 0 ||
      !/video|sampel|konten|unggahan/i.test(plan.sampleSize)
    ) {
      return `testPlan Analis ${index + 1} sampleSize wajib jumlah video/sampel tes yang jelas.`;
    }
    if (
      !plan.duration ||
      analystNumbersIn(plan.duration).length === 0 ||
      !/hari|minggu|bulan|video terbit|unggahan/i.test(plan.duration)
    ) {
      return `testPlan Analis ${index + 1} duration wajib lama tes yang jelas (hari/minggu/video terbit).`;
    }
    if (!meaningfulAnalystText(plan.successMetric, 5, 28)) {
      return `testPlan Analis ${index + 1} successMetric wajib bermakna spesifik.`;
    }
    const successMetricId = analystMetricOfText(plan.successMetric);
    if (!successMetricId) {
      return `testPlan Analis ${index + 1} successMetric wajib menyebut metrik hierarki yang diuji (retensi awal/APV/CTR).`;
    }
    const successNumbers = analystNumbersIn(plan.successMetric).map((n) => n.value);
    if (successNumbers.length === 0) {
      return `testPlan Analis ${index + 1} successMetric wajib target angka yang jelas.`;
    }
    if (successMetricId === 'retentionEarly' || successMetricId === 'apv') {
      const threshold = thresholds[successMetricId];
      if (threshold !== null && shortForm) {
        if (!successNumbers.some((number) => Math.abs(number - threshold) < 1e-9)) {
          return `testPlan Analis ${index + 1} successMetric wajib target ambang rumah ${ANALYST_METRIC_LABELS[successMetricId]} ${threshold}%.`;
        }
      } else if (
        threshold === null &&
        !/belum dikonfigurasi/i.test(plan.successMetric) &&
        !successNumbers.some((number) => parsed.dataNumbers.has(analystNumberKey(number)))
      ) {
        return `testPlan Analis ${index + 1} successMetric wajib target angka dari data tempelan atau menandai ambang belum dikonfigurasi.`;
      }
    } else if (
      !successNumbers.some((number) => parsed.dataNumbers.has(analystNumberKey(number)))
    ) {
      return `testPlan Analis ${index + 1} successMetric CTR wajib target angka dari data tempelan, bukan karangan.`;
    }
  }

  // 9. Kesimpulan akhir satu baris konsisten diagnosis/data.
  const conclusion = output.mainConclusion;
  if (!conclusion) {
    return 'Analis wajib mainConclusion terstruktur: masalah utama hook/isi/judul/belum cukup data beserta ringkasan satu baris.';
  }
  if (/\n/.test(conclusion.summary) || !meaningfulAnalystText(conclusion.summary, 6, 32)) {
    return 'mainConclusion.summary Analis wajib kesimpulan satu baris bermakna sederhana untuk user.';
  }
  const expectedProblem = expectedAnalystMainProblem(facts, parsed);
  if (conclusion.mainProblem !== expectedProblem) {
    return `mainConclusion Analis tidak konsisten dengan diagnosis/data: masalah utama seharusnya ${expectedProblem}, bukan ${conclusion.mainProblem}.`;
  }
  const summaryPatterns: Record<AnalystMainProblem, RegExp> = {
    hook: /hook|pembuka|retensi/i,
    isi: /isi|pacing|apv|cliffhanger/i,
    judul: /judul|thumbnail|ctr/i,
    belum_cukup_data: /belum cukup data|data.*(kurang|sedikit)|belum tercatat/i,
    tidak_ada_masalah_utama: /tidak ada masalah utama|ambang.*(tercapai|lolos)|lolos ambang/i,
  };
  if (!summaryPatterns[conclusion.mainProblem].test(conclusion.summary)) {
    return 'mainConclusion.summary Analis wajib menyebut masalah utamanya dengan bahasa sederhana yang konsisten.';
  }

  // 8. Anti angka karangan: angka output hanya dari data tempelan,
  // ambang rumah config, periode, hierarki 3-5 detik, atau turunan
  // terhitung (median/rata-rata/selisih ambang/jumlah video).
  const allowedNumbers = new Set<string>(parsed.dataNumbers);
  for (const number of analystNumbersIn(facts.period ?? '')) {
    allowedNumbers.add(analystNumberKey(number.value));
  }
  for (const value of [
    brief.minRetentionEarlyPct,
    brief.minApvPct,
    brief.maxCompetitionScore,
    brief.minSampleVideos,
    brief.minImpressionsPerVideo,
    parsed.videoCount,
    3,
    5,
  ]) {
    if (value !== null && value !== undefined) allowedNumbers.add(analystNumberKey(value));
  }
  for (const metric of ANALYST_METRIC_ORDER) {
    const metricValues = parsed.values[metric];
    const median = medians[metric];
    if (median !== null) {
      allowedNumbers.add(analystNumberKey(median));
      allowedNumbers.add(analystNumberKey(Math.round(median)));
      allowedNumbers.add(analystNumberKey(Math.round(median * 10) / 10));
    }
    if (metricValues.length > 0) {
      const mean = metricValues.reduce((sum, value) => sum + value, 0) / metricValues.length;
      allowedNumbers.add(analystNumberKey(mean));
      allowedNumbers.add(analystNumberKey(Math.round(mean)));
      allowedNumbers.add(analystNumberKey(Math.round(mean * 10) / 10));
      allowedNumbers.add(analystNumberKey(metricValues.length));
    }
    if (metric !== 'ctr') {
      const threshold = thresholds[metric];
      if (threshold !== null && median !== null) {
        const diff = Math.abs(threshold - median);
        allowedNumbers.add(analystNumberKey(diff));
        allowedNumbers.add(analystNumberKey(Math.round(diff)));
        allowedNumbers.add(analystNumberKey(Math.round(diff * 10) / 10));
      }
    }
  }
  const medianImpressions = analystMedian(parsed.impressions);
  if (medianImpressions !== null) {
    allowedNumbers.add(analystNumberKey(medianImpressions));
    allowedNumbers.add(analystNumberKey(Math.round(medianImpressions)));
  }
  const outputTexts: Array<[string, string]> = [
    ...output.diagnosis.flatMap((item, index): Array<[string, string]> => [
      [`diagnosis ${index + 1}`, item.finding],
      [`evidence diagnosis ${index + 1}`, item.evidence],
    ]),
    ...output.recommendations.map(
      (item, index): [string, string] => [`rekomendasi ${index + 1}`, item]
    ),
    ...output.testPlan.flatMap((plan, index): Array<[string, string]> => [
      [`testPlan ${index + 1} hypothesis`, plan.hypothesis],
      [`testPlan ${index + 1} change`, plan.change],
      [`testPlan ${index + 1} successMetric`, plan.successMetric],
    ]),
    ...output.dataWarnings.map(
      (item, index): [string, string] => [`dataWarnings ${index + 1}`, item]
    ),
    ['mainConclusion.summary', conclusion.summary],
  ];
  for (const [label, text] of outputTexts) {
    for (const number of analystNumbersIn(text)) {
      if (!allowedNumbers.has(analystNumberKey(number.value))) {
        return `Angka ${number.token} pada ${label} Analis tidak ada di data tempelan/ambang rumah; dilarang mengarang angka.`;
      }
    }
  }

  return null;
}

/**
 * Output Analis Gaya Visual mewajibkan atribut produksi terstruktur
 * (kamera, cahaya, kostum, template prompt gambar kunci dan
 * image-to-video) agar Sutradara tidak mengarang jembatan dari ciri
 * abstrak. Tiap atribut wajib penanda bukti evidenceType. Bila
 * referensi tidak menunjukkan suatu atribut, nilainya wajib
 * menyatakan belum teramati dengan confidence low, bukan karangan.
 * Skema profil tersimpan tetap opsional agar profil lama terbaca;
 * gerbang kontekstual di bawah memeriksa isi output baru.
 */
function styleOutAttribute<T extends z.ZodTypeAny>(valueSchema: T) {
  return createStyleAttributeSchema(valueSchema).extend({
    evidenceType: StyleEvidenceTypeSchema.describe(
      'Penanda bukti: direct_visual = didukung langsung referensi yang diberikan (gambar/frame/deskripsi manual), local_metric = metrik lokal browser (hanya ritme/warna), guess = tebakan/belum teramati dan wajib confidence low.'
    ),
  });
}

const styleOutText = () => styleOutAttribute(z.string().trim().min(1).max(2000));

export const styleAnalystOut = z.object({
  suggestedName: z.string().trim().min(1).max(200),
  oneLineSummary: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe(
      'Ringkasan gaya satu baris untuk user, konsisten hanya dengan atribut teramati; wajib diisi menurut gerbang.'
    ),
  attributes: StyleAttributesSchema.extend({
    rhythm: styleOutAttribute(RhythmValueSchema),
    hookVisual: styleOutText(),
    color: styleOutAttribute(ColorValueSchema),
    onScreenText: styleOutText(),
    subtitle: styleOutText(),
    assets: styleOutText(),
    composition: styleOutText(),
    transitions: styleOutText(),
    audio: styleOutText(),
    thumbnail: styleOutText(),
    camera: styleOutText(),
    lighting: styleOutText(),
    costume: styleOutText(),
    keyframePromptTemplate: styleOutText(),
    imageToVideoPromptTemplate: styleOutText(),
  }),
});
export type StyleAnalystOutput = z.infer<typeof styleAnalystOut>;

export interface StyleAnalystGateFacts {
  referenceType?: string | null;
  youtubeUrl?: string | null;
  descriptionText?: string | null;
  note?: string | null;
  localMetrics?: {
    estimatedCutsPerMin?: number | null;
    avgShotSec?: number | null;
    dominantColors?: readonly string[] | null;
    sampledDurationSec?: number | null;
    denseFrameCount?: number | null;
  } | null;
  frameCountProvided?: number | null;
  imageCountProvided?: number | null;
  /** Media visual benar-benar diteruskan ke provider yang mendukungnya. */
  hasVisualEvidence?: boolean;
  isMockSimulation?: boolean;
}

type StyleOutAttributeKey = keyof StyleAnalystOutput['attributes'];

const STYLE_ATTRIBUTE_LABELS: Record<StyleOutAttributeKey, string> = {
  rhythm: 'ritme',
  hookVisual: 'hook visual',
  color: 'warna',
  onScreenText: 'teks layar',
  subtitle: 'subtitle',
  assets: 'aset',
  composition: 'komposisi',
  transitions: 'transisi',
  audio: 'audio',
  thumbnail: 'thumbnail',
  camera: 'kamera',
  lighting: 'cahaya',
  costume: 'kostum',
  keyframePromptTemplate: 'template gambar kunci',
  imageToVideoPromptTemplate: 'template image-to-video',
};

const STYLE_ATTRIBUTE_KEYS = Object.keys(
  STYLE_ATTRIBUTE_LABELS
) as StyleOutAttributeKey[];

const STYLE_UNOBSERVED =
  /\b(belum|tidak|tak)\s+(teramati|terlihat|dapat diamati|bisa diamati|terbaca|terdengar)\b/i;

const GENERIC_STYLE_WORDS = new Set([
  'bagus', 'baik', 'menarik', 'hangat', 'bersih', 'sederhana', 'umum',
  'standar', 'biasa', 'normal', 'netral', 'profesional', 'elegan',
  'estetik', 'keren', 'indah', 'nyaman', 'berkualitas', 'optimal',
  'relevan', 'sesuai', 'gaya', 'visual', 'kamera', 'cahaya', 'kostum',
  'warna', 'mood', 'nuansa', 'tampilan', 'video', 'konten', 'potongan',
  'transisi', 'audio', 'musik', 'thumbnail', 'teks', 'layar', 'subtitle',
  'aset', 'komposisi', 'framing', 'ritme', 'tempo', 'profil', 'style',
  'sekali', 'sangat', 'amat', 'banget', 'lebih', 'paling',
]);

function meaningfulStyleText(
  text: string | null | undefined,
  minWords = 3,
  minChars = 14
): boolean {
  if (!meaningfulScriptText(text, minWords, minChars)) return false;
  const words = scriptWords(text ?? '');
  return words.some((word) => !GENERIC_STYLE_WORDS.has(word));
}

function styleAttributeText(
  output: StyleAnalystOutput,
  key: StyleOutAttributeKey
): string {
  const attr = output.attributes[key];
  if (key === 'rhythm') return output.attributes.rhythm.value.pattern;
  if (key === 'color') {
    return `${output.attributes.color.value.mood} ${output.attributes.color.value.dominantColors.join(' ')}`;
  }
  return typeof attr.value === 'string' ? attr.value : '';
}

function isStyleUnobserved(text: string): boolean {
  return STYLE_UNOBSERVED.test(text);
}

function isMockLabeled(text: string): boolean {
  return /\[simulasi mock\]/i.test(text);
}

const STYLE_DOMAIN_PATTERNS: Partial<Record<StyleOutAttributeKey, RegExp>> = {
  camera:
    /\b(medium close|close up|wide shot|full shot|statis|dorong masuk|zoom|pan|tracking|handheld|sudut rendah|sudut tinggi|eye level|over shoulder|kamera bergerak|kamera mengikuti)\b/i,
  lighting:
    /\b(cahaya|lampu|neon|matahari|bayangan|backlight|rim light|terang|gelap)\b/i,
  costume:
    /\b(pakaian|kasual|kemeja|kaos|dress|gaun|jas|seragam|hoodie|celana|rok|tanpa logo)\b/i,
  composition:
    /\b(tengah bingkai|sepertiga|rule of thirds|simetris|ruang aman|foreground|komposisi)\b/i,
  color:
    /(#[0-9a-f]{6}\b|\b(palet|warna dominan|merah|biru|hijau|kuning|ungu|oranye|pink|cokelat|hitam|putih|abu)\b)/i,
};

function styleTemplateFactText(template: string): string {
  return template
    .replace(/\b(kamera|cahaya|kostum|komposisi|warna)\s*\{[a-z]+\}/gi, ' ')
    .replace(/\{[a-z]+\}/gi, ' ')
    .replace(/tanpa tangan cacat/gi, ' ')
    .replace(/tanpa teks acak/gi, ' ')
    .replace(/tanpa (?:muka|wajah)(?:\s+presenter|\s+aktor)?/gi, ' ')
    .replace(/\bfaceless\b/gi, ' ')
    .replace(/wajah tidak berubah/gi, ' ')
    .replace(/tanpa wajah berubah(?:\/morphing)?/gi, ' ')
    .replace(/wajah\/kostum\/cahaya tetap/gi, ' ')
    .replace(/subjek\/objek\/cahaya\/komposisi tetap/gi, ' ')
    .replace(/\b(wajah|kostum|cahaya|lokasi|subjek|objek|komposisi) tetap\b/gi, ' ')
    .replace(/\bkostum\b/gi, ' ')
    .replace(/\[simulasi mock\]/gi, ' ');
}

const FACELESS_STYLE_TEXT =
  /\b(faceless|tanpa\s+(?:muka|wajah|presenter|aktor)|no[\s-]?face|tidak\s+(?:menampilkan|ada|terlihat)\s+(?:muka|wajah|presenter|aktor)|(?:muka|wajah)\s+tidak\s+(?:ditampilkan|terlihat|tampak))\b/i;
const ACTOR_STYLE_TEXT =
  /\b(beraktor|wajah\s+(?:aktor|presenter)\s+(?:tampil|terlihat|close)|presenter\s+(?:tampil|berbicara|di depan kamera)|aktor\s+(?:tampil|berdialog|di depan kamera))\b/i;

/**
 * Mode template gaya ditentukan deskripsi/catatan user lebih dulu, lalu
 * observasi model pada atribut non-template. Gaya faceless tidak boleh
 * dipaksa konsistensi wajah; gaya beraktor tetap wajib wajah tetap.
 */
export function isFacelessStyleMode(
  facts: StyleAnalystGateFacts,
  output?: StyleAnalystOutput | null
): boolean {
  const userText = `${facts.descriptionText ?? ''} ${facts.note ?? ''}`;
  if (FACELESS_STYLE_TEXT.test(userText)) return true;
  if (ACTOR_STYLE_TEXT.test(userText)) return false;
  if (!output) return false;
  const observedText = [
    output.suggestedName ?? '',
    output.oneLineSummary ?? '',
    ...STYLE_ATTRIBUTE_KEYS.filter(
      (key) =>
        key !== 'keyframePromptTemplate' && key !== 'imageToVideoPromptTemplate'
    ).map((key) => styleAttributeText(output, key)),
  ].join(' ');
  return FACELESS_STYLE_TEXT.test(observedText);
}

export function styleAnalystRepairGuidance(
  facts: StyleAnalystGateFacts
): string {
  const confidenceGuidance =
    ' Atribut belum teramati/tebakan wajib evidenceType guess dan confidence low; jangan menaikkan keyakinan atribut yang tidak benar-benar teramati.';
  return (
    (isFacelessStyleMode(facts)
      ? 'Mode gaya ini FACELESS/tanpa muka menurut deskripsi/catatan user: template gambar kunci dan image-to-video wajib menyebut tanpa muka/wajah, placeholder {subjek} (atau {objek}) {aksi} {lokasi}, larangan tanpa tangan cacat + tanpa teks acak; image-to-video wajib subjek/objek tetap, cahaya tetap, komposisi tetap, dan kostum tetap hanya bila kostum memang ada/teramati. JANGAN memakai wajah tetap/wajah tidak berubah dan jangan memaksakan {aktor}/{emosi}.'
      : 'Tentukan mode dari deskripsi/catatan user + observasi referensi. Bila faceless/tanpa muka: template wajib tanpa muka/wajah, placeholder {subjek} (atau {objek}) {aksi} {lokasi}, image-to-video subjek/objek tetap + cahaya tetap + komposisi tetap (+ kostum tetap hanya bila ada), tanpa wajah tetap. Bila beraktor/wajah tampil: template wajib placeholder {aktor} {kostum} {emosi} {aksi} {lokasi}, wajah tidak berubah, image-to-video wajah/kostum/cahaya tetap.') +
    confidenceGuidance
  );
}

/**
 * Normalisasi jujur output model sebelum gerbang: atribut yang isinya
 * belum teramati atau ditandai tebakan tidak boleh mengaku keyakinan
 * medium/high. Server menurunkannya menjadi confidence low (dan
 * evidenceType guess untuk yang belum teramati) sebagai penanda yang
 * tersimpan di profil, bukan menolak seluruh profil hanya karena label
 * keyakinan model terlalu tinggi. Ini downgrade saja: isi atribut tidak
 * diubah, atribut kosong/generik dan template salah tetap ditolak
 * gerbang sesudahnya.
 */
export function normalizeStyleAnalystConfidence(
  output: StyleAnalystOutput
): StyleAnalystOutput {
  const normalized = structuredClone(output);
  for (const key of STYLE_ATTRIBUTE_KEYS) {
    const attr = normalized.attributes[key];
    const unobserved = isStyleUnobserved(styleAttributeText(normalized, key));
    if (unobserved) {
      attr.evidenceType = 'guess';
      attr.confidence = 'low';
    } else if (attr.evidenceType === 'guess') {
      attr.confidence = 'low';
    }
  }
  return normalized;
}

function appendTemplateSentence(template: string, sentence: string): string {
  const trimmed = template.trim();
  if (!trimmed) return sentence;
  return /[.!?]$/.test(trimmed) ? `${trimmed} ${sentence}` : `${trimmed}. ${sentence}`;
}

/**
 * Normalisasi server-side frasa baku template gaya. Model kadang menulis
 * isi gaya yang benar tapi lupa frasa kontinuitas wajib (kasus live:
 * template faceless tanpa "subjek/objek tetap, cahaya tetap, komposisi
 * tetap"), dan retry pun mengulang kekurangan yang sama sehingga seluruh
 * profil ditolak. Frasa baku itu bukan isi gaya, jadi server menambahkannya
 * sebagai kalimat penutup tanpa mengubah isi gaya lain. Template kosong/
 * generik tidak diselamatkan, dan faceless yang memaksakan wajah tetap
 * tetap ditolak gerbang sesudahnya.
 */
export function normalizeStyleAnalystTemplates(
  output: StyleAnalystOutput,
  facts: StyleAnalystGateFacts
): StyleAnalystOutput {
  const normalized = structuredClone(output);
  const facelessStyle = isFacelessStyleMode(facts, normalized);
  const costumeObserved =
    !isStyleUnobserved(styleAttributeText(normalized, 'costume')) &&
    normalized.attributes.costume.evidenceType !== 'guess';

  for (const key of [
    'keyframePromptTemplate',
    'imageToVideoPromptTemplate',
  ] as const) {
    const attr = normalized.attributes[key];
    let template = attr.value ?? '';
    // Kosong/generik: biarkan gerbang menolak, jangan ditambal jadi lolos.
    if (!meaningfulStyleText(styleTemplateFactText(template), 3, 14)) continue;
    // Faceless memaksakan wajah tetap: biarkan gerbang menolak.
    if (facelessStyle && /wajah\s+tetap|wajah tidak berubah/i.test(template)) {
      continue;
    }

    const missingPlaceholders: string[] = [];
    if (facelessStyle) {
      if (
        !template.includes('{subjek}') &&
        !template.includes('{objek}') &&
        !template.includes('{aktor}')
      ) {
        missingPlaceholders.push('{subjek}');
      }
      for (const placeholder of ['{aksi}', '{lokasi}']) {
        if (!template.includes(placeholder)) missingPlaceholders.push(placeholder);
      }
    } else {
      for (const placeholder of ['{aktor}', '{kostum}', '{emosi}', '{aksi}', '{lokasi}']) {
        if (!template.includes(placeholder)) missingPlaceholders.push(placeholder);
      }
    }
    if (missingPlaceholders.length > 0) {
      template = appendTemplateSentence(
        template,
        `${missingPlaceholders.join(' ')}.`
      );
    }

    if (key === 'keyframePromptTemplate' && !/9\s*:\s*16/.test(template)) {
      template = appendTemplateSentence(template, 'Vertikal 9:16.');
    }
    if (facelessStyle && !/tanpa\s+(?:muka|wajah)|\bfaceless\b/i.test(template)) {
      template = appendTemplateSentence(template, 'Tanpa muka/wajah.');
    }
    if (!/tanpa tangan cacat/i.test(template)) {
      template = appendTemplateSentence(template, 'Tanpa tangan cacat.');
    }
    if (!/tanpa teks acak/i.test(template)) {
      template = appendTemplateSentence(template, 'Tanpa teks acak.');
    }
    if (!facelessStyle && !/wajah tidak berubah|tanpa wajah berubah/i.test(template)) {
      template = appendTemplateSentence(template, 'Wajah tidak berubah.');
    }

    if (key === 'imageToVideoPromptTemplate') {
      if (facelessStyle) {
        const continuityComplete =
          (/subjek\/objek(?:\/cahaya\/komposisi)? tetap/i.test(template) ||
            ((/subjek tetap/i.test(template) || /objek tetap/i.test(template)) &&
              /cahaya tetap/i.test(template) &&
              /komposisi tetap/i.test(template))) &&
          /cahaya tetap/i.test(template) &&
          /komposisi tetap/i.test(template);
        if (!continuityComplete) {
          template = appendTemplateSentence(
            template,
            'Subjek/objek tetap, cahaya tetap, komposisi tetap, tanpa wajah.'
          );
        }
        const costumeInTemplate = /\{kostum\}|\bkostum\b/i.test(template);
        if ((costumeObserved || costumeInTemplate) && !/kostum tetap/i.test(template)) {
          template = appendTemplateSentence(template, 'Kostum tetap.');
        }
      } else {
        const continuityComplete =
          /wajah\/kostum\/cahaya tetap/i.test(template) ||
          (/wajah tetap/i.test(template) &&
            /kostum tetap/i.test(template) &&
            /cahaya tetap/i.test(template));
        if (!continuityComplete) {
          template = appendTemplateSentence(
            template,
            'Wajah tetap, kostum tetap, cahaya tetap.'
          );
        }
      }
    }
    attr.value = template;
  }
  return normalized;
}

/**
 * Gerbang audit Analis Gaya Visual: atribut spesifik bermakna, belum
 * teramati/tebakan confidence low, penanda bukti cocok bukti yang
 * benar-benar diberikan, template placeholder + larangan lengkap dan
 * tidak memuat atribut belum teramati sebagai fakta, nama bermakna,
 * referensi link tanpa bukti tidak boleh sok mendeskripsikan, dan
 * ringkasan satu baris konsisten atribut teramati.
 */
export function styleAnalystGateViolation(
  output: StyleAnalystOutput | null | undefined,
  facts: StyleAnalystGateFacts
): string | null {
  if (!output) return 'Output Analis Gaya Visual tidak tersedia.';
  const description = (facts.descriptionText ?? '').trim();
  const hasDescription =
    description.length >= 10 && !/^https?:\/\/\S+$/i.test(description);
  const metrics = facts.localMetrics;
  const hasMetrics = Boolean(
    metrics &&
      (metrics.avgShotSec != null ||
        metrics.estimatedCutsPerMin != null ||
        (metrics.dominantColors?.length ?? 0) > 0 ||
        (metrics.sampledDurationSec ?? 0) > 0 ||
        (metrics.denseFrameCount ?? 0) > 0)
  );
  const hasVisual =
    facts.hasVisualEvidence ??
    ((facts.frameCountProvided ?? 0) > 0 || (facts.imageCountProvided ?? 0) > 0);
  const noEvidence = !hasVisual && !hasMetrics && !hasDescription;
  const linkOnly = facts.referenceType === 'youtube_link' && noEvidence;

  const observedKeys: StyleOutAttributeKey[] = [];
  const seenValues = new Map<string, StyleOutAttributeKey>();

  for (const key of STYLE_ATTRIBUTE_KEYS) {
    const attr = output.attributes[key];
    const label = STYLE_ATTRIBUTE_LABELS[key];
    const text = styleAttributeText(output, key);
    const unobserved = isStyleUnobserved(text);
    const isTemplate =
      key === 'keyframePromptTemplate' || key === 'imageToVideoPromptTemplate';

    if (!attr.evidenceType) {
      return `Atribut ${label} wajib evidenceType (direct_visual, local_metric, atau guess).`;
    }
    if (attr.source === 'manual') {
      return `Atribut ${label} dari model tidak boleh mengaku source manual.`;
    }
    if (noEvidence && !isTemplate && !unobserved) {
      return linkOnly
        ? `Referensi cuma link tanpa gambar, metrik, atau deskripsi bukti: atribut ${label} wajib belum teramati, tidak boleh sok mendeskripsikan gaya.`
        : `Tanpa gambar, metrik, atau deskripsi bukti: atribut ${label} wajib belum teramati.`;
    }

    if (attr.evidenceType === 'local_metric') {
      if (key !== 'rhythm' && key !== 'color') {
        return `Atribut ${label} tidak boleh evidenceType local_metric; metrik lokal hanya ritme dan warna.`;
      }
      if (!hasMetrics) {
        return `Atribut ${label} mengaku local_metric padahal metrik lokal tidak diberikan.`;
      }
      if (attr.source !== 'local_metric') {
        return `Atribut ${label} evidenceType local_metric wajib source local_metric.`;
      }
    } else if (attr.source === 'local_metric') {
      return `Atribut ${label} source local_metric wajib evidenceType local_metric.`;
    }
    if (attr.evidenceType === 'direct_visual' && !hasVisual && !hasDescription) {
      return `Atribut ${label} mengaku direct_visual padahal tidak ada gambar/frame/deskripsi bukti yang diberikan.`;
    }
    if (
      facts.referenceType === 'upload_images' &&
      attr.evidenceType === 'direct_visual' &&
      (key === 'audio' || key === 'transitions' || key === 'rhythm')
    ) {
      return `Atribut ${label} tidak bisa direct_visual dari gambar diam; tandai guess atau belum teramati.`;
    }
    if ((unobserved || attr.evidenceType === 'guess') && attr.confidence !== 'low') {
      return `Atribut ${label} belum teramati/tebakan wajib confidence low.`;
    }
    if (unobserved && attr.evidenceType !== 'guess') {
      return `Atribut ${label} belum teramati wajib evidenceType guess.`;
    }
    if (!isTemplate && !unobserved) {
      const minWords = key === 'color' ? 2 : 3;
      const minChars = key === 'color' ? 10 : 14;
      const mainText =
        key === 'color' ? output.attributes.color.value.mood : text;
      if (!meaningfulStyleText(mainText, minWords, minChars)) {
        return `Atribut ${label} wajib spesifik bermakna, bukan generik seperti "kamera bagus" atau "cahaya hangat".`;
      }
      const normalized = normalizeDialogueText(text);
      const duplicateOf = seenValues.get(normalized);
      if (duplicateOf) {
        return `Atribut ${label} duplikat persis dengan ${STYLE_ATTRIBUTE_LABELS[duplicateOf]}; tiap atribut wajib isi sendiri.`;
      }
      seenValues.set(normalized, key);
      if (attr.evidenceType !== 'guess') observedKeys.push(key);
    }
  }

  // Ritme/warna: angka dan warna dominan tidak boleh karangan.
  const rhythm = output.attributes.rhythm;
  const rhythmNumbers = [rhythm.value.avgShotSec, rhythm.value.cutsPerMin].filter(
    (value) => value != null
  ) as number[];
  if (rhythmNumbers.length > 0) {
    if (rhythmNumbers.some((value) => !Number.isFinite(value) || value <= 0)) {
      return 'Angka ritme wajib positif dan masuk akal.';
    }
    if (rhythm.evidenceType === 'local_metric') {
      const close = (a: number | null | undefined, b: number | null | undefined) =>
        a == null || b == null || Math.abs(a - b) < 0.051;
      if (
        !close(rhythm.value.avgShotSec, metrics?.avgShotSec) ||
        !close(rhythm.value.cutsPerMin, metrics?.estimatedCutsPerMin)
      ) {
        return 'Angka ritme local_metric wajib sama dengan metrik lokal yang diberikan.';
      }
    } else if (
      !rhythmNumbers.every((value) =>
        description.includes(String(value).replace('.', ','))
      ) &&
      !rhythmNumbers.every((value) => description.includes(String(value)))
    ) {
      return 'Angka ritme hanya boleh dari metrik lokal atau angka yang tertulis di deskripsi bukti.';
    }
  }
  const color = output.attributes.color;
  const colorUnobserved = isStyleUnobserved(color.value.mood);
  if (!colorUnobserved && color.evidenceType !== 'guess') {
    if (color.value.dominantColors.length === 0) {
      return 'Warna teramati wajib minimal satu warna dominan.';
    }
  }
  if (
    (colorUnobserved || color.evidenceType === 'guess') &&
    color.value.dominantColors.length > 0 &&
    !(facts.isMockSimulation && isMockLabeled(color.value.mood))
  ) {
    return 'Warna belum teramati/tebakan tidak boleh memuat warna dominan sebagai fakta.';
  }
  for (const dominant of color.value.dominantColors) {
    if (!/^#[0-9a-f]{6}$/i.test(dominant.trim()) && !meaningfulStyleText(dominant, 1, 3)) {
      return 'Warna dominan wajib kode HEX valid atau nama warna bermakna.';
    }
  }
  if (color.evidenceType === 'local_metric' && metrics?.dominantColors) {
    const allowed = new Set(
      metrics.dominantColors.map((value) => value.trim().toLowerCase())
    );
    if (
      color.value.dominantColors.some(
        (value) => !allowed.has(value.trim().toLowerCase())
      )
    ) {
      return 'Warna dominan local_metric wajib sama dengan metrik lokal yang diberikan.';
    }
  }

  // Template: placeholder, larangan, dan tidak memuat fakta belum teramati.
  const templates: Array<[StyleOutAttributeKey, string]> = [
    ['keyframePromptTemplate', output.attributes.keyframePromptTemplate.value],
    [
      'imageToVideoPromptTemplate',
      output.attributes.imageToVideoPromptTemplate.value,
    ],
  ];
  const facelessStyle = isFacelessStyleMode(facts, output);
  for (const [key, template] of templates) {
    const label = STYLE_ATTRIBUTE_LABELS[key];
    if (facelessStyle) {
      if (
        !template.includes('{subjek}') &&
        !template.includes('{objek}') &&
        !template.includes('{aktor}')
      ) {
        return `${label} faceless wajib placeholder {subjek} atau {objek}.`;
      }
      for (const placeholder of ['{aksi}', '{lokasi}']) {
        if (!template.includes(placeholder)) {
          return `${label} faceless wajib placeholder ${placeholder}.`;
        }
      }
    } else {
      for (const placeholder of ['{aktor}', '{kostum}', '{emosi}', '{aksi}', '{lokasi}']) {
        if (!template.includes(placeholder)) {
          return `${label} wajib placeholder ${placeholder}.`;
        }
      }
    }
    if (!/tanpa tangan cacat/i.test(template)) {
      return `${label} wajib larangan tanpa tangan cacat.`;
    }
    if (!/tanpa teks acak/i.test(template)) {
      return `${label} wajib larangan tanpa teks acak.`;
    }
    if (facelessStyle) {
      if (!/tanpa\s+(?:muka|wajah)|\bfaceless\b/i.test(template)) {
        return `${label} faceless wajib menyebut tanpa muka/wajah.`;
      }
      if (/wajah\s+tetap|wajah tidak berubah/i.test(template)) {
        return `${label} faceless tidak boleh memaksakan wajah tetap; pakai tanpa muka/wajah dan subjek/objek tetap.`;
      }
    } else if (!/wajah tidak berubah|tanpa wajah berubah/i.test(template)) {
      return `${label} wajib larangan wajah tidak berubah.`;
    }
    if (key === 'keyframePromptTemplate' && !/9\s*:\s*16/.test(template)) {
      return 'Template gambar kunci wajib menyebut vertikal 9:16.';
    }
    if (key === 'imageToVideoPromptTemplate' && facelessStyle) {
      const costumeAttr = output.attributes.costume;
      const costumeObserved =
        !isStyleUnobserved(styleAttributeText(output, 'costume')) &&
        costumeAttr.evidenceType !== 'guess';
      const costumeInTemplate = /\{kostum\}|\bkostum\b/i.test(template);
      if (
        !(
          (/subjek\/objek(?:\/cahaya\/komposisi)? tetap/i.test(template) ||
            ((/subjek tetap/i.test(template) || /objek tetap/i.test(template)) &&
              /cahaya tetap/i.test(template) &&
              /komposisi tetap/i.test(template))) &&
          /cahaya tetap/i.test(template) &&
          /komposisi tetap/i.test(template)
        )
      ) {
        return 'Template image-to-video faceless wajib subjek/objek tetap, cahaya tetap, dan komposisi tetap (tanpa wajah).';
      }
      if ((costumeObserved || costumeInTemplate) && !/kostum tetap/i.test(template)) {
        return 'Template image-to-video faceless wajib kostum tetap bila kostum ada/teramati.';
      }
    } else if (
      key === 'imageToVideoPromptTemplate' &&
      !(/wajah\/kostum\/cahaya tetap/i.test(template) ||
        (/wajah tetap/i.test(template) &&
          /kostum tetap/i.test(template) &&
          /cahaya tetap/i.test(template)))
    ) {
      return 'Template image-to-video wajib wajah/kostum/cahaya tetap.';
    }
    const factText = styleTemplateFactText(template);
    for (const domainKey of ['camera', 'lighting', 'costume', 'composition', 'color'] as const) {
      const domainAttr = output.attributes[domainKey];
      const domainText = styleAttributeText(output, domainKey);
      const notObserved =
        isStyleUnobserved(domainText) || domainAttr.evidenceType === 'guess';
      if (
        notObserved &&
        STYLE_DOMAIN_PATTERNS[domainKey]?.test(factText) &&
        !(facts.isMockSimulation && isMockLabeled(template))
      ) {
        return `${label} memuat ${STYLE_ATTRIBUTE_LABELS[domainKey]} sebagai fakta padahal atributnya belum teramati/tebakan; pakai placeholder saja.`;
      }
    }
  }
  for (const domainKey of ['camera', 'lighting'] as const) {
    const domainAttr = output.attributes[domainKey];
    if (domainAttr.evidenceType === 'direct_visual' || domainAttr.evidenceType === 'local_metric') {
      const overlap = wordOverlapCount(
        output.attributes.keyframePromptTemplate.value,
        styleAttributeText(output, domainKey)
      );
      if (overlap < 1) {
        return `Template gambar kunci wajib merangkai ${STYLE_ATTRIBUTE_LABELS[domainKey]} teramati, bukan placeholder saja.`;
      }
    }
  }

  // Nama dan ringkasan satu baris.
  const name = output.suggestedName ?? '';
  if (
    !meaningfulStyleText(name, 2, 8) ||
    /^(profil\s+)?(gaya|style)(\s+\d+)?$/i.test(
      name.replace(/\[simulasi mock\]/gi, '').trim()
    )
  ) {
    return 'suggestedName wajib bermakna spesifik, bukan generik seperti "Gaya 1".';
  }
  if (
    observedKeys.length === 0 &&
    !facts.isMockSimulation &&
    !/belum teramati|tanpa bukti/i.test(name)
  ) {
    return 'suggestedName tidak boleh mengklaim gaya bila belum ada atribut teramati; sebut belum teramati/tanpa bukti.';
  }
  const summary = output.oneLineSummary?.trim() ?? '';
  if (!summary) {
    return 'Analis Gaya wajib oneLineSummary ringkasan gaya satu baris.';
  }
  if (/\n/.test(summary) || !meaningfulStyleText(summary, 5, 24)) {
    return 'oneLineSummary wajib satu baris bermakna spesifik.';
  }
  const summaryFactText = styleTemplateFactText(summary);
  for (const domainKey of ['camera', 'lighting', 'costume', 'composition', 'color'] as const) {
    const domainAttr = output.attributes[domainKey];
    const domainText = styleAttributeText(output, domainKey);
    const notObserved =
      isStyleUnobserved(domainText) || domainAttr.evidenceType === 'guess';
    if (
      notObserved &&
      STYLE_DOMAIN_PATTERNS[domainKey]?.test(summaryFactText) &&
      !(facts.isMockSimulation && isMockLabeled(summary))
    ) {
      return `oneLineSummary memuat ${STYLE_ATTRIBUTE_LABELS[domainKey]} padahal atributnya belum teramati/tebakan.`;
    }
  }
  if (observedKeys.length === 0) {
    if (!/belum teramati|tanpa bukti/i.test(summary) && !isMockLabeled(summary)) {
      return 'oneLineSummary wajib menyatakan belum teramati bila tidak ada atribut teramati.';
    }
  } else {
    const observedText = observedKeys
      .map((key) => styleAttributeText(output, key))
      .join(' ');
    if (wordOverlapCount(summary, observedText) < 2) {
      return 'oneLineSummary wajib konsisten menyebut atribut teramati.';
    }
  }

  return null;
}

export const OUTPUT_SCHEMAS: Record<SchemaId, z.ZodTypeAny> = {
  orchestrator: orchestratorOut,
  researcher: researcherOut,
  scriptwriter: scriptwriterOut,
  visual: visualOut,
  packaging: packagingOut,
  compliance: complianceOut,
  audit: auditOut,
  analyst: analystOut,
  styleAnalyst: styleAnalystOut,
};

function stripUnsupportedJsonSchemaKeys(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(stripUnsupportedJsonSchemaKeys);
  }
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === '$schema' || k === 'additionalProperties') continue;
      cleaned[k] = stripUnsupportedJsonSchemaKeys(v);
    }
    return cleaned;
  }
  return node;
}

export function toJsonSchema(schemaId: SchemaId): Record<string, unknown> {
  const schema = OUTPUT_SCHEMAS[schemaId];
  const raw = z.toJSONSchema(schema, { target: 'draft-7', unrepresentable: 'any' });
  return stripUnsupportedJsonSchemaKeys(raw) as Record<string, unknown>;
}
