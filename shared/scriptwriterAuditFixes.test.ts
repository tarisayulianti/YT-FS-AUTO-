import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  scriptDurationWarning,
  scriptwriterAuditViolation,
  type ScriptwriterOutput,
} from './agentSchemas';
import {
  buildMockActorScript,
  buildMockDramaScript,
  summarizeActorsForScriptwriter,
  type ActorProfile,
} from './production';
import { FIXTURES } from '../server/providers/mockFixtures';
import { mockProvider } from '../server/providers/mock';

const ACTORS: ActorProfile[] = [
  {
    id: 'yonk',
    characterName: 'Yonk',
    appearance: 'Pria Indonesia dewasa',
    wardrobe: 'Kaos hitam',
    referencePhotos: [{ assetId: 'foto-yonk', role: 'primary' }],
    consentConfirmed: true,
  },
  {
    id: 'sari',
    characterName: 'Sari',
    appearance: 'Wanita Indonesia dewasa',
    wardrobe: 'Kemeja putih',
    referencePhotos: [{ assetId: 'foto-sari', role: 'primary' }],
    consentConfirmed: true,
  },
];
const BRIEFS = summarizeActorsForScriptwriter(ACTORS);
const IDS = ACTORS.map((actor) => actor.id);
const FACELESS = {
  contentMode: 'faceless' as const,
  targetPlatform: 'youtube_shorts' as const,
};
const DRAMA = {
  contentMode: 'drama_percintaan' as const,
  targetPlatform: 'youtube_shorts' as const,
};

function facelessScript(): ScriptwriterOutput {
  return structuredClone(FIXTURES.scriptwriter) as ScriptwriterOutput;
}
function dramaScript(): ScriptwriterOutput {
  return structuredClone(buildMockDramaScript(BRIEFS)) as ScriptwriterOutput;
}
function actorScript(): ScriptwriterOutput {
  return structuredClone(buildMockActorScript(BRIEFS, 'jam atom')) as ScriptwriterOutput;
}

test('audit Penulis 1: hook bermakna, unik, pendek, tiga jenis terstruktur', () => {
  assert.equal(scriptwriterAuditViolation(facelessScript(), [], FACELESS), null);

  const duplicate = facelessScript();
  duplicate.hooks[1] = duplicate.hooks[0];
  assert.match(scriptwriterAuditViolation(duplicate, [], FACELESS) ?? '', /duplikat|mirip/);

  const long = facelessScript();
  long.hooks[1] =
    'Hook cadangan ini sengaja dibuat sangat panjang sekali sampai melewati batas kata yang wajar untuk dibaca cepat.';
  assert.match(scriptwriterAuditViolation(long, [], FACELESS) ?? '', /14 kata/);

  const wrongType = facelessScript();
  wrongType.hookTypes = ['contrast', 'contrast', 'promise'];
  assert.match(scriptwriterAuditViolation(wrongType, [], FACELESS) ?? '', /hookTypes|berbeda/);

  const ui = fs.readFileSync(path.resolve('src/ui/renderers/ScriptView.tsx'), 'utf8');
  assert.ok(ui.includes('hookTypeLabel'));
  assert.ok(ui.includes('dipakai di naskah'));
  assert.ok(ui.includes('alternatif'));
});

