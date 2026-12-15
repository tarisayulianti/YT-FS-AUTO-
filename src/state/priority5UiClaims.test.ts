import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMockOrchestratorForInput, buildMockPackaging, FIXTURES } from '../../server/providers/mockFixtures';
import { packagingIn, SAMPLE_PROFILE_FOR_TEST } from '../../shared/agentInputs';
import type { ResearchResult } from '../../shared/researchContext';
import { resolveResearchCalendarSlots } from '../../shared/researchContext';
import { buildResearchCacheEntry } from '../../shared/researchCache';
import type { AgentResult, HistoryEntry, PipelineRun } from '../../shared/schemas';
import {
  applyFinalTitleToHistoryEntry,
  DraftTitleThumbnailBriefSchema,
  generateDraftTitleThumbnailOptions,
  hasFinalTitleThumbnailEvidence,
  titleThumbnailViolations,
} from '../../shared/titleThumbnail';
import {
  isWorkflowV2FullyPassed,
  mapPipelineToWorkflowV2,
  workflowV2PassCount,
} from '../../shared/workflowV2';
import { runPipeline, type PipelineContext } from '../agents/pipeline';
import { DEFAULT_KNOWLEDGE } from '../knowledge/blocks';
import type { StoredMediaAsset } from './assetManager';
import { DEFAULT_MODEL_CONFIGS } from './defaults';
import { applyStudioImport, collectStudioExport } from './exportBundle';
import {
  buildRecoveryExportFromLocalStorage,
  exportAll,
  importAll,
  type PersistedAppData,
} from './persistence';
import { addClip, createEmptyEdl, type TimelineState } from './timelineEngine';

const research: ResearchResult = {
  nicheMap: 'Peta niche sains.',
  contentPillars: [
    { name: 'Fakta', description: 'Fakta unik.' },
    { name: 'Sejarah', description: 'Sejarah sains.' },
    { name: 'Eksperimen', description: 'Eksperimen sederhana.' },
  ],
  series: [
    { name: 'Fakta 60 Detik', format: 'Shorts', platform: 'youtube_shorts' },
    { name: 'Kenapa Bisa', format: 'Shorts', platform: 'youtube_shorts' },
  ],
  ideas: [1, 2, 3, 4, 5].map((n) => ({
    title: `Ide sains ${n}`,
    reason: 'Menarik.',
    score: 80,
    originalAngle: `Sudut orisinal ${n}.`,
    evidence: `Bukti ${n}.`,
  })),
  calendar: [
    { day: 'Senin', topic: 'Ide sains 1', platform: 'youtube_shorts' },
    { day: 'Rabu', topic: 'Ide sains 2', platform: 'youtube_shorts' },
    { day: 'Jumat', topic: 'Ide sains 3', platform: 'youtube_shorts' },
  ],
};

function persistedFixture(): PersistedAppData {
  return {
    profile: SAMPLE_PROFILE_FOR_TEST,
    profileConfigured: true,
    channelProfiles: [
      {
        id: 'profil-1',
        name: 'Sains',
        profile: SAMPLE_PROFILE_FOR_TEST,
        configured: true,
      },
      {
        id: 'profil-2',
        name: 'Sains 2',
        profile: { ...SAMPLE_PROFILE_FOR_TEST, niche: 'Antaresa' },
        configured: true,
      },
    ],
    activeChannelProfileId: 'profil-1',
    userProfilePresets: [
      { id: 'preset-1', name: 'Preset saya', profile: SAMPLE_PROFILE_FOR_TEST },
    ],
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: DEFAULT_MODEL_CONFIGS,
    knowledge: DEFAULT_KNOWLEDGE,
    history: [],
    activeRun: null,
    changesSinceExport: 0,
  };
}

function timelineFixture(): TimelineState {
  const edl = addClip(
    createEmptyEdl({
      projectId: 'proj-1',
      title: 'Proyek 1',
      targetPlatform: 'youtube_shorts',
    }),
    {
      id: 'clip-1',
      track: 'image',
      startSec: 0,
      durationSec: 5,
      assetId: 'asset-lama',
      label: 'Gambar utama',
    }
  );
  return { activeProjectId: 'proj-1', projects: { 'proj-1': edl } };
}

