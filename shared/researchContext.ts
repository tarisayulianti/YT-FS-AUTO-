import { z } from 'zod';
import { PLATFORMS } from './constants';
import {
  ContentModeSchema,
  normalizeContentMode,
  type ContentMode,
} from './contentMode';

/**
 * Prioritas 4: hasil riset Periset disambungkan UTUH ke Penulis Naskah.
 *
 * Modul ini daun (leaf) agar `shared/schemas.ts` (RunInput) dan
 * `shared/agentSchemas.ts` (output Periset) memakai skema hasil riset yang
 * sama tanpa impor melingkar. Skema di sini adalah satu-satunya definisi
 * bentuk output Periset; `researcherOut` di agentSchemas menunjuk ke sini.
 */

const ResearchPlatformSchema = z.enum(PLATFORMS);

/**
 * Mode konten hasil riset = mode eksplisit pilihan user. Hasil lama
 * `drama` dinormalisasi jadi `drama_percintaan` agar riwayat/cache lama
 * tetap terbaca; output baru wajib memakai tiga nilai eksplisit ini.
 */
export const ResearchContentModeSchema = z.preprocess(
  (value) => normalizeContentMode(value) ?? value,
  ContentModeSchema
);
export type ResearchContentMode = ContentMode;

const ScoreBreakdownSchema = z.object({
  topicAppeal: z.number().min(0).max(100),
  contentGap: z.number().min(0).max(100),
  nicheFit: z.number().min(0).max(100),
  productionEase: z.number().min(0).max(100),
  policySafety: z.number().min(0).max(100),
});

const dramaField = (description: string) =>
  z.string().trim().min(1).max(1000).describe(description);

/**
 * Bentuk ide riset. Field drama (conflict/hook/cliffhanger/
 * actorFeasibility) opsional pada skema simpan agar hasil riset lama
 * (faceless, 5-10 ide, tanpa field drama) tetap terbaca; skema output
 * Periset yang ketat (ResearcherOutputSchema) mewajibkannya untuk drama.
 */
const ResearchIdeaSchema = z.object({
  title: z.string(),
  reason: z.string(),
  score: z.number().min(0).max(100),
  scoreBreakdown: ScoreBreakdownSchema.optional(),
  originalAngle: z.string().optional(),
  evidence: z.string().optional(),
  /** Pilar terkait (wajib pada output baru; hasil lama boleh tanpa). */
  pillarName: z.string().trim().min(1).max(300).optional(),
  /** Seri terkait bila ide memang bagian seri itu (opsional, tidak dipaksa). */
  seriesName: z.string().trim().min(1).max(300).optional(),
  /** Konflik percintaan yang relate (wajib tiap ide drama). */
  conflict: dramaField(
    'Konflik percintaan yang relate untuk ide drama ini (mis. chat lama dibalas, cemburu, gengsi, menunggu kepastian).'
  ).optional(),
  /** Kalimat hook pembuka 3-5 detik (wajib tiap ide drama). */
  hook: dramaField(
    'Kalimat hook pembuka yang diucapkan/ditampilkan dalam 3-5 detik pertama episode drama.'
  ).optional(),
  /** Cliffhanger akhir episode yang belum terjawab (wajib tiap ide drama). */
  cliffhanger: dramaField(
    'Cliffhanger akhir episode drama: pertanyaan/pengungkapan yang belum terjawab.'
  ).optional(),
  /** Kelayakan aktor/lokasi sederhana (wajib tiap ide drama). */
  actorFeasibility: dramaField(
    'Kelayakan produksi drama: bisa dimainkan aktor terdaftar (sebut namanya bila ada) di lokasi sederhana dengan properti minim.'
  ).optional(),
});

const ResearchPillarsSchema = z
  .array(
    z.object({
      name: z.string(),
      description: z.string(),
    })
  )
  .min(3)
  .max(5);

const ResearchSeriesSchema = z
  .array(
    z.object({
      name: z.string(),
      format: z.string(),
      platform: ResearchPlatformSchema,
      /** Pilar induk seri (wajib output baru; hasil lama boleh tanpa). */
      pillarName: z.string().trim().min(1).max(300).optional(),
    })
  )
  .min(2)
  .max(4);

const ResearchCalendarSchema = z
  .array(
    z.object({
      day: z.string(),
      topic: z.string(),
      platform: ResearchPlatformSchema,
    })
  )
  .min(3)
  .max(7);

/**
 * Peta niche terstruktur (tugas 1 Periset, output baru): ringkasan niche,
 * format/angle yang sudah jenuh, celah konten spesifik beserta dasar
 * buktinya, dan catatan platform target. Dasar bukti tiap celah wajib
 * jujur: bukti dari pencarian/riset yang tersedia, atau pernyataan
 * eksplisit bukti belum cukup — dilarang mengarang data tren/kompetitor.
 */
export const NicheMapStructuredSchema = z.object({
  summary: z
    .string()
    .describe('Ringkasan niche/topik dan posisi channel di dalamnya.'),
  saturatedAngles: z
    .array(
      z
        .string()
        .describe('Satu format/angle yang sudah jenuh di niche ini.')
    )
    .min(1)
    .max(8)
    .describe('Format/angle yang sudah jenuh; minimal satu, spesifik.'),
  contentGaps: z
    .array(
      z.object({
        gap: z
          .string()
          .describe('Satu celah konten spesifik yang belum terisi.'),
        evidenceBasis: z
          .string()
          .describe(
            'Dasar bukti celah ini dari pencarian/riset yang tersedia; bila bukti belum cukup, tulis eksplisit bukti belum cukup, jangan mengarang tren/angka/kompetitor.'
          ),
      })
    )
    .min(2)
    .max(8)
    .describe('Celah konten spesifik; minimal dua, masing-masing berdasar bukti.'),
  platformNote: z
    .string()
    .describe(
      'Catatan khusus platform target (format/durasi/kebiasaan penonton platform itu); jangan mencampur aturan platform lain.'
    ),
});
export type NicheMapStructured = z.infer<typeof NicheMapStructuredSchema>;