test('audit Penulis 2: durasi hook, section tengah, total Shorts, long-form profil', () => {
  const hookShort = facelessScript();
  hookShort.script[0].durationSec = 2;
  hookShort.estimatedDurationSec -= 2;
  assert.match(scriptwriterAuditViolation(hookShort, [], FACELESS) ?? '', /3-5 detik/);

  const middleLong = facelessScript();
  middleLong.script[2].durationSec = 8;
  middleLong.estimatedDurationSec += 1;
  assert.match(scriptwriterAuditViolation(middleLong, [], FACELESS) ?? '', /7 detik/);

  const totalLong = facelessScript();
  totalLong.script.push(
    { ...totalLong.script[1], section: 'Tambahan 1' },
    { ...totalLong.script[1], section: 'Tambahan 2' },
    { ...totalLong.script[1], section: 'Tambahan 3' }
  );
  totalLong.estimatedDurationSec = 66;
  assert.match(scriptwriterAuditViolation(totalLong, [], FACELESS) ?? '', /30-60 detik/);

  const warning = facelessScript();
  warning.script = warning.script.slice(0, 5);
  warning.estimatedDurationSec = 32;
  assert.equal(scriptwriterAuditViolation(warning, [], FACELESS), null);
  assert.match(scriptDurationWarning(warning.script, 'youtube_shorts') ?? '', /target ±45/);

  const longForm = facelessScript();
  longForm.script = [
    longForm.script[0],
    ...Array.from({ length: 6 }, (_, index) => ({
      section: `Bab ${index + 1}`,
      durationSec: 120,
      narration: `Pembahasan bab ${index + 1} disampaikan dengan contoh yang jelas.`,
      onScreenText: `Bab ${index + 1}`,
    })),
  ];
  longForm.estimatedDurationSec = 724;
  assert.match(
    scriptwriterAuditViolation(longForm, [], {
      contentMode: 'faceless',
      targetPlatform: 'youtube_long',
      targetDuration: '5-10 menit',
    }) ?? '',
    /target profil/
  );
});

test('audit Penulis 3: teks layar bermakna bukan salinan, dialog per baris padat wajar', () => {
  const empty = facelessScript();
  empty.script[1].onScreenText = '...';
  assert.match(scriptwriterAuditViolation(empty, [], FACELESS) ?? '', /teks layar/);

  const copy = facelessScript();
  copy.script[1].narration = 'Atom sesium bergetar stabil.';
  copy.script[1].onScreenText = 'Atom sesium bergetar stabil.';
  assert.match(scriptwriterAuditViolation(copy, [], FACELESS) ?? '', /salinan penuh/);

  const dense = actorScript();
  const line = Array.from({ length: 40 }, () => 'kata').join(' ');
  dense.script[1].dialogue![0].text = line;
  dense.script[1].narration = dense.script[1].dialogue!.map((item) => item.text).join(' ');
  dense.factualClaims![0].claim = dense.script[2].narration;
  assert.match(
    scriptwriterAuditViolation(dense, IDS, {
      contentMode: 'beraktor_umum',
      targetPlatform: 'youtube_shorts',
    }) ?? '',
    /dialog|kata/
  );
});

test('audit Penulis 4-5: emosi spesifik mengikuti beat dan hook drama wajib terucap', () => {
  const generic = dramaScript();
  generic.script.forEach((section) =>
    section.dialogue?.forEach((line) => {
      line.emotion = 'sedih';
    })
  );
  assert.match(scriptwriterAuditViolation(generic, IDS, DRAMA) ?? '', /[Ee]mosi/);

  const textOnly = dramaScript();
  textOnly.script[0].dialogue![0].text = 'Kita perlu bicara sekarang juga.';
  textOnly.script[0].narration = textOnly.script[0].dialogue!
    .map((line) => line.text)
    .join(' ');
  textOnly.script[0].onScreenText = textOnly.hooks[0].slice(0, 48);
  assert.match(scriptwriterAuditViolation(textOnly, IDS, DRAMA) ?? '', /diucapkan|dialog/);
});

test('audit Penulis 6: cliffhanger belum terjawab dan memori episode disentuh', () => {
  const resolved = dramaScript();
  const last = resolved.script[resolved.script.length - 1];
  last.dialogue![0].text = 'Akhirnya semua jelas dan selesai, kita baikan sekarang.';
  last.narration = last.dialogue!.map((line) => line.text).join(' ');
  assert.match(scriptwriterAuditViolation(resolved, IDS, DRAMA) ?? '', /[Cc]liffhanger/);

  const memory = {
    previousTopic: 'Chat Terakhir episode 1',
    previousCliffhanger: 'Pesan rahasia dari mantan belum dibuka semalam.',
    previousEnding: 'Pesan rahasia dari mantan belum dibuka semalam.',
    sharedActorIds: IDS,
  };
  assert.match(
    scriptwriterAuditViolation(dramaScript(), IDS, { ...DRAMA, episodeMemory: memory }) ?? '',
    /episodeMemoryReference/
  );

  const continued = dramaScript();
  continued.episodeMemoryReference = {
    previousCliffhangerQuote: memory.previousCliffhanger,
    continuityNote: 'Pesan rahasia mantan dilanjutkan pada konflik yang sama.',
  };
  continued.script[1].dialogue![0].text =
    'Pesan rahasia mantan itu belum kamu buka sejak semalam.';
  continued.script[1].narration = continued.script[1].dialogue!
    .map((line) => line.text)
    .join(' ');
  assert.equal(
    scriptwriterAuditViolation(continued, IDS, { ...DRAMA, episodeMemory: memory }),
    null
  );
});