function assetFixture(
  id: string,
  projectId: string,
  bytes: number,
  kind: StoredMediaAsset['kind'] = 'image'
): StoredMediaAsset {
  const mimeType =
    kind === 'image' ? 'image/png' : kind === 'audio' ? 'audio/mpeg' : 'video/mp4';
  return {
    id,
    projectId,
    kind,
    name: `${id}.png`,
    mimeType,
    sizeBytes: bytes,
    blob: new Blob([new Uint8Array(bytes)], { type: mimeType }),
    createdAt: '2026-12-09T00:00:00.000Z',
  };
}

const musicEvidence = {
  'lagu-1': {
    youtubeAudioLibraryId: 'audio-library-123',
    libraryUrl: 'https://studio.youtube.com/audiolibrary',
    downloadedAt: '2026-12-01',
  },
};

test('P5-1 ekspor seluruh data mencakup timeline, aset rakitan, cache riset, bukti musik, multi-profil, preset, aktor+foto; impor memulihkan', async () => {
  const cacheEntry = buildResearchCacheEntry({
    profile: SAMPLE_PROFILE_FOR_TEST,
    targetPlatform: 'youtube_shorts',
    result: research,
    sourceTopic: 'Ide sains 1',
    profileLabel: { profileId: 'profil-1', profileName: 'Sains', niche: SAMPLE_PROFILE_FOR_TEST.niche },
  });
  const studio = await collectStudioExport({
    timeline: timelineFixture(),
    assets: [assetFixture('asset-lama', 'proj-1', 16)],
    researchCache: { 'profil-1': cacheEntry },
    musicLicenseEvidence: musicEvidence,
  });
  assert.deepEqual(studio.warnings, []);
  const photoData = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
  const exported = exportAll(persistedFixture(), {
    actors: [
      {
        id: 'aktor-1',
        characterName: 'Raka',
        appearance: 'rambut hitam',
        wardrobe: 'kaos',
        referencePhotos: [{ assetId: 'foto-1', role: 'primary' }],
        consentConfirmed: true,
      },
    ],
    actorPhotos: [
      {
        actorId: 'aktor-1',
        assetId: 'foto-1',
        role: 'primary',
        mimeType: 'image/jpeg',
        sizeBytes: 4,
        data: photoData,
      },
    ],
    timeline: studio.timeline,
    assemblyAssets: studio.assemblyAssets,
    researchCache: studio.researchCache,
    musicLicenseEvidence: studio.musicLicenseEvidence,
  });
  assert.equal(exported.channelProfiles?.length, 2);
  assert.equal(exported.userProfilePresets?.length, 1);
  assert.equal(exported.actors?.length, 1);
  assert.equal(exported.actorPhotos?.length, 1);
  assert.equal(Object.keys(exported.timeline?.projects ?? {}).length, 1);
  assert.equal(exported.assemblyAssets?.length, 1);
  assert.equal(exported.researchCache?.['profil-1'].sourceTopic, 'Ide sains 1');
  assert.deepEqual(exported.musicLicenseEvidence, musicEvidence);

  const imported = importAll(JSON.stringify(exported));
  assert.equal(imported.ok, true);
  if (!imported.ok) return;
  assert.equal(imported.file.assemblyAssets?.[0].id, 'asset-lama');

  // Terapkan: aset dapat ID baru, klip timeline di-remap, aset lama dihapus.
  let persistedTimeline: TimelineState | undefined;
  let persistedCache: Record<string, unknown> | undefined;
  let persistedEvidence: Record<string, unknown> | undefined;
  const deleted: string[] = [];
  const applied = await applyStudioImport(
    {
      timeline: imported.file.timeline,
      assemblyAssets: imported.file.assemblyAssets,
      researchCache: imported.file.researchCache,
      musicLicenseEvidence: imported.file.musicLicenseEvidence,
    },
    {
      existingAssets: [assetFixture('asset-usang', 'proj-1', 8)],
      saveAssetBlob: async () => 'asset-baru',
      deleteAssetById: async (id) => {
        deleted.push(id);
      },
      persistTimeline: (timeline) => {
        persistedTimeline = timeline;
      },
      persistResearchCache: (cache) => {
        persistedCache = cache;
      },
      persistMusicLicenseEvidence: (evidence) => {
        persistedEvidence = evidence;
      },
    }
  );
  assert.deepEqual(applied.warnings, []);
  assert.equal(
    persistedTimeline?.projects['proj-1'].clips[0].assetId,
    'asset-baru'
  );
  assert.deepEqual(deleted, ['asset-usang']);
  assert.ok(persistedCache?.['profil-1']);
  assert.deepEqual(persistedEvidence, musicEvidence);

  // File lama tanpa bagian Prioritas 5 tetap terbaca.
  const legacy = { ...exported } as Record<string, unknown>;
  delete legacy.timeline;
  delete legacy.assemblyAssets;
  delete legacy.researchCache;
  delete legacy.musicLicenseEvidence;
  const legacyImported = importAll(JSON.stringify(legacy));
  assert.equal(legacyImported.ok, true);
  if (legacyImported.ok) {
    assert.equal(legacyImported.file.timeline, undefined);
    assert.equal(legacyImported.file.assemblyAssets, undefined);
  }
});