/**
 * Bentuk simpan peta niche (toleran): hasil riset lama dengan nicheMap
 * teks bebas tetap terbaca UI/riwayat; output baru wajib terstruktur
 * (ditegakkan ResearcherOutputSchema di bawah).
 */
export const NicheMapSchema = z.union([z.string(), NicheMapStructuredSchema]);
export type NicheMap = z.infer<typeof NicheMapSchema>;

/** Peta niche sebagai teks (legacy apa adanya; terstruktur dirangkai). */
export function formatNicheMap(nicheMap: NicheMap): string {
  if (typeof nicheMap === 'string') return nicheMap;
  return [
    nicheMap.summary,
    `Sudah jenuh: ${nicheMap.saturatedAngles.join('; ')}`,
    `Celah konten: ${nicheMap.contentGaps
      .map((g) => `${g.gap} (dasar bukti: ${g.evidenceBasis})`)
      .join('; ')}`,
    `Catatan platform: ${nicheMap.platformNote}`,
  ].join('\n');
}

/**
 * Skema simpan/baca hasil riset (toleran): hasil lama 5-10 ide tanpa
 * bukti/field drama tetap valid agar riwayat, cache, dan konteks riset
 * lama tidak rusak. Output BARU Periset divalidasi skema ketat di bawah
 * dan TIDAK memuat calendar (kalender dibuat aplikasi, bukan model).
 */
export const ResearchResultSchema = z.object({
  contentMode: ResearchContentModeSchema.optional(),
  nicheMap: NicheMapSchema,
  contentPillars: ResearchPillarsSchema,
  series: ResearchSeriesSchema,
  ideas: z.array(ResearchIdeaSchema).min(5).max(10),
  /**
   * Kalender BUKAN output Periset lagi (keputusan user 9 Des 2026):
   * slot unggah dibuat aplikasi dari ide + frekuensi profil. Field ini
   * hanya dipertahankan opsional agar hasil riset lama tetap terbaca.
   */
  calendar: ResearchCalendarSchema.optional(),
});
export type ResearchResult = z.infer<typeof ResearchResultSchema>;

export type ResearchIdea = ResearchResult['ideas'][number];

