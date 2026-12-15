import type {
  PackagingOutput,
  ScriptwriterOutput,
  VisualOutput,
} from './agentSchemas';
import {
  DREAMINA_UNLIMITED_PROMO,
  isDreaminaPromoActive,
  type DreaminaPromo,
} from './dreaminaConfig';

export interface DreaminaKeyframeFile {
  shotNo: number;
  filename: string;
  bytes: Uint8Array;
}

export interface DreaminaPackageInput {
  title?: string | null;
  script?: ScriptwriterOutput | null;
  visual?: VisualOutput | null;
  packaging?: PackagingOutput | null;
  keyframes?: readonly DreaminaKeyframeFile[];
  /**
   * Hasil Kepatuhan run ini. Bila diberikan, paket hanya boleh dibuat saat
   * verdict 'pass' dan langkah Kepatuhan tidak dilewati. Bila tidak diberikan
   * (pemanggil lama), gerbang ini tidak diperiksa; UI selalu memberikannya.
   */
  compliance?: {
    verdict: 'pass' | 'revise' | 'reject' | null | undefined;
    skipped?: boolean;
  } | null;
  /** Promo Dreamina; default dari `dreaminaConfig`. `null` = tanpa promo. */
  promo?: DreaminaPromo | null;
  /** Waktu acuan cek kedaluwarsa promo (default: sekarang). */
  now?: Date;
}

export interface DreaminaPackageEntry {
  name: string;
  bytes: Uint8Array;
}

const encoder = new TextEncoder();

function clean(value: string | null | undefined): string {
  return (value ?? '').trim();
}

export function dreaminaPackageReadiness(input: DreaminaPackageInput): {
  ready: boolean;
  reason: string;
} {
  if (!input.script || input.script.script.length === 0) {
    return {
      ready: false,
      reason: 'Belum ada naskah final. Jalankan pipeline sampai Penulis Naskah selesai dulu.',
    };
  }
  const hasPlan = Boolean(input.visual?.productionPlan?.shots.length);
  const hasShotList = Boolean(input.visual?.shotList.length);
  if (!hasPlan && !hasShotList) {
    return {
      ready: false,
      reason: 'Belum ada rencana adegan. Jalankan pipeline sampai Sutradara selesai dulu.',
    };
  }
  if (input.compliance !== undefined) {
    const c = input.compliance;
    if (!c || c.skipped || !c.verdict) {
      return {
        ready: false,
        reason:
          'Kepatuhan belum selesai atau dilewati. Jalankan langkah Kepatuhan sampai lulus (pass) dulu.',
      };
    }
    if (c.verdict !== 'pass') {
      return {
        ready: false,
        reason:
          c.verdict === 'reject'
            ? 'Kepatuhan menolak paket ini. Perbaiki isu yang ditandai, lalu jalankan ulang Kepatuhan sampai lulus.'
            : 'Kepatuhan meminta revisi. Selesaikan revisi, lalu jalankan ulang Kepatuhan sampai lulus.',
      };
    }
  }
  return { ready: true, reason: 'Naskah dan rencana adegan sudah siap diunduh.' };
}

interface PackageScene {
  no: number;
  durationSec: number;
  title: string;
  narration: string;
  dialogues: Array<{ speaker: string; emotion: string; text: string }>;
  onScreenText: string;
  keyframePrompt: string;
  videoPrompt: string;
  subtitleText: string;
  soundEffects: string[];
  musicDirection: string;
}