test('P5-1 batas aset rakitan jujur: terlalu besar tidak ikut + peringatan, foto aktor tidak dobel', async () => {
  const studio = await collectStudioExport({
    timeline: timelineFixture(),
    assets: [
      assetFixture('asset-lama', 'proj-1', 16),
      assetFixture('asset-raksasa', 'proj-1', 3 * 1024 * 1024, 'video'),
      assetFixture('foto-aktor', 'actor-library', 16),
    ],
    researchCache: {},
    musicLicenseEvidence: {},
  });
  assert.deepEqual(
    studio.assemblyAssets.map((a) => a.id),
    ['asset-lama']
  );
  assert.ok(studio.warnings.some((w) => w.includes('asset-raksasa')));
  assert.ok(studio.warnings.some((w) => w.includes('2 MB')));
});

test('P5-1 recovery: bagian studio rusak disalvage per entri, ekspor darurat localStorage ikut membawanya', () => {
  const payload = {
    recoveryExport: true,
    schemaVersion: 1,
    exportedAt: '2026-12-09T00:00:00.000Z',
    profile: SAMPLE_PROFILE_FOR_TEST,
    timeline: {
      activeProjectId: 'proj-1',
      projects: {
        'proj-1': timelineFixture().projects['proj-1'],
        'proj-rusak': { projectId: 'proj-rusak' },
      },
    },
    assemblyAssets: [
      {
        id: 'asset-1',
        projectId: 'proj-1',
        kind: 'image',
        name: 'a.png',
        mimeType: 'image/png',
        sizeBytes: 4,
        createdAt: '2026-12-09T00:00:00.000Z',
        data: Buffer.from([1, 2, 3, 4]).toString('base64'),
      },
      { id: 'rusak' },
    ],
    researchCache: { 'profil-1': { rusak: true } },
    musicLicenseEvidence: {
      ...musicEvidence,
      placeholder: {
        youtubeAudioLibraryId: 'YAL-DOC-001',
        libraryUrl: 'https://studio.youtube.com/audiolibrary',
        downloadedAt: '2026-12-01',
      },
    },
  };
  const imported = importAll(JSON.stringify(payload));
  assert.equal(imported.ok, true);
  if (!imported.ok || !imported.recovery) return;
  assert.deepEqual(Object.keys(imported.recovery.partialData.timeline?.projects ?? {}), [
    'proj-1',
  ]);
  assert.equal(imported.recovery.partialData.assemblyAssets?.length, 1);
  assert.deepEqual(imported.recovery.partialData.researchCache, {});
  assert.deepEqual(Object.keys(imported.recovery.partialData.musicLicenseEvidence ?? {}), [
    'lagu-1',
  ]);
  for (const key of ['timeline', 'assemblyAssets', 'researchCache', 'musicLicenseEvidence'] as const) {
    assert.ok(imported.recovery.keptSections.includes(key), key);
  }
  assert.ok(imported.recovery.droppedSections.some((s) => s.includes('Timeline')));

  const store = new Map<string, string>([
    ['faceless_studio_edl_timeline_v1', JSON.stringify(timelineFixture())],
    [
      'faceless_studio_research_cache_v1',
      JSON.stringify({ version: 2, entries: { 'profil-1': { rusak: true } } }),
    ],
    ['faceless_music_license_evidence_v1', JSON.stringify(musicEvidence)],
  ]);
  const raw = buildRecoveryExportFromLocalStorage({
    getItem: (key: string) => store.get(key) ?? null,
  } as Pick<Storage, 'getItem'>);
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  assert.ok(parsed.timeline);
  assert.ok(parsed.researchCache);
  assert.deepEqual(parsed.musicLicenseEvidence, musicEvidence);
});