/** Teks bermakna: label simulasi/contoh tes tidak dihitung sebagai isi. */
export function meaningfulResearchText(
  value: string | null | undefined,
  minLength = 12
): boolean {
  const cleaned = (value ?? '')
    .replace(/\[(?:simulasi mock|input contoh tes)\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= minLength;
}

const DRAMA_IDEA_FIELDS = [
  'conflict',
  'hook',
  'cliffhanger',
  'actorFeasibility',
] as const;
export type DramaIdeaField = (typeof DRAMA_IDEA_FIELDS)[number];

const DRAMA_IDEA_FIELD_LABELS: Record<DramaIdeaField, string> = {
  conflict: 'konflik relate (conflict)',
  hook: 'hook 3-5 detik (hook)',
  cliffhanger: 'cliffhanger akhir episode (cliffhanger)',
  actorFeasibility: 'kelayakan aktor/lokasi sederhana (actorFeasibility)',
};

/** Normalisasi nama/judul untuk cek duplikat & kaitan pilar/seri. */
export function normalizeResearchName(value: string): string {
  return value
    .toLowerCase()
    .replace(/\[(?:simulasi mock|input contoh tes)\]/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Skor total ide = rata-rata lima unsur, dibulatkan (dinyatakan di prompt). */
export function researchIdeaScoreFromBreakdown(breakdown: {
  topicAppeal: number;
  contentGap: number;
  nicheFit: number;
  productionEase: number;
  policySafety: number;
}): number {
  const values = [
    breakdown.topicAppeal,
    breakdown.contentGap,
    breakdown.nicheFit,
    breakdown.productionEase,
    breakdown.policySafety,
  ];
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

/**
 * Skema output BARU Periset (ketat, selaras prompt): tepat 10 ide,
 * contentMode eksplisit, tiap ide wajib scoreBreakdown + originalAngle +
 * evidence bermakna. Mode drama: tiap ide wajib konflik relate, hook
 * 3-5 detik, cliffhanger, dan kelayakan aktor. Mode faceless/beraktor
 * umum: field formula percintaan ditolak, bukan dipaksa lengkap.
 * Skor total = rata-rata lima unsur (dibulatkan), urutan menurun.
 */
export const ResearcherOutputSchema = z
  .object({
    contentMode: ResearchContentModeSchema,
    nicheMap: NicheMapStructuredSchema,
    contentPillars: ResearchPillarsSchema,
    series: ResearchSeriesSchema,
    ideas: z
      .array(
        ResearchIdeaSchema.extend({
          pillarName: z
            .string()
            .trim()
            .min(1)
            .max(300)
            .describe('Nama pilar terkait, persis salah satu contentPillars.'),
          scoreBreakdown: ScoreBreakdownSchema,
          originalAngle: z
            .string()
            .describe(
              'Sudut orisinal yang membedakan ide ini dari unggahan ulang/template massal.'
            ),
          evidence: z
            .string()
            .describe(
              'Ringkasan bukti riset/pencarian untuk ide ini; bila bukti belum cukup, tulis eksplisit bukti belum cukup, jangan mengarang tren/angka.'
            ),
        })
      )
      .length(10),
    // Tanpa calendar: kalender slot unggah dibuat aplikasi secara
    // deterministik dari ide terpilih + frekuensi unggah profil.
  })
  .superRefine((val, ctx) => {
    // Tugas 1 Periset: peta niche terstruktur wajib berisi, bukan generik.
    if (!meaningfulResearchText(val.nicheMap.summary)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'nicheMap.summary wajib ringkasan niche bermakna, bukan kosong/generik.',
        path: ['nicheMap', 'summary'],
      });
    }
    val.nicheMap.saturatedAngles.forEach((angle, index) => {
      if (!meaningfulResearchText(angle)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `nicheMap.saturatedAngles ${index + 1} wajib format/angle jenuh yang spesifik bermakna.`,
          path: ['nicheMap', 'saturatedAngles', index],
        });
      }
    });
    val.nicheMap.contentGaps.forEach((gap, index) => {
      if (!meaningfulResearchText(gap.gap)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `nicheMap.contentGaps ${index + 1} wajib celah konten spesifik bermakna.`,
          path: ['nicheMap', 'contentGaps', index, 'gap'],
        });
      }
      if (!meaningfulResearchText(gap.evidenceBasis)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `nicheMap.contentGaps ${index + 1} wajib evidenceBasis bermakna (dasar bukti, atau nyatakan eksplisit bukti belum cukup).`,
          path: ['nicheMap', 'contentGaps', index, 'evidenceBasis'],
        });
      }
    });
    if (!meaningfulResearchText(val.nicheMap.platformNote)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'nicheMap.platformNote wajib catatan platform target bermakna.',
        path: ['nicheMap', 'platformNote'],
      });
    }
    // Tugas 2: pilar/seri bermakna, tidak duplikat, seri nyambung pilar.
    const pillarNames = new Set<string>();
    val.contentPillars.forEach((pillar, index) => {
      if (!meaningfulResearchText(pillar.name, 3)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Pilar ${index + 1} wajib nama bermakna.`, path: ['contentPillars', index, 'name'] });
      }
      if (!meaningfulResearchText(pillar.description)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Pilar ${index + 1} wajib deskripsi bermakna, bukan generik/kosong.`, path: ['contentPillars', index, 'description'] });
      }
      const key = normalizeResearchName(pillar.name);
      if (key && pillarNames.has(key)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Pilar "${pillar.name}" duplikat; tiap pilar wajib berbeda.`, path: ['contentPillars', index, 'name'] });
      }
      pillarNames.add(key);
    });
    const seriesNames = new Set<string>();
    val.series.forEach((series, index) => {
      if (!meaningfulResearchText(series.name, 3)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Seri ${index + 1} wajib nama bermakna.`, path: ['series', index, 'name'] });
      }
      if (!meaningfulResearchText(series.format)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Seri ${index + 1} wajib format bermakna, bukan generik/kosong.`, path: ['series', index, 'format'] });
      }
      if (!series.pillarName || !pillarNames.has(normalizeResearchName(series.pillarName))) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Seri ${index + 1} wajib pillarName persis salah satu pilar konten agar nyambung ke pilar.`, path: ['series', index, 'pillarName'] });
      }
      const key = normalizeResearchName(series.name);
      if (key && seriesNames.has(key)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Seri "${series.name}" duplikat; tiap seri wajib berbeda.`, path: ['series', index, 'name'] });
      }
      seriesNames.add(key);
    });
    // Tugas 3: judul tidak duplikat, skor konsisten, peringkat menurun.
    const ideaTitles = new Set<string>();
    val.ideas.forEach((idea, index) => {
      const key = normalizeResearchName(idea.title);
      if (!meaningfulResearchText(idea.title, 3)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Ide ${index + 1} wajib judul bermakna.`, path: ['ideas', index, 'title'] });
      }
      if (key && ideaTitles.has(key)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Judul ide "${idea.title}" duplikat; 10 ide wajib berbeda.`, path: ['ideas', index, 'title'] });
      }
      ideaTitles.add(key);
      if (!meaningfulResearchText(idea.reason)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Ide ${index + 1} wajib reason bermakna.`, path: ['ideas', index, 'reason'] });
      }
      if (!pillarNames.has(normalizeResearchName(idea.pillarName))) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Ide ${index + 1} wajib pillarName persis salah satu pilar konten.`, path: ['ideas', index, 'pillarName'] });
      }
      if (idea.seriesName && !seriesNames.has(normalizeResearchName(idea.seriesName))) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Ide ${index + 1} seriesName wajib persis salah satu seri, atau kosongkan bila bukan bagian seri.`, path: ['ideas', index, 'seriesName'] });
      }
      const expectedScore = researchIdeaScoreFromBreakdown(idea.scoreBreakdown);
      if (Math.abs(idea.score - expectedScore) > 1) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Ide ${index + 1} score ${idea.score} tidak konsisten: wajib rata-rata lima unsur scoreBreakdown dibulatkan (${expectedScore}).`, path: ['ideas', index, 'score'] });
      }
      if (index > 0 && idea.score > val.ideas[index - 1].score) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Ide wajib berperingkat menurun: ide ${index + 1} (skor ${idea.score}) tidak boleh di atas ide ${index} (skor ${val.ideas[index - 1].score}).`, path: ['ideas', index, 'score'] });
      }
    });
    val.ideas.forEach((idea, index) => {
      if (!meaningfulResearchText(idea.originalAngle)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Ide ${index + 1} wajib originalAngle bermakna (sudut orisinal), bukan kosong/generik.`,
          path: ['ideas', index, 'originalAngle'],
        });
      }
      if (!meaningfulResearchText(idea.evidence)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Ide ${index + 1} wajib evidence bermakna (bukti riset, atau nyatakan eksplisit bukti belum cukup).`,
          path: ['ideas', index, 'evidence'],
        });
      }
      if (val.contentMode === 'beraktor_umum') {
        // Beraktor umum: wajib kelayakan aktor; formula percintaan ditolak.
        if (!meaningfulResearchText(idea.actorFeasibility)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Ide ${index + 1} beraktor umum wajib ${DRAMA_IDEA_FIELD_LABELS.actorFeasibility} bermakna.`,
            path: ['ideas', index, 'actorFeasibility'],
          });
        }
        for (const field of ['conflict', 'hook', 'cliffhanger'] as const) {
          if (meaningfulResearchText(idea[field])) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Ide ${index + 1} beraktor umum tidak boleh memuat field formula percintaan ${field}; kosongkan.`,
              path: ['ideas', index, field],
            });
          }
        }
      } else if (val.contentMode === 'drama_percintaan') {
        for (const field of DRAMA_IDEA_FIELDS) {
          if (!meaningfulResearchText(idea[field])) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Ide ${index + 1} drama wajib ${DRAMA_IDEA_FIELD_LABELS[field]} bermakna.`,
              path: ['ideas', index, field],
            });
          }
        }
      } else {
        // Faceless: field drama ditolak jujur, tidak dipaksa lengkap.
        for (const field of DRAMA_IDEA_FIELDS) {
          if (meaningfulResearchText(idea[field])) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Ide ${index + 1} faceless tidak boleh memuat field drama ${field}; kosongkan.`,
              path: ['ideas', index, field],
            });
          }
        }
      }
    });
  });