test('audit Penulis 7: faceless murni dan tanpa mode tidak menebak drama', () => {
  const facelessWithDialogue = actorScript();
  assert.match(
    scriptwriterAuditViolation(facelessWithDialogue, IDS, FACELESS) ?? '',
    /faceless murni/
  );
  assert.match(
    scriptwriterAuditViolation(dramaScript(), IDS, {
      targetPlatform: 'youtube_shorts',
    }) ?? '',
    /faceless murni/
  );
});

test('audit Penulis 8: buku klaim terkait riset atau ditandai perlu verifikasi', () => {
  const missing = facelessScript();
  delete missing.factualClaims;
  assert.match(scriptwriterAuditViolation(missing, [], FACELESS) ?? '', /factualClaims/);

  const numeric = facelessScript();
  numeric.script[2].narration = 'Atom sesium bergetar 9192631770 kali setiap detik.';
  assert.match(scriptwriterAuditViolation(numeric, [], FACELESS) ?? '', /Klaim angka/);

  const brief = {
    status: 'available' as const,
    note: 'Riset tersedia.',
    selectedIdea: {
      title: 'Jam atom',
      originalAngle: 'Getaran sesium sebagai acuan detik',
      evidence: 'Atom sesium bergetar sangat stabil untuk mengukur detik.',
    },
    evidenceText: 'Atom sesium bergetar sangat stabil untuk mengukur detik.',
  };
  assert.match(
    scriptwriterAuditViolation(facelessScript(), [], { ...FACELESS, researchBrief: brief }) ??
      '',
    /basis research/
  );

  const researched = facelessScript();
  researched.factualClaims = [
    {
      claim: 'Atom sesium bergetar sangat stabil untuk mengukur detik.',
      basis: 'research',
      evidenceRef: 'Atom sesium bergetar sangat stabil untuk mengukur detik.',
      sectionIndex: 2,
    },
  ];
  researched.script[2].narration =
    'Atom sesium bergetar sangat stabil untuk mengukur detik.';
  assert.equal(
    scriptwriterAuditViolation(researched, [], { ...FACELESS, researchBrief: brief }),
    null
  );

  const ui = fs.readFileSync(path.resolve('src/ui/renderers/ScriptView.tsx'), 'utf8');
  assert.ok(ui.includes('Kebenaran klaim tetap dinilai Pemeriksa Kepatuhan'));
});

test('audit Penulis 9: gaya tercermin dan revisi berbeda menyentuh issue', () => {
  const styleHints = {
    rhythmPattern: 'potongan cepat dua detik',
    avgShotSec: 2,
    cutsPerMin: 30,
    hookVisual: 'close-up wajah terkejut',
  };
  assert.match(
    scriptwriterAuditViolation(facelessScript(), [], { ...FACELESS, styleHints }) ?? '',
    /styleApplied/
  );
  const styled = facelessScript();
  styled.styleApplied = {
    ...styleHints,
    applicationNote:
      'Potongan cepat dua detik dan close-up wajah terkejut diterapkan pada pembuka.',
  };
  assert.equal(
    scriptwriterAuditViolation(styled, [], { ...FACELESS, styleHints }),
    null
  );

  const previous = facelessScript();
  const revisionFeedback = {
    issues: [
      {
        problem: 'CTA terlalu lemah dan tidak mengajak komentar',
        fix: 'CTA wajib mengajak penonton menulis komentar',
        relatedAgent: 'scriptwriter' as const,
      },
    ],
    previousOutput: previous,
  };
  const unchanged = facelessScript();
  unchanged.revisionApplied = {
    addressedIssues: [revisionFeedback.issues[0].problem],
    changes: ['CTA diperkuat agar mengajak komentar.'],
  };
  assert.match(
    scriptwriterAuditViolation(unchanged, [], { ...FACELESS, revisionFeedback }) ?? '',
    /berbeda/
  );

  const revised = facelessScript();
  revised.cta = 'Tulis komentar sekarang: bagian mana yang paling mengejutkan?';
  revised.revisionApplied = {
    addressedIssues: [revisionFeedback.issues[0].problem],
    changes: ['CTA diperkuat agar mengajak penonton menulis komentar.'],
  };
  assert.equal(
    scriptwriterAuditViolation(revised, [], { ...FACELESS, revisionFeedback }),
    null
  );
});