function workflowRun(
  verdict: 'pass' | 'revise' | 'reject' | null,
  overrides: Partial<PipelineRun> = {}
): PipelineRun {
  return {
    id: 'run-p5',
    input: {
      topic: 'Jam atom',
      targetPlatform: 'youtube_shorts',
      includeResearch: true,
      draftTitleThumbnail: {
        selectedTitle: 'Kenapa Jam Atom Akurat?',
        thumbnailConcept: {
          mainText: 'JAM ATOM',
          visualElements: 'Close-up jam',
          colors: 'Biru',
        },
        optionCount: 4,
        selectedIndex: 0,
      },
    },
    steps: {
      researcher: { status: 'done' },
      scriptwriter: { status: 'done' },
      visual: { status: 'done' },
      packaging: { status: 'done' },
      compliance: { status: 'done' },
      orchestrator: {
        status: 'done',
        result: {
          agentId: 'orchestrator',
          output: { decision: 'ready', blockers: [] },
          model: 'mock',
          latencyMs: 1,
        },
      },
    },
    round: 0,
    complianceRounds: verdict
      ? [{ verdict, issues: [], notes: 'catatan' }]
      : [],
    status: 'completed',
    ...overrides,
  } as PipelineRun;
}

test('P5-2 Kepatuhan revise/reject/tanpa verdict tidak Pass; final tanpa bukti tidak Pass', () => {
  const byId = (run: PipelineRun, hasFinalTitle = false) =>
    new Map(
      mapPipelineToWorkflowV2(run, SAMPLE_PROFILE_FOR_TEST, true, true, 'PASS', {
        profileConfigured: true,
        hasFinalTitle,
        hasMetadataReviewed: true,
        shortsQaStatus: 'pass',
        analyticsCount: 1,
        hasMediaAssets: true,
        hasTtsAssets: true,
      }).map((s) => [s.id, s])
    );

  assert.equal(byId(workflowRun('revise')).get('compliance')?.status, 'fail');
  assert.match(byId(workflowRun('revise')).get('compliance')?.detail ?? '', /revise/);
  assert.equal(byId(workflowRun('reject')).get('compliance')?.status, 'fail');
  assert.equal(byId(workflowRun(null)).get('compliance')?.status, 'pending');
  assert.equal(byId(workflowRun('pass')).get('compliance')?.status, 'pass');

  // Packaging done saja bukan bukti final.
  assert.equal(
    byId(workflowRun('pass'), false).get('title_thumbnail_final')?.status,
    'pending'
  );
  assert.equal(
    byId(workflowRun('pass'), true).get('title_thumbnail_final')?.status,
    'pass'
  );
});

test('P5-2 skipped/blocked tampil apa adanya dan 19/19 hanya bila semua benar-benar Pass', () => {
  const run = workflowRun('revise', { status: 'blocked' });
  run.steps.visual = { status: 'skipped', error: 'Visual dilewati user' };
  run.steps.packaging = { status: 'skipped', error: 'Packaging dilewati user' };
  const steps = mapPipelineToWorkflowV2(
    run,
    SAMPLE_PROFILE_FOR_TEST,
    false,
    false,
    null,
    { profileConfigured: true }
  );
  const byId = new Map(steps.map((s) => [s.id, s]));
  assert.equal(byId.get('visual')?.status, 'skipped');
  assert.equal(byId.get('packaging')?.status, 'skipped');
  assert.equal(byId.get('title_thumbnail_final')?.status, 'skipped');
  // Fail tidak disamarkan jadi Blocked; yang belum jalan jadi Blocked.
  assert.equal(byId.get('compliance')?.status, 'fail');
  assert.equal(byId.get('rakit_video')?.status, 'blocked');
  assert.equal(isWorkflowV2FullyPassed(steps), false);
  assert.ok(workflowV2PassCount(steps) < steps.length);

  const allPass = steps.map((s) => ({ ...s, status: 'pass' as const }));
  assert.equal(workflowV2PassCount(allPass), 19);
  assert.equal(isWorkflowV2FullyPassed(allPass), true);
  const oneSkipped = allPass.map((s, i) =>
    i === 0 ? { ...s, status: 'skipped' as const } : s
  );
  assert.equal(workflowV2PassCount(oneSkipped), 18);
  assert.equal(isWorkflowV2FullyPassed(oneSkipped), false);
});