export type ResearcherStrictOutput = z.infer<typeof ResearcherOutputSchema>;

/**
 * Fakta gerbang mode Periset & Packaging. `contentMode` eksplisit pilihan
 * user SELALU menang atas aktor/kata kunci. `texts`/`actorNames` hanya
 * cadangan legacy untuk pemanggil lama tanpa mode eksplisit.
 */
export interface DramaContextFacts {
  /** Mode konten eksplisit pilihan user (menang atas aktor/kata kunci). */
  contentMode?: ContentMode | null;
  /** Teks profil/topik legacy; hanya dipakai bila contentMode tidak ada. */
  texts?: readonly (string | null | undefined)[];
  actorNames?: readonly string[];
}

const DRAMA_CONTEXT_PATTERN =
  /\b(drama|percintaan|romansa|romance|romantis|pacar|mantan|cemburu|sinetron|kisah cinta|chat terakhir|cuma teman|friendzone|gebetan|pdkt|restu orang tua|menunggu kepastian|selingkuh)\b/i;

/**
 * Apakah formula drama percintaan berlaku. Dengan mode eksplisit: hanya
 * drama_percintaan (aktor non-drama & topik ber kata kunci drama tidak
 * memaksa; drama tanpa aktor tetap drama). Tanpa mode eksplisit, perilaku
 * legacy lama dipertahankan untuk pemanggil lama.
 */
export function isDramaContext(facts: DramaContextFacts): boolean {
  if (facts.contentMode) return facts.contentMode === 'drama_percintaan';
  if (facts.actorNames && facts.actorNames.length > 0) return true;
  return (facts.texts ?? []).some(
    (text) => typeof text === 'string' && DRAMA_CONTEXT_PATTERN.test(text)
  );
}

const SIMPLE_LOCATION_PATTERN =
  /lokasi sederhana|kafe|kamar|ruang|rumah|jalan|taman|kantor|sekolah|warung|teras|dapur|halte|stasiun|apartemen|kos\b|studio|kelas|pantai|pasar|perpustakaan|lapangan|dapur/i;

function actorFeasibilityViolation(
  feasibility: string,
  actorNames: readonly string[],
  index: number,
  modeLabel: string
): string | null {
  const mentionsActor =
    actorNames.length === 0 ||
    /aktor terdaftar|pemeran terdaftar/i.test(feasibility) ||
    actorNames.some((name) =>
      feasibility.toLowerCase().includes(name.trim().toLowerCase())
    );
  if (!mentionsActor) {
    return `Ide ${index + 1}: actorFeasibility wajib menyebut aktor terdaftar (${actorNames.join(', ')}) yang bisa memainkan ide ini.`;
  }
  if (!SIMPLE_LOCATION_PATTERN.test(feasibility)) {
    return `Ide ${index + 1}: actorFeasibility wajib menyebut lokasi sederhana yang realistis untuk produksi ${modeLabel}.`;
  }
  return null;
}

/**
 * Gerbang mode Periset (kontekstual): output wajib contentMode sama
 * dengan mode eksplisit user. Drama percintaan: tiap ide wajib formula
 * konflik/hook/cliffhanger/kelayakan aktor (walau tanpa aktor).
 * Beraktor umum: tiap ide wajib kelayakan aktor, tanpa formula
 * percintaan. Faceless: tanpa formula drama/aktor. Tanpa mode eksplisit
 * gerbang ini tidak menebak dari aktor/kata kunci: mode pada output
 * Periset sendiri yang mengatur skema ketat.
 */
