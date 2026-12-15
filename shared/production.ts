import { z } from 'zod';
import { ProfileLabelSchema } from './profileLabel';

/** Batas pilihan aktor dalam satu run (UI, pipeline, dan server memakai angka yang sama). */
export const MAX_SELECTED_ACTORS = 4;
/** Foto yang diteruskan per run: maks 2 per aktor (utama + 1 pendukung). */
export const MAX_ACTOR_REFERENCE_PHOTOS_PER_RUN = MAX_SELECTED_ACTORS * 2;
export const MAX_ACTOR_REFERENCE_PHOTOS_PER_ACTOR = 2;
/** Batas biner per foto setelah diperkecil di browser (512 KB). */
export const MAX_ACTOR_PHOTO_BYTES = 512 * 1024;
/** Batas total biner semua foto dalam satu run (2 MB). */
export const MAX_ACTOR_PHOTOS_TOTAL_BYTES = 2 * 1024 * 1024;
export const ACTOR_PHOTO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** Batas aktor dalam satu file ekspor/impor JSON. */
export const MAX_EXPORT_ACTORS = 50;
/** Batas total biner foto aktor dalam satu file ekspor (4 MB; base64 ~5,3 MB, di bawah batas impor 15 MB). */
export const MAX_EXPORT_ACTOR_PHOTOS_TOTAL_BYTES = 4 * 1024 * 1024;
/** Batas jumlah foto aktor dalam satu file ekspor/impor. */
export const MAX_EXPORT_ACTOR_PHOTOS = 100;
export type ActorPhotoMimeType = (typeof ACTOR_PHOTO_MIME_TYPES)[number];

const BASE64_REGEX = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Panjang biner hasil decode base64, atau -1 bila base64 tidak valid. */
export function decodedBase64ByteLength(data: string): number {
  if (!data || data.length % 4 !== 0 || !BASE64_REGEX.test(data)) return -1;
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return (data.length / 4) * 3 - padding;
}

export const ActorReferencePhotoSchema = z.object({
  assetId: z.string().trim().min(1).max(200),
  role: z.enum(['primary', 'supporting']),
  angle: z.enum(['front', 'left', 'right', 'expression', 'full_body']).optional(),
});
export type ActorReferencePhoto = z.infer<typeof ActorReferencePhotoSchema>;

export const ActorProfileSchema = z
  .object({
    id: z.string().trim().min(1).max(100),
    characterName: z.string().trim().min(1).max(100),
    appearance: z.string().trim().min(1).max(1000),
    wardrobe: z.string().trim().min(1).max(500),
    voiceId: z.string().trim().min(1).max(100).optional(),
    referencePhotos: z.array(ActorReferencePhotoSchema).min(1).max(10),
    consentConfirmed: z.literal(true),
    /** Profil/niche pemilik saat aktor dibuat; aktor lama tanpa label. */
    profileLabel: ProfileLabelSchema.optional(),
  })
  .superRefine((actor, ctx) => {
    if (!actor.referencePhotos.some((photo) => photo.role === 'primary')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Aktor wajib memiliki minimal satu foto referensi utama.',
        path: ['referencePhotos'],
      });
    }
  });
export type ActorProfile = z.infer<typeof ActorProfileSchema>;

/** Pacing productionPlan (berlaku model asli & mock): shot maks 7 detik, hook maks 5 detik. */
export const MAX_PRODUCTION_SHOT_SEC = 7;
export const MAX_PRODUCTION_HOOK_SHOT_SEC = 5;

/**
 * Ringkasan aktor untuk Penulis Naskah: actorId (agar dialog bisa menyebut
 * siapa yang bicara) + nama karakter + penampilan/kostum ringkas.
 * Foto/base64, assetId, voiceId, dan izin TIDAK ikut ke prompt teks Penulis.
 */
export const ScriptwriterActorBriefSchema = z.object({
  actorId: z.string().trim().min(1).max(100),
  characterName: z.string().trim().min(1).max(100),
  appearance: z.string().trim().min(1).max(300),
  wardrobe: z.string().trim().min(1).max(200),
});
export type ScriptwriterActorBrief = z.infer<typeof ScriptwriterActorBriefSchema>;

export function summarizeActorsForScriptwriter(
  actors: readonly ActorProfile[]
): ScriptwriterActorBrief[] {
  return actors.map((actor) => ({
    actorId: actor.id.trim().slice(0, 100),
    characterName: actor.characterName.trim().slice(0, 100),
    appearance: actor.appearance.trim().slice(0, 300),
    wardrobe: actor.wardrobe.trim().slice(0, 200),
  }));
}

/**
 * Payload foto referensi aktor yang benar-benar diteruskan dari IndexedDB
 * browser ke server saat pipeline berjalan. `data` adalah base64 murni
 * (tanpa awalan data:). Payload ini hanya hidup selama satu request:
 * tidak disimpan ke riwayat/localStorage dan tidak ditulis ke log server.
 */
export const ActorReferencePhotoPayloadSchema = z
  .object({
    actorId: z.string().trim().min(1).max(100),
    assetId: z.string().trim().min(1).max(200),
    role: z.enum(['primary', 'supporting']),
    angle: z.enum(['front', 'left', 'right', 'expression', 'full_body']).optional(),
    mimeType: z.enum(ACTOR_PHOTO_MIME_TYPES),
    sizeBytes: z.number().int().min(1).max(MAX_ACTOR_PHOTO_BYTES),
    data: z
      .string()
      .min(4)
      .max(Math.ceil(MAX_ACTOR_PHOTO_BYTES / 3) * 4)
      .regex(BASE64_REGEX, 'Data foto aktor harus base64 yang valid.'),
  })
  .superRefine((photo, ctx) => {
    if (decodedBase64ByteLength(photo.data) !== photo.sizeBytes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'sizeBytes foto aktor tidak cocok dengan ukuran data base64.',
        path: ['sizeBytes'],
      });
    }
  });
export type ActorReferencePhotoPayload = z.infer<typeof ActorReferencePhotoPayloadSchema>;

/**
 * Satu baris dialog per aktor: dipakai naskah Penulis (drama beraktor) dan
 * dialog shot Sutradara, agar "siapa bicara + emosi" konsisten lintas agent.
 */
export const DialogueLineSchema = z.object({
  actorId: z.string().trim().min(1).max(100),
  text: z.string().trim().min(1).max(500),
  emotion: z.string().trim().min(1).max(200),
});
export type DialogueLine = z.infer<typeof DialogueLineSchema>;
const DirectorDialogueLineSchema = DialogueLineSchema;

/**
 * Foto referensi utama yang dipakai satu shot: hanya actorId + assetId
 * (penunjuk foto di IndexedDB browser), TIDAK PERNAH base64 — rencana
 * disimpan ke riwayat/EDL dan tidak boleh membawa data foto.
 */
export const ShotReferencePhotoSchema = z.object({
  actorId: z.string().trim().min(1).max(100),
  assetId: z.string().trim().min(1).max(200),
  role: z.literal('primary'),
});
export type ShotReferencePhoto = z.infer<typeof ShotReferencePhotoSchema>;