test('P5-3 draft tidak melanggar aturan Packaging dan opsi unik; brief lama dipotong aman', () => {
  const longTopic =
    'Kenapa jam atom bisa sangat akurat sampai miliaran tahun dan apa rahasia di balik getaran atom sesium yang luar biasa itu';
  const draft = generateDraftTitleThumbnailOptions({
    topic: longTopic,
    platform: 'youtube_shorts',
    profile: SAMPLE_PROFILE_FOR_TEST,
  });
  assert.equal(draft.options.length, 4);
  const titles = draft.options.map((o) => o.title.toLowerCase());
  assert.equal(new Set(titles).size, titles.length, 'judul draft unik');
  for (const option of draft.options) {
    assert.deepEqual(
      titleThumbnailViolations(option.title, option.thumbnail.mainText),
      [],
      option.title
    );
  }
  // Tanpa konteks apa pun opsi tetap unik dan sah.
  const bare = generateDraftTitleThumbnailOptions({
    topic: 'Topik polos',
    platform: 'youtube_shorts',
  });
  assert.equal(
    new Set(bare.options.map((o) => o.title.toLowerCase())).size,
    bare.options.length
  );
  for (const option of bare.options) {
    assert.deepEqual(
      titleThumbnailViolations(option.title, option.thumbnail.mainText),
      []
    );
  }

  // Brief lama yang melanggar batas terbaca dengan dipotong, bukan ditolak.
  const legacyBrief = DraftTitleThumbnailBriefSchema.parse({
    selectedTitle: 'x'.repeat(140),
    thumbnailConcept: {
      mainText: 'SATU DUA TIGA EMPAT LIMA ENAM TUJUH',
      visualElements: 'Visual',
      colors: 'Biru',
    },
    optionCount: 4,
    selectedIndex: 0,
  });
  assert.ok(legacyBrief.selectedTitle.length <= 70);
  assert.deepEqual(
    titleThumbnailViolations(
      legacyBrief.selectedTitle,
      legacyBrief.thumbnailConcept.mainText
    ),
    []
  );
  assert.ok(titleThumbnailViolations('x'.repeat(71), 'A B C D E').length >= 2);
});

test('P5-3 final judul+thumbnail mencatat bukti dan menolak pelanggaran aturan', () => {
  const entry = {
    id: 'hist-1',
    createdAt: '2026-12-09T00:00:00.000Z',
    input: { topic: 'Jam atom', targetPlatform: 'youtube_shorts', includeResearch: false },
    run: workflowRun('pass'),
    selection: { titleIndex: 0, hookIndex: 0 },
    profileSnapshot: SAMPLE_PROFILE_FOR_TEST,
  } as unknown as HistoryEntry;
  assert.equal(hasFinalTitleThumbnailEvidence(entry), false);

  const updated = applyFinalTitleToHistoryEntry(entry, {
    title: 'Judul Final Jam Atom',
    thumbnailConcept: {
      mainText: 'JAM ATOM',
      visualElements: 'Close-up jam atom',
      colors: 'Biru gelap',
    },
  });
  assert.equal(hasFinalTitleThumbnailEvidence(updated), true);
  assert.equal(updated.finalTitleThumbnail?.title, 'Judul Final Jam Atom');

  assert.throws(
    () => applyFinalTitleToHistoryEntry(entry, { title: 'x'.repeat(71) }),
    /70 karakter/
  );
  assert.throws(
    () =>
      applyFinalTitleToHistoryEntry(entry, {
        title: 'Judul sah',
        thumbnailConcept: {
          mainText: 'SATU DUA TIGA EMPAT LIMA',
          visualElements: 'Visual',
          colors: 'Biru',
        },
      }),
    /4 kata/
  );
});