export function researchDramaViolation(
  output: ResearchResult | null | undefined,
  facts: DramaContextFacts
): string | null {
  const explicitMode = facts.contentMode ?? undefined;
  if (!explicitMode) return null;
  const mode: ContentMode = explicitMode;
  if (!output) return `Output Periset tidak tersedia untuk mode ${mode}.`;
  if (output.contentMode !== mode) {
    return mode === 'drama_percintaan'
      ? 'Mode konten eksplisit user adalah drama percintaan: Periset wajib contentMode "drama_percintaan" dengan formula konflik/hook/cliffhanger per ide, bukan mode lain.'
      : `Mode konten eksplisit user adalah ${mode}: Periset wajib contentMode "${mode}", bukan "${output.contentMode ?? 'kosong'}". Aktor/kata kunci topik tidak boleh mengubah mode pilihan user.`;
  }
  const actorNames = facts.actorNames ?? [];
  for (const [index, idea] of output.ideas.entries()) {
    if (mode === 'drama_percintaan') {
      for (const field of DRAMA_IDEA_FIELDS) {
        if (!meaningfulResearchText(idea[field])) {
          return `Ide ${index + 1} drama wajib ${DRAMA_IDEA_FIELD_LABELS[field]} bermakna.`;
        }
      }
      const violation = actorFeasibilityViolation(
        idea.actorFeasibility ?? '',
        actorNames,
        index,
        'drama'
      );
      if (violation) return violation;
    } else if (mode === 'beraktor_umum') {
      if (!meaningfulResearchText(idea.actorFeasibility)) {
        return `Ide ${index + 1} beraktor umum wajib ${DRAMA_IDEA_FIELD_LABELS.actorFeasibility} bermakna.`;
      }
      const violation = actorFeasibilityViolation(
        idea.actorFeasibility ?? '',
        actorNames,
        index,
        'beraktor umum'
      );
      if (violation) return violation;
    }
  }
  return null;
}

/**
 * Konteks riset yang dibawa RunInput, mis. dari halaman Ide ("Jadikan
 * Video"): hasil riset utuh + judul ide yang dipilih user, supaya Penulis
 * menerima sudut orisinal/bukti/pilar/seri walau Periset pipeline tidak
 * diulang. Sebelumnya hanya judul ide yang diteruskan sebagai topik.
 */
export const ResearchContextSchema = z.object({
  source: z.enum(['ideas', 'pipeline']),
  result: ResearchResultSchema,
  selectedIdeaTitle: z.string().trim().min(1).max(500).optional(),
});
export type ResearchContext = z.infer<typeof ResearchContextSchema>;

export function buildResearchContext(
  result: ResearchResult,
  selectedIdeaTitle?: string,
  source: ResearchContext['source'] = 'ideas'
): ResearchContext {
  return ResearchContextSchema.parse({
    source,
    result,
    ...(selectedIdeaTitle?.trim()
      ? { selectedIdeaTitle: selectedIdeaTitle.trim() }
      : {}),
  });
}

export const SelectedResearchIdeaSchema = z.object({
  title: z.string().min(1),
  reason: z.string().optional(),
  score: z.number().min(0).max(100).optional(),
  originalAngle: z.string().optional(),
  evidence: z.string().optional(),
  conflict: z.string().optional(),
  hook: z.string().optional(),
  cliffhanger: z.string().optional(),
  actorFeasibility: z.string().optional(),
});
export type SelectedResearchIdea = z.infer<typeof SelectedResearchIdeaSchema>;

/**
 * Ringkasan riset eksplisit untuk input Penulis Naskah. Hasil utuh tetap
 * dikirim terpisah sebagai `researchResult`; brief ini menandai ide
 * terpilih/relevan, pilar, seri, dan catatan jujur bila riset tidak ada
 * atau bukti/sudutnya belum tersedia (Penulis tidak boleh mengarang).
 */
export const ResearchBriefSchema = z.object({
  status: z.enum(['available', 'skipped', 'unavailable']),
  note: z.string().min(1).max(2000),
  nicheMap: NicheMapSchema.optional(),
  contentPillars: ResearchResultSchema.shape.contentPillars.optional(),
  series: ResearchResultSchema.shape.series.optional(),
  selectedIdea: SelectedResearchIdeaSchema.optional(),
});
export type ResearchBrief = z.infer<typeof ResearchBriefSchema>;

function normalizeTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/\[simulasi mock\]/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Ide relevan untuk topik run: cocok persis (ternormalisasi) dengan judul
 * ide terpilih, lalu dengan topik run. Tanpa kecocokan, tidak ada ide yang
 * diklaim terpilih — hasil riset utuh tetap tersedia untuk Penulis.
 */
export function findSelectedResearchIdea(
  result: ResearchResult,
  selectedIdeaTitle?: string,
  topic?: string
): ResearchIdea | undefined {
  const wanted = [selectedIdeaTitle, topic]
    .map((v) => (v ? normalizeTitle(v) : ''))
    .filter(Boolean);
  for (const target of wanted) {
    const match = result.ideas.find((idea) => normalizeTitle(idea.title) === target);
    if (match) return match;
  }
  return undefined;
}