/** Normalisasi prompt untuk validasi unsur: huruf kecil, aksen dibuang, tanda baca jadi spasi. */
function normalizePromptText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\[\s*(?:simulasi\s+mock|input\s+contoh\s+tes)\s*\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Unsur wajib template prompt Sutradara, dikenali dwibahasa (Indonesia/
 * Inggris) sesudah normalisasi agar prompt sah tidak ditolak hanya karena
 * beda bahasa. Ini gerbang isi minimum, bukan penilaian kualitas gambar.
 */
const PROMPT_ELEMENT_PATTERNS = {
  wajahReferensi:
    /(foto referensi|reference (photo|image|picture)|wajah (yang )?sama|same face|identical face|wajah konsisten|konsisten\w* (dengan )?(foto|wajah)|consistent face|face consistency|wajah tetap|unchanged face|face unchanged|tanpa mengubah wajah|wajah tidak berubah|do not change (the )?face|preserve (the )?face|pertahankan wajah)/,
  kostum:
    /(kostum|wardrobe|outfit|pakaian|baju|kaos|jaket|kemeja|celana|rok|dress|shirt|jacket|clothing|attire|hijab|topi|hat)/,
  emosi:
    /(sedih|sad|kecewa|disappointed|cemas|anxious|gugup|nervous|marah|angry|bahagia|happy|senyum|smile|menangis|crying|tegang|tense|lega|relieved|curiga|suspicious|malu|shy|takut|afraid|terkejut|surprised|kaget|shocked|cemburu|jealous|menyesal|regret|bingung|confused|penasaran|curious|ekspresi|expression|emosi|emotion|wajah muram|menahan tangis)/,
  aksi:
    /(menatap|looking|memegang|holding|duduk|sitting|berdiri|standing|berjalan|walking|mengetik|typing|menghela|menunduk|menoleh|berbicara|speaking|mengangkat|menurunkan|bergerak|moving|gerakan|gesture|aksi|action|menggeleng|mengangguk|menunjuk|pointing|menunggu|waiting|berhenti|stops|melangkah|berbalik|turns)/,
  lokasi:
    /(kafe|cafe|kamar|room|kos|teras|dapur|kitchen|kantor|office|jalan|street|taman|park|rumah|house|home|ruang|studio|kampus|sekolah|school|stasiun|station|halte|warung|restoran|restaurant|latar|background|setting|lokasi|location|interior|indoor|outdoor|meja|table)/,
  kamera:
    /(kamera|camera|close up|medium shot|wide shot|zoom|pan|tilt|dolly|tracking|handheld|push in|pull back|framing|angle|sudut|vertikal|vertical|9 16|diam menatap|static shot|shot)/,
  cahaya:
    /(cahaya|light|lighting|pencahayaan|sinar|sunlight|matahari|neon|lampu|lamp|golden hour|remang|dim|terang|bright|bayangan|shadow|jendela|window light)/,
  larangan:
    /(tangan cacat|deformed hands|extra fingers|jari (tambahan|berlebih)|teks acak|random text|gibberish text|watermark|wajah berubah|changing face|face morph|distorsi wajah|facial distortion|tanpa teks|no text)/,
} as const;
type PromptElement = keyof typeof PROMPT_ELEMENT_PATTERNS;
const PROMPT_ELEMENT_LABELS: Record<PromptElement, string> = {
  wajahReferensi: 'wajah konsisten dari foto referensi',
  kostum: 'kostum tetap',
  emosi: 'emosi/ekspresi',
  aksi: 'aksi/gerakan',
  lokasi: 'lokasi',
  kamera: 'kamera/gerakan kamera',
  cahaya: 'cahaya',
  larangan: 'larangan tangan cacat/teks acak/wajah berubah',
};

function promptElementsPresent(prompt: string): Set<PromptElement> {
  const normalized = ` ${normalizePromptText(prompt)} `;
  const present = new Set<PromptElement>();
  for (const [element, pattern] of Object.entries(PROMPT_ELEMENT_PATTERNS)) {
    if (pattern.test(normalized)) present.add(element as PromptElement);
  }
  return present;
}

const PROMPT_STOPWORDS = new Set([
  'yang', 'dan', 'atau', 'dengan', 'untuk', 'dari', 'pada', 'dalam', 'adalah',
  'ini', 'itu', 'tidak', 'akan', 'sudah', 'juga', 'karena', 'tetapi', 'tapi',
  'saat', 'ketika', 'oleh', 'sebagai', 'ada', 'bisa', 'harus', 'lebih',
  'sangat', 'hanya', 'cuma', 'saja', 'aja', 'kamu', 'aku', 'dia', 'mereka',
  'kita', 'anda', 'nya', 'lah', 'kah', 'pun', 'the', 'and', 'for', 'with',
  'from', 'into', 'over', 'under', 'same', 'tetap', 'konsisten', 'wajah',
  'kostum', 'pakaian', 'ekspresi', 'emosi', 'lokasi', 'kamera', 'cahaya',
  'gambar', 'kunci', 'shot', 'simulasi', 'mock', 'input', 'contoh', 'tes',
]);

/** Padanan dwibahasa agar prompt Inggris tidak ditolak hanya beda bahasa. */
const PROMPT_SYNONYMS: Record<string, string> = {
  hitam: 'black', putih: 'white', merah: 'red', biru: 'blue', hijau: 'green',
  kuning: 'yellow', cokelat: 'brown', abu: 'grey', gray: 'grey',
  kaos: 'shirt', kemeja: 'shirt', jaket: 'jacket', celana: 'pants',
  rok: 'skirt', gaun: 'dress', topi: 'hat', sepatu: 'shoes',
  kecewa: 'sad', disappointed: 'sad', sedih: 'sad', senang: 'happy', bahagia: 'happy',
  marah: 'angry', cemas: 'anxious', gugup: 'nervous', tegang: 'tense',
  lega: 'relieved', curiga: 'suspicious', malu: 'shy', takut: 'afraid',
  terkejut: 'surprised', kaget: 'shocked', cemburu: 'jealous',
  menyesal: 'regret', bingung: 'confused', penasaran: 'curious',
  menangis: 'crying', tangis: 'tears', menahan: 'holding', senyum: 'smile',
  kafe: 'cafe', kamar: 'room', dapur: 'kitchen', kantor: 'office',
  jalan: 'street', taman: 'park', rumah: 'house', sekolah: 'school',
  stasiun: 'station', restoran: 'restaurant', kecil: 'small',
  malam: 'night', pagi: 'morning', sore: 'afternoon', siang: 'day',
  duduk: 'sitting', berdiri: 'standing', berjalan: 'walking',
  menatap: 'looking', melihat: 'looking', memegang: 'holding',
  mengetik: 'typing', menunduk: 'down', menoleh: 'turns',
  berbicara: 'speaking', mengangkat: 'lifting', menurunkan: 'lowering',
  bergerak: 'moving', menggeleng: 'shaking', mengangguk: 'nodding',
  menunjuk: 'pointing', menunggu: 'waiting', berhenti: 'stops',
  melangkah: 'stepping', berbalik: 'turns', layar: 'screen',
  ponsel: 'phone', telepon: 'phone', meja: 'table', jendela: 'window',
  lampu: 'lamp', hangat: 'warm', lembut: 'soft', natural: 'natural',
  samping: 'side', perlahan: 'slowly', pelan: 'slowly', masuk: 'in',
};

function promptSignificantWords(text: string | null | undefined): string[] {
  return [
    ...new Set(
      normalizePromptText(text ?? '')
        .split(/\s+/)
        .filter((word) => word.length >= 3 && !PROMPT_STOPWORDS.has(word))
        .map((word) => PROMPT_SYNONYMS[word] ?? word)
    ),
  ];
}

function promptWordOverlap(a: string, b: string): number {
  const bWords = new Set(promptSignificantWords(b));
  return promptSignificantWords(a).filter((word) => bWords.has(word)).length;
}

function promptMatchesField(prompt: string, field: string, minOverlap = 1): boolean {
  const fieldWords = promptSignificantWords(field);
  if (fieldWords.length === 0) return true;
  return promptWordOverlap(prompt, field) >= Math.min(minOverlap, fieldWords.length);
}

export interface DirectorShotPromptContext {
  /** Aktor rencana/input; kostum prompt wajib kostum aktor shot ini. */
  actors?: readonly ActorProfile[];
  /** Rasio rencana/target yang wajib disebut prompt. */
  aspectRatio?: string;
}

/**
 * Isi minimum + kesesuaian kontekstual prompt gambar kunci dan
 * image-to-video satu shot. Selain unsur template, kostum wajib kostum
 * aktor shot, emosi/lokasi/aksi wajib cocok field shot/dialog, rasio
 * wajib disebut, dan image-to-video wajib kostum/cahaya tetap, gerakan
 * cocok aksi, serta larangan lengkap. Ini gerbang mesin sejauh kata/
 * padanan dwibahasa bisa dicek, bukan penilaian kualitas gambar.
 */
export function directorShotPromptProblems(
  shot: {
    keyframePrompt: string;
    imageToVideoPrompt: string;
    actorIds?: readonly string[];
    location?: string;
    emotion?: string;
    action?: string;
    dialogue?: readonly { emotion: string }[];
  },
  context: DirectorShotPromptContext = {}
): string[] {
  const problems: string[] = [];
  const keyframe = promptElementsPresent(shot.keyframePrompt);
  const keyframeWords = normalizePromptText(shot.keyframePrompt).split(/\s+/).filter(Boolean).length;
  const keyframeRequired: PromptElement[] = [
    'wajahReferensi', 'kostum', 'emosi', 'aksi', 'lokasi', 'kamera', 'cahaya', 'larangan',
  ];
  const keyframeMissing = keyframeRequired.filter((e) => !keyframe.has(e));
  if (keyframeWords < 12) {
    problems.push(`keyframePrompt terlalu pendek/generik (${keyframeWords} kata, minimal 12 kata berisi unsur template)`);
  }
  if (keyframeMissing.length > 0) {
    problems.push(
      `keyframePrompt kehilangan unsur wajib: ${keyframeMissing.map((e) => PROMPT_ELEMENT_LABELS[e]).join(', ')}`
    );
  }

  const i2v = promptElementsPresent(shot.imageToVideoPrompt);
  const i2vWords = normalizePromptText(shot.imageToVideoPrompt).split(/\s+/).filter(Boolean).length;
  const i2vMissing: PromptElement[] = (
    ['wajahReferensi', 'kostum', 'emosi', 'aksi', 'kamera', 'cahaya', 'larangan'] as PromptElement[]
  ).filter((e) => !i2v.has(e));
  if (i2vWords < 10) {
    problems.push(`imageToVideoPrompt terlalu pendek/generik (${i2vWords} kata, minimal 10 kata berisi unsur template)`);
  }
  if (i2vMissing.length > 0) {
    problems.push(
      `imageToVideoPrompt kehilangan unsur wajib: ${i2vMissing.map((e) => PROMPT_ELEMENT_LABELS[e]).join(', ')}`
    );
  }

  const prohibitionPatterns: Array<[string, RegExp]> = [
    ['tangan cacat', /(tangan cacat|deformed hands|extra fingers|jari (tambahan|berlebih))/],
    ['teks acak', /(teks acak|random text|gibberish text|tanpa teks|no text|watermark)/],
    ['wajah berubah', /(wajah (tidak )?berubah|changing face|face morph|unchanged face|face unchanged|distorsi wajah|facial distortion)/],
  ];
  for (const [label, prompt] of [
    ['keyframePrompt', shot.keyframePrompt],
    ['imageToVideoPrompt', shot.imageToVideoPrompt],
  ] as const) {
    const normalized = ` ${normalizePromptText(prompt)} `;
    const missing = prohibitionPatterns
      .filter(([, pattern]) => !pattern.test(normalized))
      .map(([name]) => name);
    if (missing.length > 0) {
      problems.push(`${label} larangan belum lengkap: wajib tanpa ${missing.join(', tanpa ')}`);
    }
  }

  if (context.aspectRatio) {
    const ratio = context.aspectRatio.replace(':', ' ');
    if (!normalizePromptText(shot.keyframePrompt).includes(ratio)) {
      problems.push(`keyframePrompt wajib menyebut rasio format target ${context.aspectRatio}`);
    }
    if (!normalizePromptText(shot.imageToVideoPrompt).includes(ratio)) {
      problems.push(`imageToVideoPrompt wajib menyebut rasio format target ${context.aspectRatio}`);
    }
  }

  const shotActors = (context.actors ?? []).filter(
    (actor) => !shot.actorIds || shot.actorIds.includes(actor.id)
  );
  for (const actor of shotActors) {
    if (!promptMatchesField(shot.keyframePrompt, actor.wardrobe, 2)) {
      problems.push(
        `keyframePrompt wajib menyebut kostum aktor ${actor.characterName} dari input ("${actor.wardrobe}"), bukan kostum lain/generik`
      );
    }
    if (!promptMatchesField(shot.imageToVideoPrompt, actor.wardrobe, 1)) {
      problems.push(
        `imageToVideoPrompt wajib menyebut kostum tetap aktor ${actor.characterName} dari input ("${actor.wardrobe}")`
      );
    }
  }

  if (shot.emotion && !promptMatchesField(shot.keyframePrompt, shot.emotion, 1)) {
    problems.push(`keyframePrompt emosi wajib cocok emosi shot ("${shot.emotion}")`);
  }
  for (const line of shot.dialogue ?? []) {
    if (!promptMatchesField(shot.keyframePrompt, line.emotion, 1)) {
      problems.push(`keyframePrompt emosi wajib cocok emosi dialog ("${line.emotion}")`);
    }
    if (!promptMatchesField(shot.imageToVideoPrompt, line.emotion, 1)) {
      problems.push(`imageToVideoPrompt emosi wajib cocok emosi dialog ("${line.emotion}")`);
    }
  }
  if (shot.location && !promptMatchesField(shot.keyframePrompt, shot.location, 1)) {
    problems.push(`keyframePrompt lokasi wajib cocok lokasi shot ("${shot.location}")`);
  }
  if (shot.action) {
    if (!promptMatchesField(shot.keyframePrompt, shot.action, 2)) {
      problems.push(`keyframePrompt aksi wajib cocok aksi shot ("${shot.action}")`);
    }
    if (!promptMatchesField(shot.imageToVideoPrompt, shot.action, 2)) {
      problems.push(`imageToVideoPrompt gerakan wajib cocok aksi shot ("${shot.action}")`);
    }
  }

  const i2vNormalized = ` ${normalizePromptText(shot.imageToVideoPrompt)} `;
  if (!/(kostum|wardrobe|outfit|pakaian|baju|kaos|jaket|kemeja|shirt|jacket|clothing)[^.;]{0,40}(tetap|sama|unchanged|same|consistent)|(tetap|sama|unchanged|same|consistent)[^.;]{0,40}(kostum|wardrobe|outfit|pakaian|baju|kaos|jaket|kemeja|shirt|jacket|clothing)/.test(i2vNormalized)) {
    problems.push('imageToVideoPrompt wajib menyatakan kostum tetap/sama seperti gambar kunci');
  }
  if (!/(cahaya|light|lighting|pencahayaan)[^.;]{0,40}(tetap|sama|unchanged|steady|consistent)|(tetap|sama|unchanged|steady|consistent)[^.;]{0,40}(cahaya|light|lighting|pencahayaan)/.test(i2vNormalized)) {
    problems.push('imageToVideoPrompt wajib menyatakan cahaya tetap/sama seperti gambar kunci');
  }
  return problems;
}

/**
 * Gerbang prompt productionPlan untuk output yang belum tentu terparse
 * skema (lapis klien/pipeline). Skema strict menegakkan aturan yang sama
 * di server sehingga kegagalan memicu repair, lalu gagal jujur.
 */
export function validateProductionPlanPrompts(
  output: { productionPlan?: ProductionPlan } | undefined
): { ok: true } | { ok: false; reason: string } {
  const plan = output?.productionPlan;
  if (!plan) return { ok: true };
  for (const shot of plan.shots) {
    const problems = directorShotPromptProblems(shot, { actors: plan.actors, aspectRatio: plan.aspectRatio });
    if (problems.length > 0) {
      return {
        ok: false,
        reason: `Prompt shot ${shot.shotNo} ditolak: ${problems.join('; ')}. Ikuti template wajib Sutradara (wajah konsisten dari foto referensi, kostum tetap, emosi, aksi, lokasi, kamera/gerakan, cahaya, larangan tangan cacat/teks acak/wajah berubah).`,
      };
    }
    const refs = shot.referencePhotos ?? [];
    for (const actorId of shot.actorIds) {
      const actor = plan.actors.find((a) => a.id === actorId);
      const primaryAssetIds = (actor?.referencePhotos ?? [])
        .filter((p) => p.role === 'primary')
        .map((p) => p.assetId);
      const ref = refs.find((r) => r.actorId === actorId);
      if (!ref || !primaryAssetIds.includes(ref.assetId)) {
        return {
          ok: false,
          reason: `Foto referensi shot ${shot.shotNo} ditolak: aktor ${actorId} wajib dinyatakan dengan foto referensi utama (referencePhotos actorId + assetId foto utama aktor itu, tanpa base64).`,
        };
      }
    }
  }
  return { ok: true };
}

/**
 * Skema simpan (EDL/riwayat lama): tetap menerima rencana lama agar data
 * tersimpan tidak tiba-tiba invalid. Gerbang pacing/prompt/referensi untuk
 * output model asli memakai StrictDirectorShotSchema di bawah.
 */
export const DirectorShotSchema = z.object({
  shotNo: z.number().int().min(1),
  actorIds: z.array(z.string().trim().min(1).max(100)).max(4),
  // Opsional di skema simpan (rencana lama belum punya field ini);
  // wajib di skema strict output Sutradara.
  referencePhotos: z.array(ShotReferencePhotoSchema).max(4).optional(),
  location: z.string().trim().min(1).max(500),
  emotion: z.string().trim().min(1).max(300),
  action: z.string().trim().min(1).max(1000),
  camera: z.string().trim().min(1).max(500),
  keyframePrompt: z.string().trim().min(1).max(2000),
  imageToVideoPrompt: z.string().trim().min(1).max(2000),
  dialogue: z.array(DirectorDialogueLineSchema).max(6),
  soundEffects: z.array(z.string().trim().min(1).max(300)).max(6),
  musicDirection: z.string().trim().min(1).max(500),
  subtitleText: z.string().trim().max(120),
  transition: z.enum(['cut', 'fade', 'zoom', 'match_cut']),
  // Long-form boleh shot lebih panjang; pacing Shorts digerbang kontekstual
  // (validateProductionPlanPacing dengan targetPlatform), bukan skema.
  durationSec: z.number().min(1).max(120),
});
export type DirectorShot = z.infer<typeof DirectorShotSchema>;

/**
 * Shot output model asli: maks 7 detik, wajib dialog, wajib aktor shot,
 * dan wajib foto referensi utama tiap aktor shot (assetId saja).
 */
export const StrictDirectorShotSchema = DirectorShotSchema.extend({
  actorIds: z.array(z.string().trim().min(1).max(100)).min(1).max(4),
  referencePhotos: z.array(ShotReferencePhotoSchema).min(1).max(4),
  dialogue: z.array(DirectorDialogueLineSchema).min(1).max(6),
});

function createProductionPlanSchema(strictPacing: boolean) {
  return z
  .object({
    title: z.string().trim().min(1).max(200),
    genre: z.string().trim().min(1).max(100),
    // Rasio mengikuti format target: 9:16 Shorts/TikTok, 16:9 long-form,
    // 1:1 persegi. Rencana lama 9:16 tetap valid.
    aspectRatio: z.enum(['9:16', '16:9', '1:1']),
    // Durasi long-form tidak dikunci 15-60 detik; batas Shorts digerbang
    // kontekstual per platform, bukan skema simpan/output.
    targetDurationSec: z.number().min(5).max(1800),
    actors: z.array(ActorProfileSchema).min(1).max(4),
    shots: z.array(strictPacing ? StrictDirectorShotSchema : DirectorShotSchema).min(1).max(60),
    editor: z.object({
      // Rencana editor dirender FFmpeg (Rakit Video). Integrasi HyperFrames
      // BELUM jalan: label lama 'hyperframes' pada data tersimpan dimigrasi
      // jadi 'ffmpeg' agar tidak menyiratkan render HyperFrames sudah ada.
      engine: z.preprocess(
        (value) => (value === 'hyperframes' ? 'ffmpeg' : value),
        z.literal('ffmpeg')
      ),
      subtitleStyle: z.string().trim().min(1).max(500),
      pacing: z.string().trim().min(1).max(500),
    }),
    audio: z.object({
      provider: z.literal('elevenlabs'),
      dialogue: z.boolean(),
      soundEffects: z.boolean(),
      music: z.boolean(),
      wordTimestamps: z.boolean(),
    }),
  })
  .superRefine((plan, ctx) => {
    const actorIds = new Set(plan.actors.map((actor) => actor.id));
    const totalDuration = plan.shots.reduce((sum, shot) => sum + shot.durationSec, 0);
    if (Math.abs(totalDuration - plan.targetDurationSec) > 0.5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Total durasi shot wajib sama dengan targetDurationSec.',
        path: ['shots'],
      });
    }
    plan.shots.forEach((shot, shotIndex) => {
      shot.actorIds.forEach((actorId) => {
        if (!actorIds.has(actorId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Aktor ${actorId} tidak terdaftar dalam rencana produksi.`,
            path: ['shots', shotIndex, 'actorIds'],
          });
        }
      });
      shot.dialogue.forEach((line, lineIndex) => {
        if (!actorIds.has(line.actorId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Pembicara ${line.actorId} tidak terdaftar dalam rencana produksi.`,
            path: ['shots', shotIndex, 'dialogue', lineIndex, 'actorId'],
          });
        }
      });
      // Referensi per shot yang dinyatakan wajib benar-benar foto utama
      // aktor shot itu (assetId saja, tanpa base64).
      const refs = shot.referencePhotos ?? [];
      refs.forEach((ref, refIndex) => {
        const actor = plan.actors.find((a) => a.id === ref.actorId);
        const primaryAssetIds = (actor?.referencePhotos ?? [])
          .filter((p) => p.role === 'primary')
          .map((p) => p.assetId);
        if (!shot.actorIds.includes(ref.actorId) || !primaryAssetIds.includes(ref.assetId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `referencePhotos shot ${shot.shotNo} wajib foto referensi utama aktor shot itu (actorId ${ref.actorId}, assetId foto utama aktor tersebut).`,
            path: ['shots', shotIndex, 'referencePhotos', refIndex],
          });
        }
      });
      if (strictPacing) {
        // Output Sutradara: tiap aktor shot + pembicara dialog wajib
        // dinyatakan foto referensi utamanya, dan prompt wajib memenuhi
        // isi minimum template (prompt generik pendek ditolak -> repair).
        const declaredActorIds = new Set([...shot.actorIds, ...shot.dialogue.map((l) => l.actorId)]);
        for (const actorId of declaredActorIds) {
          if (!refs.some((ref) => ref.actorId === actorId)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Shot ${shot.shotNo} wajib menyatakan foto referensi utama aktor ${actorId} di referencePhotos (actorId + assetId, tanpa base64).`,
              path: ['shots', shotIndex, 'referencePhotos'],
            });
          }
          if (!shot.actorIds.includes(actorId)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Pembicara ${actorId} shot ${shot.shotNo} wajib termasuk actorIds shot itu.`,
              path: ['shots', shotIndex, 'actorIds'],
            });
          }
        }
        for (const problem of directorShotPromptProblems(shot, { actors: plan.actors, aspectRatio: plan.aspectRatio })) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Prompt shot ${shot.shotNo}: ${problem}. Ikuti template wajib Sutradara.`,
            path: ['shots', shotIndex, problem.startsWith('imageToVideoPrompt') ? 'imageToVideoPrompt' : 'keyframePrompt'],
          });
        }
      }
    });
  });
}

/** Skema simpan/legacy (EDL): toleran terhadap rencana lama. */
export const ProductionPlanSchema = createProductionPlanSchema(false);
/**
 * Skema output Sutradara (model asli & mock): dialog/aktor/foto referensi
 * wajib tiap shot. Pacing Shorts (shot maks 7 detik, hook maks 5 detik)
 * digerbang kontekstual per platform agar long-form tidak terkunci.
 */
export const StrictProductionPlanSchema = createProductionPlanSchema(true);
export type ProductionPlan = z.infer<typeof ProductionPlanSchema>;

/**
 * Tegakkan aturan Tahap 2: bila input visual membawa aktor, output WAJIB
 * berisi productionPlan dengan aktor yang sama persis (id + assetId foto
 * referensi). Output tanpa plan / aktor berbeda = tidak valid (repair/gagal),
 * bukan completed.
 */
export function validateProductionPlanForActors(
  actors: readonly ActorProfile[] | undefined,
  output: { productionPlan?: ProductionPlan } | undefined
): { ok: true } | { ok: false; reason: string } {
  if (!actors || actors.length === 0) return { ok: true };
  const plan = output?.productionPlan;
  if (!plan) {
    return {
      ok: false,
      reason:
        'productionPlan wajib ada karena input visual membawa aktor, tetapi output model tidak menyertakannya.',
    };
  }
  const inputIds = actors.map((a) => a.id).sort();
  const planIds = plan.actors.map((a) => a.id).sort();
  if (inputIds.join('|') !== planIds.join('|')) {
    return {
      ok: false,
      reason: `productionPlan.actors harus berisi aktor yang sama dengan input (${inputIds.join(', ')}), diterima (${planIds.join(', ')}).`,
    };
  }
  for (const actor of actors) {
    const planActor = plan.actors.find((a) => a.id === actor.id);
    const inputAssets = actor.referencePhotos.map((p) => p.assetId).sort().join('|');
    const planAssets = (planActor?.referencePhotos ?? []).map((p) => p.assetId).sort().join('|');
    if (inputAssets !== planAssets) {
      return {
        ok: false,
        reason: `productionPlan aktor ${actor.id} harus memakai assetId foto referensi yang sama dengan input.`,
      };
    }
  }
  return { ok: true };
}

/**
 * Gerbang pacing/dialog productionPlan untuk output yang belum tentu sudah
 * terparse skema (lapis klien/pipeline). Pacing Shorts (shot maks 7 detik,
 * hook maks 5 detik, total maks 60 detik, rasio 9:16) hanya untuk target
 * Shorts/TikTok; long-form bebas dari batas itu. Tanpa platform, perilaku
 * legacy Shorts dipertahankan. Dialog tiap shot wajib di semua format
 * beraktor. Tanpa plan = bukan urusan fungsi ini.
 */
export function validateProductionPlanPacing(
  output: { productionPlan?: ProductionPlan } | undefined,
  targetPlatform?: string | null
): { ok: true } | { ok: false; reason: string } {
  const plan = output?.productionPlan;
  if (!plan) return { ok: true };
  const shortForm =
    !targetPlatform ||
    targetPlatform === 'youtube_shorts' ||
    targetPlatform === 'tiktok';
  if (shortForm && plan.aspectRatio !== '9:16') {
    return {
      ok: false,
      reason: `Rasio productionPlan ditolak: target Shorts/TikTok wajib 9:16, diterima ${plan.aspectRatio}.`,
    };
  }
  if (shortForm && plan.targetDurationSec > 60) {
    return {
      ok: false,
      reason: `Durasi productionPlan ditolak: target Shorts/TikTok maks 60 detik, diterima ${plan.targetDurationSec} detik.`,
    };
  }
  for (const [index, shot] of plan.shots.entries()) {
    if (shortForm && index === 0 && shot.durationSec > MAX_PRODUCTION_HOOK_SHOT_SEC) {
      return {
        ok: false,
        reason: `Pacing productionPlan ditolak: shot pertama (hook) ${shot.durationSec} detik melebihi maks ${MAX_PRODUCTION_HOOK_SHOT_SEC} detik.`,
      };
    }
    if (shortForm && shot.durationSec > MAX_PRODUCTION_SHOT_SEC) {
      return {
        ok: false,
        reason: `Pacing productionPlan ditolak: shot ${shot.shotNo} ${shot.durationSec} detik melebihi maks ${MAX_PRODUCTION_SHOT_SEC} detik per shot.`,
      };
    }
    if (!shot.dialogue || shot.dialogue.length === 0) {
      return {
        ok: false,
        reason: `Dialog productionPlan ditolak: shot ${shot.shotNo} tidak punya dialog; tiap shot rencana beraktor wajib punya dialog.`,
      };
    }
  }
  return { ok: true };
}

/** Segmen naskah minimal yang dibutuhkan rencana produksi (struktural). */
export interface ProductionScriptSection {
  section: string;
  durationSec: number;
  narration: string;
  onScreenText?: string;
}
export interface ProductionScriptSource {
  script: readonly ProductionScriptSection[];
  estimatedDurationSec?: number;
  hooks?: readonly string[];
}
export interface ProductionShotListSource {
  visual: string;
  assetSource?: string;
  durationSec?: number;
}
export interface MockProductionPlanSource {
  script?: ProductionScriptSource;
  shotList?: readonly ProductionShotListSource[];
}

/**
 * Normalisasi teks untuk pencocokan dialog vs narasi: label simulasi dan
 * tanda baca dibuang, huruf kecil, spasi dirapikan. Beda tanda baca/label
 * tidak boleh menolak rencana yang sah.
 */
export function normalizeDialogueText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\[\s*simulasi\s+mock\s*\]/g, ' ')
    .replace(/\[\s*input\s+contoh\s+tes\s*\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Aturan model asli (rancangan revisi 9 Des 2026): dialog productionPlan
 * wajib benar-benar ada di narasi naskah yang sedang jalan. Dialog karangan
 * di luar naskah ditolak (memicu repair/gagal jujur di server & pipeline).
 */
export function validateProductionPlanDialogue(
  script: ProductionScriptSource | undefined,
  output: { productionPlan?: ProductionPlan } | undefined
): { ok: true } | { ok: false; reason: string } {
  const plan = output?.productionPlan;
  if (!plan || !script || script.script.length === 0) return { ok: true };
  const narration = normalizeDialogueText(
    script.script.map((section) => section.narration).join(' ')
  );
  for (const shot of plan.shots) {
    for (const line of shot.dialogue) {
      const dialogue = normalizeDialogueText(line.text);
      if (!dialogue || !narration.includes(dialogue)) {
        return {
          ok: false,
          reason: `Dialog shot ${shot.shotNo} ("${line.text.slice(0, 80)}") tidak ada di narasi naskah. Dialog productionPlan wajib mengutip narasi naskah persis, bukan karangan baru.`,
        };
      }
    }
  }
  return { ok: true };
}

const MOCK_LABEL = '[SIMULASI MOCK]';

function stripMockLabel(text: string): string {
  return text.replace(/\[\s*(?:SIMULASI\s+MOCK|INPUT\s+CONTOH\s+TES)\s*\]\s*/gi, '').trim();
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/**
 * Kata pembuka anak kalimat: potongan dialog boleh dimulai di sini tanpa
 * memotong tengah frasa (mis. "... menyeimbangkan beban" / "agar tidak ...").
 */
const CLAUSE_STARTERS = new Set([
  'padahal', 'tetapi', 'tapi', 'namun', 'karena', 'agar', 'supaya',
  'sehingga', 'ketika', 'sebelum', 'sesudah', 'setelah', 'sementara',
  'sedangkan', 'lalu', 'kemudian', 'yang', 'dan',
]);

/**
 * Pecah narasi jadi satuan frasa/kalimat: batas sesudah tanda baca dan
 * sebelum kata pembuka anak kalimat. Satuan sangat pendek (<3 kata, mis.
 * "Pertama,") digabung ke satuan berikutnya agar tidak jadi dialog sepotong.
 * Gabungan semua satuan = narasi persis (dialog tetap potongan narasi).
 */
function splitNarrationIntoClauses(narration: string): string[] {
  const clean = stripMockLabel(narration);
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0) return clean ? [clean] : [];
  const units: string[] = [];
  let current: string[] = [];
  words.forEach((word, i) => {
    const bare = word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (i > 0 && current.length >= 2 && CLAUSE_STARTERS.has(bare)) {
      units.push(current.join(' '));
      current = [];
    }
    current.push(word);
    if (/[,.;:!?…—-]$/.test(word) && i < words.length - 1) {
      units.push(current.join(' '));
      current = [];
    }
  });
  if (current.length > 0) units.push(current.join(' '));

  const merged: string[] = [];
  let pending = '';
  for (const unit of units) {
    pending = pending ? `${pending} ${unit}` : unit;
    if (wordCount(pending) >= 3) {
      merged.push(pending);
      pending = '';
    }
  }
  if (pending) {
    if (merged.length > 0) merged[merged.length - 1] = `${merged[merged.length - 1]} ${pending}`;
    else merged.push(pending);
  }
  return merged;
}

/**
 * Bagi urutan satuan frasa jadi k kelompok berurutan yang jumlah katanya
 * sedekat mungkin seimbang (DP). Batas kelompok selalu di batas frasa,
 * tidak pernah di tengah frasa.
 */
function partitionClauses<T extends { text: string }>(units: T[], groups: number): T[][] {
  const k = Math.max(1, Math.min(groups, units.length));
  if (k === 1) return [units];
  const counts = units.map((u) => wordCount(u.text));
  const total = counts.reduce((sum, c) => sum + c, 0);
  const target = total / k;
  const prefix = [0];
  counts.forEach((c) => prefix.push(prefix[prefix.length - 1] + c));
  // dp[g][i] = biaya terbaik membagi g kelompok dari i satuan pertama.
  const dp: number[][] = Array.from({ length: k + 1 }, () =>
    Array.from({ length: units.length + 1 }, () => Infinity)
  );
  const cut: number[][] = Array.from({ length: k + 1 }, () =>
    Array.from({ length: units.length + 1 }, () => -1)
  );
  dp[0][0] = 0;
  for (let g = 1; g <= k; g++) {
    for (let i = g; i <= units.length - (k - g); i++) {
      for (let j = g - 1; j < i; j++) {
        if (!Number.isFinite(dp[g - 1][j])) continue;
        const words = prefix[i] - prefix[j];
        const cost = dp[g - 1][j] + (words - target) ** 2;
        if (cost < dp[g][i]) {
          dp[g][i] = cost;
          cut[g][i] = j;
        }
      }
    }
  }
  const out: T[][] = [];
  let i = units.length;
  for (let g = k; g >= 1; g--) {
    const j = cut[g][i];
    out.unshift(units.slice(j, i));
    i = j;
  }
  return out;
}

/**
 * Belah satu potongan dialog jadi dua di batas frasa terdekat tengah;
 * hanya bila tidak ada batas frasa sama sekali, belah di batas kata.
 */
function splitDialoguePiece(text: string): [string, string] | null {
  const clauses = splitNarrationIntoClauses(text);
  if (clauses.length >= 2) {
    const groups = partitionClauses(clauses.map((c) => ({ text: c })), 2);
    return [
      groups[0].map((g) => g.text).join(' '),
      groups[1].map((g) => g.text).join(' '),
    ];
  }
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  const half = Math.max(1, Math.floor(words.length / 2));
  return [words.slice(0, half).join(' '), words.slice(half).join(' ')];
}

const FALLBACK_SECTIONS: ProductionScriptSection[] = [
  { section: 'Hook', durationSec: 4, narration: 'Tunggu, ini belum selesai.', onScreenText: 'Tunggu Dulu' },
  { section: 'Isi', durationSec: 34, narration: 'Kita bahas satu per satu sampai jelas, tanpa lompat-lompat.', onScreenText: 'Satu per Satu' },
  { section: 'Penutup', durationSec: 7, narration: 'Menurut kamu, lanjut ke bagian berikutnya?', onScreenText: 'Lanjut?' },
];

// Variasi bebas mengikuti emosi adegan (keputusan user: tanpa aturan anti-ulang).
const CAMERA_BY_MOOD: Record<string, string[]> = {
  hook: ['close-up vertikal 9:16, dorong masuk perlahan', 'medium close-up vertikal 9:16, sedikit goyang tangan'],
  isi: ['medium shot vertikal 9:16, geser menyamping pelan', 'close-up vertikal 9:16 dari sudut miring', 'medium close-up vertikal 9:16, zoom keluar perlahan'],
  penutup: ['close-up vertikal 9:16, diam menatap kamera', 'medium shot vertikal 9:16, zoom keluar menjauh'],
};
/**
 * Satu arahan musik untuk satu episode: EDL memasang satu klip musik
 * sepanjang video dan generate musik adalah satu permintaan, jadi arahan
 * per shot yang berbeda-beda tidak boleh digabung jadi satu prompt kacau.
 */
const EPISODE_MUSIC_DIRECTION =
  'piano lembut melankolis, volume rendah di bawah dialog, menghangat di akhir episode';

/**
 * Prompt musik episode dari arahan per shot: arahan yang sama persis
 * (satu arahan episode di semua shot) tidak diulang-ulang dalam prompt.
 */
export function episodeMusicPrompt(
  shots: readonly { musicDirection: string }[]
): string {
  const unique: string[] = [];
  for (const shot of shots) {
    const direction = shot.musicDirection.trim();
    if (direction && !unique.includes(direction)) unique.push(direction);
  }
  return unique.join('; ');
}

// Tempat netral simulasi bila shot list visual tidak menyebut tempat;
// lokasi shot harus tempat, bukan nama segmen naskah.
const NEUTRAL_MOCK_PLACES = [
  'Ruang studio netral',
  'Ruang tamu netral',
  'Teras rumah netral',
  'Kafe kecil netral',
  'Kamar netral',
  'Taman netral',
];
const PLACE_KEYWORDS = [
  'kamar kos', 'kamar', 'kafe', 'teras', 'dapur', 'kantor', 'kelas',
  'kampus', 'sekolah', 'taman', 'pantai', 'pasar', 'stasiun', 'jalan',
  'rumah', 'ruang tamu', 'studio', 'perpustakaan', 'halte', 'warung',
];

function mockShotLocation(visualText: string | undefined, shotIndex: number): string {
  if (visualText) {
    const lower = visualText.toLowerCase();
    const keyword = PLACE_KEYWORDS.find((place) => lower.includes(place));
    if (keyword) {
      return `${MOCK_LABEL} ${keyword.charAt(0).toUpperCase()}${keyword.slice(1)}`;
    }
  }
  return `${MOCK_LABEL} ${NEUTRAL_MOCK_PLACES[shotIndex % NEUTRAL_MOCK_PLACES.length]}`;
}

// Aksi diturunkan dari isi dialog + lokasi shot itu sendiri, bukan aksi
// dasar shot list segmen yang sama berpasangan untuk beberapa shot.
function mockShotAction(dialogueText: string, location: string, mood: string): string {
  const text = dialogueText.toLowerCase();
  const place = stripMockLabel(location).toLowerCase();
  let gesture: string;
  if (/chat|online|dibaca|pesan|ponsel|hp\b|notifikasi/.test(text)) {
    gesture = 'Menatap layar ponsel, ibu jari berhenti di atas keyboard sebelum akhirnya mengetik pelan';
  } else if (dialogueText.includes('?')) {
    gesture = 'Mengangkat wajah dan menoleh ke lawan bicara, menunggu jawaban';
  } else if (/tidak|bukan|jangan|belum|gagal|kesalahan/.test(text)) {
    gesture = 'Menggeleng pelan dengan bahu menegang, lalu menahan napas';
  } else if (/pertama|kedua|langkah|tahap|proses|sistem|aturan/.test(text)) {
    gesture = 'Menghitung dengan jari sambil menunjuk titik fokus di depannya';
  } else if (/jadi|akhirnya|ternyata|keandalan|stabil/.test(text)) {
    gesture = 'Mengangguk mantap dan melonggarkan bahu, tanda mulai paham';
  } else if (mood === 'penutup') {
    gesture = 'Menurunkan tangan dan menatap kamera dengan senyum tipis';
  } else if (mood === 'hook') {
    gesture = 'Berhenti bergerak mendadak dan menatap kamera';
  } else {
    gesture = 'Bergerak pelan mengikuti alur kalimatnya, ekspresi berubah di kata kunci';
  }
  return `${gesture} di ${place} sambil menyampaikan: "${dialogueText.slice(0, 160)}"`;
}

// SFX diturunkan dari lokasi/aksi/dialog shot, bukan rotasi template tetap.
function mockShotSfx(dialogueText: string, location: string, visualText?: string): string[] {
  const text = `${dialogueText} ${visualText ?? ''}`.toLowerCase();
  const place = stripMockLabel(location).toLowerCase();
  const sfx: string[] = [];
  if (/chat|online|dibaca|pesan|ponsel|notifikasi/.test(text)) sfx.push('notifikasi ponsel pelan');
  if (/hujan/.test(text)) sfx.push('suara hujan di luar ruangan');
  if (place.includes('kafe') || place.includes('warung')) sfx.push('suasana kafe pelan dan denting cangkir');
  else if (place.includes('kamar')) sfx.push('hening kamar dan dengung kipas pelan');
  else if (place.includes('teras')) sfx.push('angin sore dan suara jalan jauh');
  else if (place.includes('taman')) sfx.push('daun tertiup angin dan burung jauh');
  else if (place.includes('dapur')) sfx.push('suara dapur pelan, air dan peralatan');
  else if (place.includes('kantor') || place.includes('kelas') || place.includes('kampus')) sfx.push('suasana ruangan kerja pelan');
  else if (place.includes('jalan') || place.includes('halte') || place.includes('stasiun')) sfx.push('suara jalan dan kendaraan jauh');
  else sfx.push('suara ruangan hening');
  return sfx.slice(0, 2);
}
const TRANSITIONS = ['cut', 'fade', 'zoom', 'match_cut'] as const;
const EMOTION_BY_MOOD: Record<string, string[]> = {
  hook: ['penasaran dan tegang', 'kaget tapi menahan diri'],
  isi: ['fokus menjelaskan', 'ragu lalu yakin', 'serius tapi santai'],
  penutup: ['lega dan mengajak', 'hangat dan berharap'],
};

/**
 * Rapikan durasi shot mock agar selalu memenuhi pacing (hook <=5, shot
 * <=7, total = target) walau penggabungan potongan/drift target sempat
 * melewati batas. Rencana yang sudah sesuai tidak diubah sama sekali.
 */
function normalizePlannedDurations(
  planned: Array<{ durationSec: number }>,
  targetDurationSec: number,
  shortForm = true
): void {
  if (planned.length === 0) return;
  const caps = planned.map((_, i) =>
    shortForm
      ? i === 0
        ? MAX_PRODUCTION_HOOK_SHOT_SEC
        : MAX_PRODUCTION_SHOT_SEC
      : 120
  );
  const total = planned.reduce((sum, p) => sum + p.durationSec, 0);
  const violates = planned.some((p, i) => p.durationSec > caps[i] + 1e-9 || p.durationSec < 1);
  if (!violates && Math.abs(total - targetDurationSec) <= 0.05) return;

  const durations = planned.map(() => 1);
  const weights = planned.map((p, i) => Math.min(Math.max(p.durationSec, 1), caps[i]));
  let remaining = targetDurationSec - planned.length;
  while (remaining > 0.001) {
    const active = durations
      .map((d, i) => (d < caps[i] - 1e-9 ? i : -1))
      .filter((i) => i >= 0);
    if (active.length === 0) break;
    const weightSum = active.reduce((sum, i) => sum + weights[i], 0) || active.length;
    let progressed = 0;
    for (const i of active) {
      const add = Math.min(caps[i] - durations[i], (remaining * weights[i]) / weightSum);
      durations[i] += add;
      progressed += add;
    }
    if (progressed <= 1e-9) break;
    remaining -= progressed;
  }
  planned.forEach((p, i) => {
    p.durationSec = Math.round(durations[i] * 10) / 10;
  });
  // Koreksi drift pembulatan 0,1 detik tanpa melewati batas pacing.
  let drift = Math.round((targetDurationSec - planned.reduce((sum, p) => sum + p.durationSec, 0)) * 10) / 10;
  while (Math.abs(drift) >= 0.05) {
    const step = drift > 0 ? 0.1 : -0.1;
    const idx = planned.findIndex((p, i) =>
      step > 0 ? p.durationSec + step <= caps[i] + 1e-9 : p.durationSec + step >= 1
    );
    if (idx === -1) break;
    planned[idx].durationSec = Math.round((planned[idx].durationSec + step) * 10) / 10;
    drift = Math.round((drift - step) * 10) / 10;
  }
}

/**
 * Rencana produksi simulasi untuk provider Mock bila ada aktor.
 * Dibangun dari naskah yang sedang jalan (dialog = potongan narasi persis)
 * dan shot list visual bila tersedia — bukan template genre tetap.
 * Shot maks ±7 detik, hook <=5 detik, total durasi = target.
 * Berlabel [SIMULASI MOCK]; aktor disalin persis dari input.
 */
export function buildMockProductionPlan(
  actors: readonly ActorProfile[],
  source?: MockProductionPlanSource,
  options: { targetPlatform?: string | null } = {}
): ProductionPlan {
  const shortForm =
    !options.targetPlatform ||
    options.targetPlatform === 'youtube_shorts' ||
    options.targetPlatform === 'tiktok';
  const aspectRatio = shortForm ? ('9:16' as const) : ('16:9' as const);
  const aspectLabel = shortForm ? 'vertikal 9:16' : 'horizontal 16:9';
  const names = actors.map((a) => a.characterName).join(', ');
  const sections =
    source?.script &&
    source.script.script.length > 0 &&
    source.script.script.some((s) => stripMockLabel(s.narration).length > 0)
      ? source.script.script
      : FALLBACK_SECTIONS;
  const shotList = source?.shotList ?? [];

  type Planned = {
    section: ProductionScriptSection;
    sectionIndex: number;
    durationSec: number;
    dialogueText: string;
    mood: 'hook' | 'isi' | 'penutup';
  };

  // Dialog dipotong di batas frasa/kalimat narasi, bukan di tengah frasa:
  // narasi dipecah jadi satuan frasa, lalu satuan dikelompokkan jadi shot
  // yang jumlah katanya seimbang. Durasi shot proporsional jumlah kata.
  const scriptTotalSec = sections.reduce((sum, s) => sum + Math.max(0, s.durationSec), 0);
  const targetDurationSec = shortForm
    ? Math.min(60, Math.max(15, Math.round(scriptTotalSec * 10) / 10))
    : Math.min(1800, Math.max(15, Math.round(scriptTotalSec * 10) / 10));
  const maxShots = shortForm ? 12 : 60;
  const desiredShots = Math.min(
    maxShots,
    Math.max(
      3,
      Math.ceil(
        targetDurationSec / (shortForm ? MAX_PRODUCTION_SHOT_SEC : 30)
      )
    )
  );
  type ClauseUnit = { text: string; sectionIndex: number };
  const units: ClauseUnit[] = sections.flatMap((section, sectionIndex) =>
    splitNarrationIntoClauses(section.narration).map((text) => ({ text, sectionIndex }))
  );
  const moodOf = (sectionIndex: number): Planned['mood'] =>
    sectionIndex === 0 ? 'hook' : sectionIndex === sections.length - 1 ? 'penutup' : 'isi';
  const planned: Planned[] = partitionClauses(units, desiredShots).map((group) => ({
    section: sections[group[0].sectionIndex],
    sectionIndex: group[0].sectionIndex,
    durationSec: 1,
    dialogueText: group.map((g) => g.text).join(' '),
    mood: moodOf(group[0].sectionIndex),
  }));

  // Kapasitas pacing (hook <=5 + shot lain <=7) dan minimum 3 shot skema:
  // belah potongan terpanjang di batas frasa bila shot masih kurang.
  const pacingCapacity = () =>
    planned.length === 0
      ? 0
      : shortForm
        ? MAX_PRODUCTION_HOOK_SHOT_SEC + (planned.length - 1) * MAX_PRODUCTION_SHOT_SEC
        : planned.length * 120;
  while (
    planned.length > 0 &&
    planned.length < maxShots &&
    (planned.length < 3 || pacingCapacity() < targetDurationSec)
  ) {
    let idx = -1;
    let mostWords = 1;
    planned.forEach((p, i) => {
      const words = wordCount(p.dialogueText);
      if (words > mostWords) { mostWords = words; idx = i; }
    });
    if (idx === -1) break;
    const split = splitDialoguePiece(planned[idx].dialogueText);
    if (!split) break;
    const p = planned[idx];
    planned.splice(idx, 1,
      { ...p, dialogueText: split[0] },
      { ...p, dialogueText: split[1] });
  }

  // Durasi proporsional jumlah kata dialog, lalu dirapikan ke batas pacing
  // dan total target oleh normalizePlannedDurations.
  const totalWords = planned.reduce((sum, p) => sum + wordCount(p.dialogueText), 0) || 1;
  planned.forEach((p) => {
    p.durationSec =
      Math.round(((targetDurationSec * wordCount(p.dialogueText)) / totalWords) * 10) / 10;
  });
  normalizePlannedDurations(planned, targetDurationSec, shortForm);

  const shots = planned.map((p, idx) => {
    const visual = shotList[p.sectionIndex % Math.max(1, shotList.length)];
    const location = mockShotLocation(visual ? stripMockLabel(visual.visual) : undefined, idx);
    // Aksi + SFX mengikuti dialog dan lokasi shot ini sendiri.
    const action = mockShotAction(p.dialogueText, location, p.mood);
    const emotion = EMOTION_BY_MOOD[p.mood][idx % EMOTION_BY_MOOD[p.mood].length];
    const camera = CAMERA_BY_MOOD[p.mood][idx % CAMERA_BY_MOOD[p.mood].length].replace('vertikal 9:16', aspectLabel);
    const sfx = mockShotSfx(p.dialogueText, location, visual ? stripMockLabel(visual.visual) : undefined);
    const dialogueText = `${MOCK_LABEL} ${p.dialogueText}`.slice(0, 500);
    const wardrobes = actors.map((a) => a.wardrobe).join('; ').slice(0, 300);
    const place = stripMockLabel(location).toLowerCase();
    return {
      shotNo: idx + 1,
      actorIds: actors.map((a) => a.id),
      // Foto referensi utama tiap aktor shot: assetId saja, tanpa base64.
      referencePhotos: actors.map((a) => ({
        actorId: a.id,
        assetId: a.referencePhotos.find((photo) => photo.role === 'primary')!.assetId,
        role: 'primary' as const,
      })),
      location,
      emotion,
      action: action.slice(0, 1000),
      camera,
      // Prompt simulasi mengikuti template wajib yang sama dengan model asli.
      keyframePrompt:
        `${MOCK_LABEL} Gambar kunci ${aspectLabel} ${names}: wajah konsisten persis dari foto referensi utama aktor, ` +
        `kostum tetap ${wardrobes}, ekspresi ${emotion}, ${action.toLowerCase().slice(0, 400)}, ` +
        `lokasi ${place}, kamera ${camera}, cahaya lembut natural dari jendela, ` +
        `tanpa tangan cacat, tanpa teks acak, wajah tidak berubah.`.slice(0, 2000),
      imageToVideoPrompt:
        `${MOCK_LABEL} Image-to-video ${aspectLabel} dari gambar kunci: wajah konsisten dari foto referensi utama ` +
        `dan wajah tidak berubah, kostum tetap ${wardrobes}, gerakan ${action.toLowerCase().slice(0, 400)} mengikuti dialog dengan ekspresi ${emotion}, ` +
        `kamera ${camera}, cahaya lembut natural tetap, tanpa tangan cacat, tanpa teks acak, tanpa wajah berubah.`.slice(0, 2000),
      dialogue: [
        {
          actorId: actors[idx % actors.length].id,
          text: dialogueText,
          emotion,
        },
      ],
      soundEffects: sfx,
      // Satu arahan musik episode yang sama di semua shot (satu klip musik).
      musicDirection: `${MOCK_LABEL} ${EPISODE_MUSIC_DIRECTION}`,
      subtitleText: p.dialogueText.slice(0, 120),
      transition: TRANSITIONS[idx % TRANSITIONS.length],
      durationSec: p.durationSec,
    };
  });

  return StrictProductionPlanSchema.parse({
    title: `${MOCK_LABEL} Rencana Produksi ${names}`,
    genre: `${MOCK_LABEL} mengikuti naskah`,
    aspectRatio,
    targetDurationSec,
    actors: structuredClone(actors),
    shots,
    editor: {
      engine: 'ffmpeg',
      subtitleStyle: `${MOCK_LABEL} putih tebal${shortForm ? ', aman dari UI Shorts' : ''}`,
      pacing: `${MOCK_LABEL} potongan pendek mengikuti dialog naskah`,
    },
    audio: {
      provider: 'elevenlabs',
      dialogue: true,
      soundEffects: true,
      music: true,
      wordTimestamps: true,
    },
  });
}

/** Bentuk output Penulis drama (struktural; skema resmi di agentSchemas). */
export interface MockDramaScript {
  hooks: string[];
  hookTypes: Array<'question' | 'contrast' | 'promise'>;
  factualClaims: Array<{ claim: string; basis: 'fiction'; evidenceRef: string; sectionIndex: number }>;
  script: Array<{
    section: string;
    beat: 'hook' | 'escalation' | 'cliffhanger';
    durationSec: number;
    narration: string;
    onScreenText: string;
    dialogue: DialogueLine[];
  }>;
  cta: string;
  estimatedDurationSec: number;
}

/**
 * Naskah drama simulasi untuk provider Mock bila Penulis menerima aktor.
 * Dialog antar aktor terpilih (actorId persis dari input), beat
 * hook -> eskalasi -> cliffhanger, hook pertama benar-benar diucapkan di
 * section pertama (<=5 detik), total 45 detik, tiap section <=7 detik.
 * Berlabel [SIMULASI MOCK]; bukan naskah model nyata.
 */
export function buildMockDramaScript(
  actors: readonly ScriptwriterActorBrief[]
): MockDramaScript {
  const speaker = (index: number) => actors[index % actors.length];
  const hookLine = `${MOCK_LABEL} Katanya cuma teman, tapi chat dia dibalas tengah malam?`;
  const beats: Array<{
    section: string;
    beat: MockDramaScript['script'][number]['beat'];
    durationSec: number;
    onScreenText: string;
    lines: Array<{ actor: number; text: string; emotion: string }>;
  }> = [
    {
      section: 'Hook',
      beat: 'hook',
      durationSec: 4,
      onScreenText: 'Cuma Teman?',
      lines: [{ actor: 0, text: hookLine, emotion: 'kaget, menahan cemburu' }],
    },
    {
      section: 'Eskalasi: Alasan',
      beat: 'escalation',
      durationSec: 7,
      onScreenText: 'Dia Curhat Aja',
      lines: [
        {
          actor: 1,
          text: `${MOCK_LABEL} Dia cuma curhat soal kerjaan, aku nggak enak nggak balas.`,
          emotion: 'defensif, gugup',
        },
      ],
    },
    {
      section: 'Eskalasi: Bukti',
      beat: 'escalation',
      durationSec: 7,
      onScreenText: 'Chat Dihapus',
      lines: [
        {
          actor: 0,
          text: `${MOCK_LABEL} Kalau cuma curhat, kenapa chatnya kamu hapus sebelum aku lihat?`,
          emotion: 'kecewa, menahan tangis',
        },
      ],
    },
    {
      section: 'Eskalasi: Pengakuan',
      beat: 'escalation',
      durationSec: 7,
      onScreenText: 'Mantan',
      lines: [
        {
          actor: 1,
          text: `${MOCK_LABEL} Karena dia mantanku. Aku takut kamu salah paham kayak sekarang.`,
          emotion: 'jujur tapi takut',
        },
      ],
    },
    {
      section: 'Eskalasi: Pilihan',
      beat: 'escalation',
      durationSec: 7,
      onScreenText: 'Pilih Jujur',
      lines: [
        {
          actor: 0,
          text: `${MOCK_LABEL} Aku lebih sakit dibohongi daripada dengar jujur dari awal.`,
          emotion: 'tegas, terluka',
        },
      ],
    },
    {
      section: 'Eskalasi: Janji',
      beat: 'escalation',
      durationSec: 7,
      onScreenText: 'Blokir?',
      lines: [
        {
          actor: 1,
          text: `${MOCK_LABEL} Oke, sekarang juga aku blokir dia. Kamu lihat sendiri.`,
          emotion: 'menyesal, berusaha meyakinkan',
        },
      ],
    },
    {
      section: 'Cliffhanger',
      beat: 'cliffhanger',
      durationSec: 6,
      onScreenText: 'Pesan Masuk',
      lines: [
        {
          actor: 0,
          text: `${MOCK_LABEL} Tunggu... kenapa dia baru saja kirim: "makasih semalam"?`,
          emotion: 'terkejut, curiga lagi',
        },
      ],
    },
  ];
  const script = beats.map((beat) => {
    const dialogue = beat.lines.map((line) => ({
      actorId: speaker(line.actor).actorId,
      text: line.text,
      emotion: line.emotion,
    }));
    return {
      section: beat.section,
      beat: beat.beat,
      durationSec: beat.durationSec,
      // Narasi = gabungan dialog persis, agar TTS/EDL/visual tetap memakai
      // kalimat yang sama dengan yang diucapkan aktor.
      narration: dialogue.map((line) => line.text).join(' '),
      onScreenText: beat.onScreenText,
      dialogue,
    };
  });
  return {
    hooks: [
      hookLine,
      `${MOCK_LABEL} Ponselnya bergetar lagi, padahal janji setia baru diucapkan.`,
      `${MOCK_LABEL} Dalam 45 detik, satu chat terhapus membuktikan kepercayaan bisa runtuh.`,
    ],
    hookTypes: ['question', 'contrast', 'promise'],
    factualClaims: [
      {
        claim: hookLine,
        basis: 'fiction' as const,
        evidenceRef: `${MOCK_LABEL} Dialog fiksi adegan drama, bukan klaim faktual.`,
        sectionIndex: 0,
      },
    ],
    script,
    cta: `${MOCK_LABEL} Menurut kamu, dia harus dimaafkan atau ditinggalkan?`,
    estimatedDurationSec: script.reduce((sum, section) => sum + section.durationSec, 0),
  };
}

/** Bentuk output Penulis beraktor umum simulasi (tanpa beat percintaan). */
export interface MockActorScript {
  hooks: string[];
  hookTypes: Array<'question' | 'contrast' | 'promise'>;
  factualClaims: Array<{ claim: string; basis: 'needs_verification'; evidenceRef: string; sectionIndex: number }>;
  script: Array<{
    section: string;
    durationSec: number;
    narration: string;
    onScreenText: string;
    dialogue: DialogueLine[];
  }>;
  cta: string;
  estimatedDurationSec: number;
}

/**
 * Naskah beraktor umum simulasi untuk provider Mock: dialog aktor
 * terpilih mengikuti topik/niche apa pun, tanpa konflik percintaan,
 * beat, atau cliffhanger drama. Berlabel [SIMULASI MOCK].
 */
export function buildMockActorScript(
  actors: readonly ScriptwriterActorBrief[],
  topic?: string
): MockActorScript {
  const subject =
    stripMockLabel(topic ?? '').split(/\s+/).filter(Boolean).slice(0, 5).join(' ') ||
    'topik episode ini';
  const hookLine = `${MOCK_LABEL} Kenapa ${subject} lebih jelas dilihat dari contohnya?`;
  const lines: Array<{ section: string; durationSec: number; text: string; emotion: string; onScreenText: string }> = [
    { section: 'Pembuka', durationSec: 4, text: hookLine, emotion: 'penasaran, mengajak', onScreenText: 'Langsung Contoh' },
    {
      section: 'Penjelasan',
      durationSec: 7,
      text: `${MOCK_LABEL} Mulai dari hal paling dasar dulu, lalu kita lihat kenapa hasilnya bisa berbeda.`,
      emotion: 'fokus menjelaskan',
      onScreenText: 'Mulai Dasar',
    },
    {
      section: 'Contoh',
      durationSec: 7,
      text: `${MOCK_LABEL} Perhatikan contoh ini baik-baik, karena di sinilah bagian pentingnya terlihat.`,
      emotion: 'antusias, menunjuk contoh',
      onScreenText: 'Perhatikan Ini',
    },
    {
      section: 'Perbandingan',
      durationSec: 7,
      text: `${MOCK_LABEL} Bandingkan dengan cara lama, bedanya terlihat pada langkah yang sering dilewatkan.`,
      emotion: 'serius, membandingkan',
      onScreenText: 'Bandingkan Cara',
    },
    {
      section: 'Praktik',
      durationSec: 7,
      text: `${MOCK_LABEL} Sekarang coba urutkan lagi langkahnya pelan-pelan dari awal sampai selesai.`,
      emotion: 'mengajak, percaya diri',
      onScreenText: 'Coba Urutkan',
    },
    {
      section: 'Penutup',
      durationSec: 7,
      text: `${MOCK_LABEL} Jadi intinya jelas: pahami prosesnya, bukan cuma hasil akhirnya.`,
      emotion: 'lega, menyimpulkan',
      onScreenText: 'Intinya Jelas',
    },
  ];
  const script = lines.map((line, index) => {
    const dialogue = [
      {
        actorId: actors[index % actors.length].actorId,
        text: line.text,
        emotion: line.emotion,
      },
    ];
    return {
      section: line.section,
      durationSec: line.durationSec,
      narration: dialogue.map((d) => d.text).join(' '),
      onScreenText: line.onScreenText,
      dialogue,
    };
  });
  return {
    hooks: [
      hookLine,
      `${MOCK_LABEL} Banyak yang mengira ${subject} rumit, padahal contohnya sederhana.`,
      `${MOCK_LABEL} Dalam 45 detik, kita bedah ${subject} sampai intinya jelas.`,
    ],
    hookTypes: ['question', 'contrast', 'promise'],
    factualClaims: [
      {
        claim: lines[1].text,
        basis: 'needs_verification' as const,
        evidenceRef: `${MOCK_LABEL} Perlu verifikasi: simulasi tanpa dasar bukti riset nyata.`,
        sectionIndex: 1,
      },
    ],
    script,
    cta: `${MOCK_LABEL} Tulis bagian mana yang ingin dibahas lebih dalam berikutnya.`,
    estimatedDurationSec: script.reduce((sum, section) => sum + section.durationSec, 0),
  };
}

/**
 * Naskah drama percintaan simulasi TANPA aktor: narasi ber-beat
 * hook -> eskalasi -> cliffhanger, tetap drama walau tidak ada aktor
 * terpilih. Berlabel [SIMULASI MOCK].
 */
export function buildMockDramaNarrationScript(): {
  hooks: string[];
  hookTypes: Array<'question' | 'contrast' | 'promise'>;
  factualClaims: Array<{ claim: string; basis: 'fiction'; evidenceRef: string; sectionIndex: number }>;
  script: Array<{
    section: string;
    beat: 'hook' | 'escalation' | 'cliffhanger';
    durationSec: number;
    narration: string;
    onScreenText: string;
  }>;
  cta: string;
  estimatedDurationSec: number;
} {
  const hookLine = `${MOCK_LABEL} Katanya cuma teman, tapi chat dia dibalas tengah malam?`;
  const script = [
    { section: 'Hook', beat: 'hook' as const, durationSec: 4, narration: hookLine, onScreenText: 'Cuma Teman?' },
    {
      section: 'Eskalasi',
      beat: 'escalation' as const,
      durationSec: 7,
      narration: `${MOCK_LABEL} Alasannya cuma curhat kerjaan, tapi chat itu dihapus sebelum sempat terlihat.`,
      onScreenText: 'Chat Dihapus',
    },
    {
      section: 'Eskalasi: Pengakuan',
      beat: 'escalation' as const,
      durationSec: 7,
      narration: `${MOCK_LABEL} Ternyata pengirimnya mantan lama, dan kejujuran baru datang setelah ketahuan.`,
      onScreenText: 'Ternyata Mantan',
    },
    {
      section: 'Eskalasi: Pilihan',
      beat: 'escalation' as const,
      durationSec: 7,
      narration: `${MOCK_LABEL} Janji memblokir nomor itu terdengar meyakinkan, tetapi tangannya ragu membuka ponsel.`,
      onScreenText: 'Ragu Memblokir',
    },
    {
      section: 'Eskalasi: Bukti Baru',
      beat: 'escalation' as const,
      durationSec: 7,
      narration: `${MOCK_LABEL} Notifikasi berikutnya muncul sebelum janji itu sempat dibuktikan di depan mata.`,
      onScreenText: 'Notifikasi Lagi',
    },
    {
      section: 'Cliffhanger',
      beat: 'cliffhanger' as const,
      durationSec: 6,
      narration: `${MOCK_LABEL} Lalu pesan baru masuk: "makasih semalam" — semalam mereka ke mana?`,
      onScreenText: 'Pesan Masuk',
    },
  ];
  return {
    hooks: [
      hookLine,
      `${MOCK_LABEL} Ponselnya bergetar lagi, padahal janji setia baru diucapkan.`,
      `${MOCK_LABEL} Dalam 45 detik, satu chat terhapus membuktikan kepercayaan bisa runtuh.`,
    ],
    hookTypes: ['question', 'contrast', 'promise'],
    factualClaims: [
      {
        claim: hookLine,
        basis: 'fiction' as const,
        evidenceRef: `${MOCK_LABEL} Narasi fiksi adegan drama, bukan klaim faktual.`,
        sectionIndex: 0,
      },
    ],
    script,
    cta: `${MOCK_LABEL} Menurut kamu, dia harus dimaafkan atau ditinggalkan?`,
    estimatedDurationSec: script.reduce((sum, section) => sum + section.durationSec, 0),
  };
}