test('P5-3 Packaging menerima draft sebagai konteks tanpa panggilan tambahan', async () => {
  const captured = new Map<string, Record<string, unknown>>();
  const order: string[] = [];
  const ctx: PipelineContext = {
    profile: SAMPLE_PROFILE_FOR_TEST,
    styleProfiles: [],
    modelConfigs: DEFAULT_MODEL_CONFIGS,
    knowledge: DEFAULT_KNOWLEDGE,
    history: [],
    onRunUpdate: () => {},
    onHistorySave: () => {},
    runAgentFn: async (req) => {
      order.push(req.agentId);
      captured.set(req.agentId, req.input as Record<string, unknown>);
      const fixture =
        req.agentId === 'packaging'
          ? buildMockPackaging({
          ...(req.input as Record<string, unknown>),
          actorNames: ((req.input as { actors?: Array<{ characterName: string }> }).actors ?? []).map(
            (actor) => actor.characterName
          ),
          revisionFeedback: req.revisionFeedback,
        } as never)
          : FIXTURES[req.agentId as keyof typeof FIXTURES];
      const result: AgentResult = {
        agentId: req.agentId,
        output:
          req.agentId === 'orchestrator'
            ? buildMockOrchestratorForInput(req.input as Record<string, unknown>)
            : fixture,
        model: 'mock-sim-v1',
        providerId: 'mock',
        isMock: true,
        latencyMs: 5,
      };
      return result;
    },
  };
  const draftBrief = {
    selectedTitle: 'Draft Pilihan User',
    thumbnailConcept: {
      mainText: 'DRAFT USER',
      visualElements: 'Subjek utama draft',
      colors: 'Biru gelap',
    },
    optionCount: 4,
    selectedIndex: 0,
  };
  const run = await runPipeline(
    {
      topic: 'Jam atom',
      targetPlatform: 'youtube_shorts',
      includeResearch: false,
      draftTitleThumbnail: draftBrief,
    },
    ctx
  );
  assert.equal(run.status, 'completed');
  assert.deepEqual(order, [
    'scriptwriter',
    'visual',
    'packaging',
    'compliance',
    'orchestrator',
  ]);
  assert.deepEqual(captured.get('packaging')?.draftTitleThumbnail, draftBrief);
  // Skema input server mempertahankan draft (tidak dibuang validasi).
  const parsed = packagingIn.parse(captured.get('packaging'));
  assert.equal(parsed.draftTitleThumbnail?.selectedTitle, 'Draft Pilihan User');
});

test('P5-4 kalender riset jadi slot bertanggal nyata berurutan; tanpa hari jujur tanpa tanggal', () => {
  // Rabu, 9 Desember 2026.
  const reference = new Date(2026, 11, 9);
  const slots = resolveResearchCalendarSlots(
    [
      { day: 'Senin', topic: 'A', platform: 'youtube_shorts' },
      { day: 'Rabu', topic: 'B', platform: 'youtube_shorts' },
      { day: 'Jumat', topic: 'C', platform: 'youtube_shorts' },
      { day: 'Senin', topic: 'D', platform: 'youtube_shorts' },
    ],
    reference
  );
  assert.deepEqual(
    slots.map((s) => s.dateISO),
    ['2026-12-14', '2026-12-16', '2026-12-18', '2026-12-21']
  );
  assert.equal(slots[0].dateLabel, 'Senin, 14 Desember 2026');

  // Hari ini sendiri termasuk slot terdekat.
  const today = resolveResearchCalendarSlots(
    [{ day: 'Rabu', topic: 'A', platform: 'youtube_shorts' }],
    reference
  );
  assert.equal(today[0].dateISO, '2026-12-09');

  // Tanggal ISO yang sudah ada dihormati; day generik tidak dikarang.
  const mixed = resolveResearchCalendarSlots(
    [
      { day: '2026-12-25', topic: 'A', platform: 'youtube_shorts' },
      { day: 'Hari 1', topic: 'B', platform: 'youtube_shorts' },
    ],
    reference
  );
  assert.equal(mixed[0].dateISO, '2026-12-25');
  assert.equal(mixed[0].dateLabel, 'Jumat, 25 Desember 2026');
  assert.equal(mixed[1].dateISO, null);
  assert.match(mixed[1].dateLabel, /tanpa tanggal/);
});