export function buildResearchBrief(params: {
  result?: ResearchResult;
  selectedIdeaTitle?: string;
  topic?: string;
  /** Alasan riset tidak ada, mis. langkah Periset dilewati user. */
  skippedReason?: string;
}): ResearchBrief {
  if (!params.result) {
    const reason =
      params.skippedReason?.trim() ||
      'Hasil riset tidak tersedia untuk run ini (Periset dilewati atau belum dijalankan).';
    return ResearchBriefSchema.parse({
      status: params.skippedReason ? 'skipped' : 'unavailable',
      note: `${reason} Tulis naskah dari topik dan Profil Channel saja; jangan mengarang bukti, statistik, tren, atau sudut riset, dan tandai klaim faktual yang belum berdasar sebagai perlu verifikasi.`,
    });
  }

  // Ide terpilih dari halaman Ide hanya berlaku selama topik run masih
  // judul ide itu; topik yang sudah diganti tidak mewarisi pilihan lama.
  const selectedTitleStillApplies =
    !params.topic?.trim() ||
    !params.selectedIdeaTitle?.trim() ||
    normalizeTitle(params.topic) === normalizeTitle(params.selectedIdeaTitle);
  const selected = findSelectedResearchIdea(
    params.result,
    selectedTitleStillApplies ? params.selectedIdeaTitle : undefined,
    params.topic
  );
  const gaps: string[] = [];
  if (selected && !selected.originalAngle?.trim()) {
    gaps.push('sudut orisinal (originalAngle) ide terpilih belum tersedia di hasil riset');
  }
  if (selected && !selected.evidence?.trim()) {
    gaps.push('bukti (evidence) ide terpilih belum tersedia di hasil riset');
  }
  if (!selected) {
    gaps.push(
      'tidak ada ide riset yang cocok persis dengan topik run, jadi tidak ada ide yang ditandai terpilih'
    );
  }

  const selectedDramaFormula =
    params.result.contentMode !== 'faceless' &&
    params.result.contentMode !== 'beraktor_umum' &&
    selected?.conflict?.trim() && selected?.hook?.trim() && selected?.cliffhanger?.trim()
      ? ' Ide terpilih membawa formula drama (conflict/hook/cliffhanger): pakai konfliknya sebagai inti adegan, hook-nya di 3-5 detik pertama, dan cliffhanger-nya sebagai akhir episode.'
      : '';

  const note = [
    'Hasil riset tersedia utuh di researchResult (peta niche, pilar, seri, semua ide).',
    selected
      ? 'Pakai originalAngle ide terpilih sebagai pembeda naskah dan evidence-nya hanya sebagai dasar klaim; sesuaikan naskah dengan pilar/seri yang relevan dari brief ini.'
      : 'Pilih sudut dari ide/pilar/seri riset yang paling relevan dengan topik; jangan mengklaim ide tertentu sebagai pilihan user.',
    ...(selectedDramaFormula ? [selectedDramaFormula.trim()] : []),
    ...(gaps.length > 0
      ? [`Catatan jujur: ${gaps.join('; ')} — jangan mengarang penggantinya.`]
      : []),
  ].join(' ');

  return ResearchBriefSchema.parse({
    status: 'available',
    note,
    nicheMap: params.result.nicheMap,
    contentPillars: params.result.contentPillars,
    series: params.result.series,
    ...(selected
      ? {
          selectedIdea: {
            title: selected.title,
            reason: selected.reason,
            score: selected.score,
            ...(selected.originalAngle?.trim()
              ? { originalAngle: selected.originalAngle }
              : {}),
            ...(selected.evidence?.trim() ? { evidence: selected.evidence } : {}),
            ...(selected.conflict?.trim() ? { conflict: selected.conflict } : {}),
            ...(selected.hook?.trim() ? { hook: selected.hook } : {}),
            ...(selected.cliffhanger?.trim()
              ? { cliffhanger: selected.cliffhanger }
              : {}),
            ...(selected.actorFeasibility?.trim()
              ? { actorFeasibility: selected.actorFeasibility }
              : {}),
          },
        }
      : {}),
  });
}

export type ResearchCalendarSlot = NonNullable<ResearchResult['calendar']>[number];

export interface DatedResearchCalendarSlot extends ResearchCalendarSlot {
  /** Tanggal slot YYYY-MM-DD; null bila day bukan nama hari/tanggal yang dikenali. */
  dateISO: string | null;
  /** Label tampil, mis. "Senin, 14 Desember 2026" atau day apa adanya + tanpa tanggal. */
  dateLabel: string;
}