function scenes(input: DreaminaPackageInput): PackageScene[] {
  const script = input.script!;
  const plan = input.visual?.productionPlan;
  if (plan?.shots.length) {
    const actorName = new Map(plan.actors.map((a) => [a.id, a.characterName]));
    // Tiap bagian naskah dipasang ke TEPAT satu shot (shot ke-floor(s*M/N)):
    // tidak ada narasi yang diulang saat shot > bagian, dan tidak ada bagian
    // yang hilang saat shot < bagian (beberapa bagian digabung di satu shot).
    const shotCount = plan.shots.length;
    const sectionCount = script.script.length;
    const sectionsByShot: Array<typeof script.script> = plan.shots.map(() => []);
    script.script.forEach((section, s) => {
      sectionsByShot[Math.floor((s * shotCount) / sectionCount)].push(section);
    });
    return plan.shots.map((shot, index) => {
      const sections = sectionsByShot[index];
      const section = {
        narration: sections.map((x) => x.narration).filter(Boolean).join(' '),
        onScreenText: sections.map((x) => x.onScreenText).filter(Boolean).join(' / '),
      };
      return {
        no: shot.shotNo,
        durationSec: shot.durationSec,
        title: `${shot.location} — ${shot.action}`,
        narration: section?.narration ?? '',
        dialogues: shot.dialogue.map((line) => ({
          speaker: actorName.get(line.actorId) ?? line.actorId,
          emotion: line.emotion,
          text: line.text,
        })),
        onScreenText: section?.onScreenText ?? '',
        keyframePrompt: shot.keyframePrompt,
        videoPrompt: shot.imageToVideoPrompt,
        subtitleText: shot.subtitleText,
        soundEffects: shot.soundEffects,
        musicDirection: shot.musicDirection,
      };
    });
  }
  return script.script.map((section, index) => {
    const shot = input.visual?.shotList[index];
    const visualText = clean(shot?.visual) || section.section;
    return {
      no: index + 1,
      durationSec: shot?.durationSec ?? section.durationSec,
      title: section.section,
      narration: section.narration,
      dialogues: (section.dialogue ?? []).map((line) => ({
        speaker: line.actorId,
        emotion: line.emotion,
        text: line.text,
      })),
      onScreenText: section.onScreenText,
      keyframePrompt:
        `Gambar kunci vertikal 9:16: ${visualText}. ` +
        `Suasana mengikuti naskah: ${section.narration} ` +
        'Komposisi bersih, subjek jelas, cahaya konsisten, tanpa teks acak, tanpa watermark, tanpa tangan cacat.',
      videoPrompt:
        `Gerakkan gambar kunci secara natural: ${visualText}. ` +
        'Subjek/objek tetap, cahaya tetap, komposisi tetap, gerakan kamera pelan. ' +
        'Tanpa wajah berubah, tanpa teks acak, tanpa watermark, tanpa tangan cacat.',
      subtitleText: section.onScreenText,
      soundEffects: [],
      musicDirection: '',
    };
  });
}

function seedancePrompt(scene: PackageScene): string {
  const dialogue = scene.dialogues
    .map((line) => `${line.speaker} (${line.emotion}): "${line.text}"`)
    .join(' ');
  return [
    scene.videoPrompt,
    `Format vertikal 9:16, durasi ${scene.durationSec} detik.`,
    dialogue
      ? `Dialog yang diucapkan: ${dialogue}`
      : scene.narration
        ? `Narasi: ${scene.narration}`
        : '',
    'Jaga wajah/subjek, kostum, cahaya, dan komposisi tetap seperti gambar kunci.',
    'Larangan: wajah berubah, tangan cacat, jari tambahan, teks acak, watermark, gerakan patah-patah.',
  ]
    .filter(Boolean)
    .join(' ');
}