test('audit Penulis: mock mencerminkan riset, gaya, memori, revisi; tanpa mode faceless', async () => {
  const base = {
    system: '',
    messages: [{ role: 'user' as const, content: 'tes' }],
    schemaId: 'scriptwriter' as const,
    jsonMode: 'json_object' as const,
    temperature: null,
    maxTokens: 1000,
    useSearch: false,
    timeoutMs: 1000,
  };
  const noMode = await mockProvider.generate(
    { ...base, scriptwriterActors: BRIEFS },
    'mock'
  );
  const noModeScript = noMode.json as ScriptwriterOutput;
  assert.ok(noModeScript.script.every((section) => !section.dialogue));

  const researched = await mockProvider.generate(
    {
      ...base,
      scriptwriterResearchBrief: {
        status: 'available',
        note: 'Riset tersedia.',
        selectedIdea: {
          title: 'Jam atom',
          originalAngle: 'Getaran sesium sebagai acuan detik',
          evidence: 'Atom sesium bergetar sangat stabil untuk mengukur detik.',
        },
      },
      scriptwriterStyleHints: {
        rhythmPattern: 'potongan cepat dua detik',
        avgShotSec: 2,
        cutsPerMin: 30,
        hookVisual: 'close-up wajah terkejut',
      },
      scriptwriterRevisionFeedback: {
        issues: [
          {
            problem: 'CTA terlalu lemah dan tidak mengajak komentar',
            fix: 'CTA wajib mengajak penonton menulis komentar',
            relatedAgent: 'scriptwriter',
          },
        ],
        previousOutput: facelessScript(),
      },
    },
    'mock'
  );
  const researchedScript = researched.json as ScriptwriterOutput;
  assert.equal(researchedScript.factualClaims?.[0].basis, 'research');
  assert.ok(researchedScript.styleApplied);
  assert.ok(researchedScript.revisionApplied);
  assert.equal(
    scriptwriterAuditViolation(researchedScript, [], {
      ...FACELESS,
      researchBrief: {
        status: 'available',
        note: 'Riset tersedia.',
        selectedIdea: {
          title: 'Jam atom',
          originalAngle: 'Getaran sesium sebagai acuan detik',
          evidence: 'Atom sesium bergetar sangat stabil untuk mengukur detik.',
        },
        evidenceText: 'Atom sesium bergetar sangat stabil untuk mengukur detik.',
      },
      styleHints: {
        rhythmPattern: 'potongan cepat dua detik',
        avgShotSec: 2,
        cutsPerMin: 30,
        hookVisual: 'close-up wajah terkejut',
      },
      revisionFeedback: {
        issues: [
          {
            problem: 'CTA terlalu lemah dan tidak mengajak komentar',
            fix: 'CTA wajib mengajak penonton menulis komentar',
            relatedAgent: 'scriptwriter',
          },
        ],
        previousOutput: facelessScript(),
      },
    }),
    null
  );

  const memory = {
    previousTopic: 'Chat Terakhir episode 1',
    previousCliffhanger: 'Pesan rahasia dari mantan belum dibuka semalam.',
    previousEnding: 'Pesan rahasia dari mantan belum dibuka semalam.',
    sharedActorIds: IDS,
  };
  const continued = await mockProvider.generate(
    {
      ...base,
      contentMode: 'drama_percintaan',
      scriptwriterActors: BRIEFS,
      scriptwriterEpisodeMemory: memory,
    },
    'mock'
  );
  assert.equal(
    scriptwriterAuditViolation(continued.json as ScriptwriterOutput, IDS, {
      ...DRAMA,
      episodeMemory: memory,
    }),
    null
  );
});