const WEEKDAY_INDEX: Record<string, number> = {
  minggu: 0,
  senin: 1,
  selasa: 2,
  rabu: 3,
  kamis: 4,
  jumat: 5,
  "jum'at": 5,
  sabtu: 6,
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};
const WEEKDAY_NAMES_ID = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
];
const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function toDateISO(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatDateLabelId(date: Date): string {
  return `${WEEKDAY_NAMES_ID[date.getDay()]}, ${date.getDate()} ${MONTH_NAMES_ID[date.getMonth()]} ${date.getFullYear()}`;
}

function parseISODateInText(text: string): Date | null {
  const match = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return toDateISO(date) ===
    `${match[1]}-${match[2]}-${match[3]}`
    ? date
    : null;
}

function parseWeekdayInText(text: string): number | null {
  const lower = text.toLowerCase();
  for (const [name, index] of Object.entries(WEEKDAY_INDEX)) {
    if (new RegExp(`\\b${name.replace("'", "\\'")}\\b`).test(lower)) {
      return index;
    }
  }
  return null;
}

/**
 * Ubah kalender riset (day = nama hari) jadi slot bertanggal nyata:
 * tanggal terdekat mulai hari referensi (termasuk hari itu sendiri),
 * slot berikutnya selalu sesudah slot sebelumnya (Senin berikutnya =
 * minggu depan). Tanggal ISO yang sudah tertulis di day dihormati apa
 * adanya. Day yang bukan nama hari/tanggal (mis. "Hari 1") ditampilkan
 * apa adanya sebagai tanpa tanggal — tidak dikarang tanggalnya.
 */
export function resolveResearchCalendarSlots(
  calendar: readonly ResearchCalendarSlot[],
  referenceDate: Date = new Date()
): DatedResearchCalendarSlot[] {
  let cursor = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  return calendar.map((slot) => {
    const isoDate = parseISODateInText(slot.day);
    if (isoDate) {
      if (isoDate >= cursor) {
        cursor = new Date(isoDate);
        cursor.setDate(cursor.getDate() + 1);
      }
      return {
        ...slot,
        dateISO: toDateISO(isoDate),
        dateLabel: formatDateLabelId(isoDate),
      };
    }
    const weekday = parseWeekdayInText(slot.day);
    if (weekday === null) {
      return {
        ...slot,
        dateISO: null,
        dateLabel: `${slot.day} (tanpa tanggal)`,
      };
    }
    const date = new Date(cursor);
    const delta = (weekday - date.getDay() + 7) % 7;
    date.setDate(date.getDate() + delta);
    cursor = new Date(date);
    cursor.setDate(cursor.getDate() + 1);
    return {
      ...slot,
      dateISO: toDateISO(date),
      dateLabel: formatDateLabelId(date),
    };
  });
}

/** Fakta pencarian untuk gerbang bukti Periset (tugas 6). */
export interface ResearchEvidenceFacts {
  /** Pencarian web benar-benar dicoba untuk run ini. */
  searchAttempted: boolean;
  /** Sumber grounding nyata yang dikembalikan server/provider. */
  sources: readonly { title: string; url: string }[];
  /** Output simulasi mock berlabel; bukan bukti nyata. */
  isMock?: boolean;
}

const INSUFFICIENT_EVIDENCE_PATTERN =
  /bukti belum cukup|belum cukup bukti|tidak ada sumber|tanpa sumber grounding|pencarian[^.]{0,60}(kosong|tidak mengembalikan|tanpa sumber|tidak tersedia|tidak dilakukan)|sumber grounding[^.]{0,40}(kosong|tidak ada)/i;

function evidenceCitesSource(
  evidence: string,
  sources: readonly { title: string; url: string }[]
): boolean {
  const normalizedEvidence = normalizeResearchName(evidence);
  const lowerEvidence = evidence.toLowerCase();
  return sources.some((source) => {
    let host = '';
    try {
      host = new URL(source.url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      host = '';
    }
    if (host && lowerEvidence.includes(host)) return true;
    const title = normalizeResearchName(source.title);
    return title.length >= 12 && normalizedEvidence.includes(title);
  });
}

/**
 * Gerbang bukti Periset: bila sumber grounding nyata kembali, evidence
 * tiap ide (dan dasar bukti celah niche) wajib menyebut sumber itu
 * (judul/domain) atau menyatakan bukti belum cukup. Bila pencarian
 * kosong/tidak dilakukan, evidence wajib menyatakan bukti belum cukup —
 * klaim tren generik tidak lolos. Mock berlabel dikecualikan jujur.
 */
export function researchEvidenceViolation(
  output: ResearchResult | null | undefined,
  facts: ResearchEvidenceFacts
): string | null {
  if (!output || facts.isMock) return null;
  const sources = facts.sources ?? [];
  const check = (text: string | undefined, label: string): string | null => {
    const value = text ?? '';
    if (INSUFFICIENT_EVIDENCE_PATTERN.test(value)) return null;
    if (sources.length > 0 && evidenceCitesSource(value, sources)) return null;
    return sources.length > 0
      ? `${label} wajib menyebut sumber grounding yang benar-benar kembali (judul/domain sumber server) atau menyatakan eksplisit bukti belum cukup.`
      : `${label} wajib menyatakan eksplisit bukti belum cukup: ${facts.searchAttempted ? 'pencarian web tidak mengembalikan sumber grounding' : 'pencarian web tidak dilakukan/tidak tersedia untuk run ini'}, jadi klaim tren/bukti tidak boleh ditulis seolah berdasar.`;
  };
  for (const [index, idea] of output.ideas.entries()) {
    const violation = check(idea.evidence, `Evidence ide ${index + 1}`);
    if (violation) return violation;
  }
  if (typeof output.nicheMap !== 'string') {
    for (const [index, gap] of output.nicheMap.contentGaps.entries()) {
      const violation = check(
        gap.evidenceBasis,
        `Dasar bukti celah niche ${index + 1}`
      );
      if (violation) return violation;
    }
  }
  return null;
}

/**
 * Frekuensi unggah profil -> slot per minggu. Rentang (2-3x/minggu)
 * memakai batas atas; harian = 7; lebih dari 1x/hari tetap 7 slot hari.
 * Teks yang tidak dikenali mengembalikan null (tidak dikarang).
 */
export function parsePostingFrequencyPerWeek(
  postingFrequency?: string | null,
  customPostingFrequency?: string | null
): number | null {
  const candidates = [postingFrequency, customPostingFrequency]
    .map((v) => (v ?? '').trim().toLowerCase())
    .filter((v) => v && v !== 'lainnya');
  for (const text of candidates) {
    if (/lebih dari\s*1\s*x\s*\/\s*hari|lebih dari sekali sehari/.test(text)) return 7;
    if (/harian|daily|setiap hari|tiap hari|1\s*x\s*\/\s*hari|sekali sehari/.test(text)) return 7;
    const range = text.match(/(\d+)\s*[-–]\s*(\d+)\s*(?:x|kali)?\s*(?:\/|per\s*)?(?:minggu|seminggu)/);
    if (range) return Math.min(7, Math.max(1, Number(range[2])));
    const single = text.match(/(\d+)\s*(?:x|kali)\s*(?:\/|per\s*)?(?:minggu|seminggu)/);
    if (single) return Math.min(7, Math.max(1, Number(single[1])));
    const perDay = text.match(/(\d+)\s*(?:x|kali)\s*(?:\/|per\s*)?hari/);
    if (perDay) return 7;
  }
  return null;
}

export interface DerivedUploadCalendar {
  /** Slot per minggu dari frekuensi profil; null bila tidak dikenali. */
  slotsPerWeek: number | null;
  slots: DatedResearchCalendarSlot[];
}

/**
 * Kalender slot unggah buatan APLIKASI (bukan Periset/model):
 * deterministik dari ide teratas berperingkat + frekuensi unggah profil.
 * Slot tersebar merata dalam 7 hari mulai tanggal referensi.
 */
export function buildDerivedUploadCalendar(params: {
  ideas: readonly { title: string }[];
  postingFrequency?: string | null;
  customPostingFrequency?: string | null;
  platform: ResearchResult['series'][number]['platform'];
  referenceDate?: Date;
}): DerivedUploadCalendar {
  const slotsPerWeek = parsePostingFrequencyPerWeek(
    params.postingFrequency,
    params.customPostingFrequency
  );
  if (!slotsPerWeek || params.ideas.length === 0) {
    return { slotsPerWeek, slots: [] };
  }
  const count = Math.min(slotsPerWeek, params.ideas.length);
  const reference = params.referenceDate ?? new Date();
  const start = new Date(
    reference.getFullYear(),
    reference.getMonth(),
    reference.getDate()
  );
  const slots = Array.from({ length: count }, (_, index) => {
    const date = new Date(start);
    date.setDate(date.getDate() + Math.floor((index * 7) / count));
    return {
      day: WEEKDAY_NAMES_ID[date.getDay()],
      topic: params.ideas[index].title,
      platform: params.platform,
      dateISO: toDateISO(date),
      dateLabel: formatDateLabelId(date),
    };
  });
  return { slotsPerWeek, slots };
}

/** Status tandaan user untuk satu slot kalender. */
export type CalendarSlotStatus = 'planned' | 'done' | 'cancelled';

export const CALENDAR_SLOT_STATUS_LABELS: Record<CalendarSlotStatus, string> = {
  planned: 'Direncanakan',
  done: 'Sudah dibuat',
  cancelled: 'Batal',
};

/** Tandaan/geseran user untuk satu slot, disimpan di browser. */
export interface CalendarSlotOverride {
  /** Status tandaan; tanpa ini = 'planned'. */
  status?: CalendarSlotStatus;
  /** Tanggal geseran YYYY-MM-DD; tanpa ini = tanggal slot asal. */
  dateISO?: string;
}

export type CalendarSlotOverrides = Record<string, CalendarSlotOverride>;

/**
 * Kunci stabil satu slot: tanggal asal + judul topik ternormalisasi.
 * Slot yang sama (topik + tanggal asal sama) dari riset berbeda dianggap
 * slot yang sama — tandaan/geserannya ikut terbawa, tidak hilang diam-diam.
 */
export function calendarSlotKey(slot: {
  dateISO: string | null;
  topic: string;
}): string {
  return `${slot.dateISO ?? 'tanpa-tanggal'}::${normalizeTitle(slot.topic)}`;
}

export interface ManagedResearchCalendarSlot extends DatedResearchCalendarSlot {
  status: CalendarSlotStatus;
  /** Tanggal asal sebelum digeser (null bila slot memang tanpa tanggal). */
  originalDateISO: string | null;
  /** True bila tanggal tampil ini hasil geseran user. */
  shifted: boolean;
}

/**
 * Terapkan tandaan/geseran user ke slot kalender turunan aplikasi.
 * Slot tanpa tanggal (dateISO null) tidak bisa digeser — tanggalnya tidak
 * dikarang. Geseran ke tanggal tidak valid diabaikan (pakai tanggal asal).
 */
export function applyCalendarOverrides(
  slots: readonly DatedResearchCalendarSlot[],
  overrides: CalendarSlotOverrides
): ManagedResearchCalendarSlot[] {
  return slots.map((slot) => {
    const override = overrides[calendarSlotKey(slot)];
    const shiftedDate =
      override?.dateISO && /^\d{4}-\d{2}-\d{2}$/.test(override.dateISO)
        ? override.dateISO
        : null;
    const canShift = slot.dateISO !== null && shiftedDate !== null;
    const dateISO = canShift ? (shiftedDate as string) : slot.dateISO;
    const date = dateISO ? parseISODateInText(dateISO) : null;
    return {
      ...slot,
      dateISO,
      dateLabel: date ? formatDateLabelId(date) : slot.dateLabel,
      status: override?.status ?? 'planned',
      originalDateISO: slot.dateISO,
      shifted: canShift && shiftedDate !== slot.dateISO,
    };
  });
}

/** Geser tanggal ISO sejumlah hari (positif = maju, negatif = mundur). */
export function shiftDateISO(dateISO: string, days: number): string {
  const date = parseISODateInText(dateISO);
  if (!date) return dateISO;
  date.setDate(date.getDate() + days);
  return toDateISO(date);
}