export function buildDreaminaPackageEntries(
  input: DreaminaPackageInput
): DreaminaPackageEntry[] {
  const readiness = dreaminaPackageReadiness(input);
  if (!readiness.ready) throw new Error(readiness.reason);

  const script = input.script!;
  const packaging = input.packaging;
  const title =
    clean(input.title) ||
    clean(packaging?.titles[0]) ||
    clean(input.visual?.productionPlan?.title) ||
    'Episode Tanpa Judul';
  const hook = clean(script.hooks[0]);
  const packageScenes = scenes(input);
  const keyframeByShot = new Map(
    (input.keyframes ?? []).map((file) => [file.shotNo, file])
  );
  const promo = input.promo === undefined ? DREAMINA_UNLIMITED_PROMO : input.promo;
  const promoActive = isDreaminaPromoActive(promo, input.now);
  const totalDuration = packageScenes.reduce(
    (sum, scene) => sum + scene.durationSec,
    0
  );

  const steps = [
    '# Paket Dreamina — Langkah Manual Website',
    '',
    `Judul: ${title}`,
    `Hook: ${hook || '(belum ada hook)'}`,
    `Total adegan: ${packageScenes.length}`,
    `Total durasi rencana: ${totalDuration} detik`,
    '',
    '## Cara generate manual di website Dreamina',
    '',
    '1. Buka website Dreamina dan masuk Video AI / Canvas.',
    '2. Pilih model **Seedance 2.0 Fast**, resolusi **720p**, rasio **9:16**.',
    ...(promoActive && promo
      ? [
          '3. Nyalakan sakelar **Tanpa batas** sebelum generate. Pastikan biaya tampil **0 kredit**.',
          `4. Promo unlimited akun ini berlaku sampai **${promo.endsAtLabel}**.`,
        ]
      : [
          '3. Sebelum generate, cek ulang di website Dreamina apakah sakelar **Tanpa batas** / promo masih tersedia dan berapa biaya yang tampil.',
          '4. Bila biaya bukan 0 kredit, putuskan sendiri apakah mau lanjut; paket ini tidak menjanjikan generate gratis.',
        ]),
    '5. Untuk tiap adegan: unggah gambar kunci dari folder `gambar-kunci/` bila ada, lalu tempel Prompt Video Seedance adegan itu dari `02-prompt-per-adegan.md`.',
    '6. Atur durasi sesuai adegan, generate satu per satu, lalu unduh hasilnya sebagai bahan edit.',
    ...(promoActive
      ? ['7. Jangan generate lewat CLI untuk alur ini; unlimited hanya di website.']
      : ['7. Generate manual lewat website Dreamina sesuai pengaturan di atas.']),
    '',
    '## Isi paket',
    '',
    '- `01-naskah-final.md` — judul, hook, naskah dan dialog per adegan.',
    '- `02-prompt-per-adegan.md` — prompt gambar kunci dan prompt video Seedance siap tempel.',
    '- `03-packaging.md` — judul, deskripsi/caption, hashtag, dan kata kunci.',
    '- `gambar-kunci/` — gambar kunci yang sudah dibuat di app, bila ada.',
    '',
    '## Status gambar kunci',
    '',
    ...packageScenes.map((scene) => {
      const file = keyframeByShot.get(scene.no);
      return file
        ? `- Adegan ${scene.no}: ada — \`gambar-kunci/${file.filename}\``
        : `- Adegan ${scene.no}: BELUM ADA gambar kunci di app. Buat dulu di tab Visual, atau generate gambar dari prompt gambar kunci adegan ini.`;
    }),
    '',
  ].join('\n');

  const scriptText = [
    '# Naskah Final',
    '',
    `## Judul`,
    '',
    title,
    '',
    '## Hook',
    '',
    hook || '(belum ada hook)',
    ...(script.hooks.length > 1
      ? ['', 'Hook cadangan:', ...script.hooks.slice(1).map((h) => `- ${h}`)]
      : []),
    '',
    `CTA: ${script.cta}`,
    '',
    ...packageScenes.flatMap((scene) => [
      `## Adegan ${scene.no} — ${scene.durationSec} detik`,
      '',
      `**Arah adegan:** ${scene.title}`,
      '',
      '**Naskah/narasi:**',
      '',
      scene.narration || '(tidak ada narasi terpisah)',
      '',
      '**Dialog:**',
      '',
      ...(scene.dialogues.length
        ? scene.dialogues.map(
            (line) => `- **${line.speaker}** (${line.emotion}): "${line.text}"`
          )
        : ['- (tidak ada dialog; pakai narasi)']),
      '',
      `**Teks layar:** ${scene.onScreenText || '(kosong)'}`,
      `**Subtitle:** ${scene.subtitleText || scene.onScreenText || '(kosong)'}`,
      ...(scene.soundEffects.length
        ? [`**Efek suara:** ${scene.soundEffects.join('; ')}`]
        : []),
      ...(scene.musicDirection
        ? [`**Musik:** ${scene.musicDirection}`]
        : []),
      '',
    ]),
  ].join('\n');

  const prompts = [
    '# Prompt Per Adegan — Siap Tempel Dreamina',
    '',
    promoActive
      ? 'Pengaturan semua adegan: **Seedance 2.0 Fast · 720p · 9:16 · sakelar Tanpa batas NYALA · biaya 0 kredit**.'
      : 'Pengaturan semua adegan: **Seedance 2.0 Fast · 720p · 9:16**. Cek ulang biaya/promo di website Dreamina sebelum generate.',
    '',
    ...packageScenes.flatMap((scene) => {
      const file = keyframeByShot.get(scene.no);
      return [
        `## Adegan ${scene.no} — ${scene.durationSec} detik`,
        '',
        file
          ? `Gambar kunci: \`gambar-kunci/${file.filename}\``
          : 'Gambar kunci: BELUM ADA di app.',
        '',
        '### Prompt Gambar Kunci',
        '',
        '```text',
        scene.keyframePrompt,
        '```',
        '',
        '### Prompt Video Seedance',
        '',
        '```text',
        seedancePrompt(scene),
        '```',
        '',
      ];
    }),
  ].join('\n');

  const packagingText = packaging
    ? [
        '# Packaging',
        '',
        '## Judul pilihan',
        '',
        ...packaging.titles.map((item, index) => `${index + 1}. ${item}`),
        '',
        ...(packaging.episodeLabel
          ? [`Label episode: ${packaging.episodeLabel}`, '']
          : []),
        '## Deskripsi / caption',
        '',
        ...packaging.captions.flatMap((caption) => [caption, '']),
        '## Hashtag',
        '',
        packaging.hashtags.join(' '),
        '',
        '## Kata kunci',
        '',
        packaging.keywords.join(', '),
        '',
        '## Thumbnail',
        '',
        ...packaging.thumbnailConcepts.flatMap((concept, index) => [
          `### Konsep ${index + 1}`,
          '',
          `- Teks utama: ${concept.mainText}`,
          `- Visual: ${concept.visualElements}`,
          `- Warna: ${concept.colors}`,
          ...(concept.actorFace ? [`- Wajah aktor: ${concept.actorFace}`] : []),
          '',
        ]),
        `Saran playlist: ${packaging.playlistSuggestion}`,
        '',
      ].join('\n')
    : [
        '# Packaging',
        '',
        `Judul sementara: ${title}`,
        '',
        'Packaging belum ada. Jalankan agent Packaging & SEO untuk judul final, deskripsi, dan hashtag.',
        '',
      ].join('\n');

  return [
    { name: '00-langkah-manual-dreamina.md', bytes: encoder.encode(steps) },
    { name: '01-naskah-final.md', bytes: encoder.encode(scriptText) },
    { name: '02-prompt-per-adegan.md', bytes: encoder.encode(prompts) },
    { name: '03-packaging.md', bytes: encoder.encode(packagingText) },
    ...packageScenes.flatMap((scene) => {
      const file = keyframeByShot.get(scene.no);
      return file
        ? [{ name: `gambar-kunci/${file.filename}`, bytes: file.bytes }]
        : [];
    }),
  ];
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** ZIP tanpa kompresi (stored), tanpa dependensi baru. */
export function createStoredZip(entries: readonly DreaminaPackageEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.bytes);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 filename
    local.setUint16(8, 0, true); // stored
    local.setUint32(14, crc, true);
    local.setUint32(18, entry.bytes.length, true);
    local.setUint32(22, entry.bytes.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, entry.bytes);

    const header = new DataView(new ArrayBuffer(46));
    header.setUint32(0, 0x02014b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 20, true);
    header.setUint16(8, 0x0800, true);
    header.setUint16(10, 0, true);
    header.setUint32(16, crc, true);
    header.setUint32(20, entry.bytes.length, true);
    header.setUint32(24, entry.bytes.length, true);
    header.setUint16(28, name.length, true);
    header.setUint32(42, offset, true);
    central.push(new Uint8Array(header.buffer), name);

    offset += 30 + name.length + entry.bytes.length;
  }

  const centralSize = central.reduce((sum, chunk) => sum + chunk.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + 22);
  let cursor = 0;
  for (const chunk of [...chunks, ...central, new Uint8Array(end.buffer)]) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

export function dreaminaPackageFilename(title?: string | null): string {
  const slug = clean(title)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `paket-dreamina-${slug || 'episode'}.zip`;
}
