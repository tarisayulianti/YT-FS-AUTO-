import test from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_PROFILE_FOR_TEST } from '../../shared/agentInputs';
import { buildAnalyticsSummary, type VideoAnalyticsEntry } from '../../shared/analyticsLoop';
import {
  FIRST_CHANNEL_PROFILE_ID,
  normalizeChannelProfiles,
} from '../../shared/channelProfiles';
import {
  filterByActiveProfile,
  formatProfileLabel,
  type ProfileLabel,
} from '../../shared/profileLabel';
import {
  buildResearchCacheEntry,
  validateResearchCache,
} from '../../shared/researchCache';
import type { ResearchResult } from '../../shared/researchContext';
import type { ChannelProfile, HistoryEntry } from '../../shared/schemas';
import { computeDraftContextFingerprint } from '../../shared/titleThumbnail';
import { PROFILE_PRESETS } from '../config/presets';
import { exportAll, importAll } from './persistence';
import {
  activeProfileStatus,
  appReducer,
  buildDefaultState,
  currentProfileLabel,
  extractPersistedSnapshot,
  hashForScreen,
  SCREEN_IDS,
  screenFromHash,
  type AppState,
} from './store';

const dramaProfile: ChannelProfile = {
  ...structuredClone(SAMPLE_PROFILE_FOR_TEST),
  contentMode: 'drama_percintaan',
  niche: 'Drama percintaan',
};
const sainsProfile: ChannelProfile = {
  ...structuredClone(SAMPLE_PROFILE_FOR_TEST),
  contentMode: 'faceless',
  niche: 'Sains dan fakta unik',
};

function stateWithTwoProfiles(): AppState {
  let state = buildDefaultState();
  state = appReducer(state, { type: 'SET_PROFILE', profile: dramaProfile });
  state = appReducer(state, {
    type: 'ADD_CHANNEL_PROFILE',
    workspace: {
      id: 'profile-sains',
      name: 'Sains',
      profile: sainsProfile,
      configured: true,
    },
  });
  return state;
}

function historyEntry(id: string, label?: ProfileLabel): HistoryEntry {
  return {
    id,
    createdAt: '2026-12-09T00:00:00.000Z',
    input: {
      topic: `Topik ${id}`,
      targetPlatform: 'youtube_shorts',
      includeResearch: false,
      ...(label ? { profileLabel: label } : {}),
    },
    run: {
      id,
      input: {
        topic: `Topik ${id}`,
        targetPlatform: 'youtube_shorts',
        includeResearch: false,
        ...(label ? { profileLabel: label } : {}),
      },
      steps: {
        researcher: { status: 'skipped' },
        scriptwriter: { status: 'idle' },
        visual: { status: 'idle' },
        packaging: { status: 'idle' },
        compliance: { status: 'idle' },
        orchestrator: { status: 'idle' },
      },
      round: 0,
      complianceRounds: [],
      status: 'completed',
    },
    selection: { titleIndex: 0, hookIndex: 0 },
    profileSnapshot: dramaProfile,
    ...(label ? { profileLabel: label } : {}),
  };
}

test('Prioritas 2 migrasi: data lama satu profil menjadi profil pertama, tanpa label jujur', () => {
  const migrated = normalizeChannelProfiles({
    profile: dramaProfile,
    profileConfigured: true,
  });
  assert.equal(migrated.channelProfiles.length, 1);
  assert.equal(migrated.activeChannelProfileId, FIRST_CHANNEL_PROFILE_ID);
  assert.equal(migrated.channelProfiles[0].profile.niche, 'Drama percintaan');
  assert.equal(
    formatProfileLabel(undefined),
    'Tanpa label profil (data lama/profil pertama)'
  );
  // Data lama tanpa label hanya ikut profil pertama, bukan profil lain.
  const items = [{ id: 'lama' }, { id: 'baru', profileLabel: { profileId: 'profile-sains', profileName: 'Sains', niche: 'Sains dan fakta unik' } }];
  assert.deepEqual(
    filterByActiveProfile(items, (i) => i.profileLabel, FIRST_CHANNEL_PROFILE_ID, FIRST_CHANNEL_PROFILE_ID).map((i) => i.id),
    ['lama']
  );
  assert.deepEqual(
    filterByActiveProfile(items, (i) => i.profileLabel, 'profile-sains', FIRST_CHANNEL_PROFILE_ID).map((i) => i.id),
    ['baru']
  );
});

test('Prioritas 2 ganti profil: tambah/duplikat/hapus tidak menimpa profil lain, profil terakhir boleh dihapus jadi kosong', () => {
  let state = stateWithTwoProfiles();
  assert.equal(state.activeChannelProfileId, 'profile-sains');
  assert.equal(state.profile.niche, 'Sains dan fakta unik');

  // Sunting profil sains, lalu kembali ke drama: drama utuh.
  state = appReducer(state, {
    type: 'SET_PROFILE',
    profile: { ...sainsProfile, tone: 'Edukatif-formal' },
  });
  state = appReducer(state, {
    type: 'SWITCH_CHANNEL_PROFILE',
    id: FIRST_CHANNEL_PROFILE_ID,
  });
  assert.equal(state.profile.niche, 'Drama percintaan');
  assert.equal(state.profile.contentMode, 'drama_percintaan');
  const sains = state.channelProfiles.find((w) => w.id === 'profile-sains');
  assert.equal(sains?.profile.tone, 'Edukatif-formal');

  // Duplikat drama -> salinan aktif, aslinya tetap.
  state = appReducer(state, {
    type: 'DUPLICATE_CHANNEL_PROFILE',
    id: FIRST_CHANNEL_PROFILE_ID,
    newId: 'profile-drama-2',
  });
  assert.equal(state.channelProfiles.length, 3);
  assert.equal(state.activeChannelProfileId, 'profile-drama-2');
  assert.match(
    state.channelProfiles.find((w) => w.id === 'profile-drama-2')?.name ?? '',
    /salinan/
  );

  // Hapus profil aktif -> pindah ke profil pertama tersisa.
  state = appReducer(state, { type: 'DELETE_CHANNEL_PROFILE', id: 'profile-drama-2' });
  assert.equal(state.channelProfiles.length, 2);
  assert.equal(state.activeChannelProfileId, FIRST_CHANNEL_PROFILE_ID);

  // Hapus sampai satu, lalu profil terakhir boleh dihapus -> kosong.
  state = appReducer(state, { type: 'DELETE_CHANNEL_PROFILE', id: 'profile-sains' });
  assert.equal(state.channelProfiles.length, 1);
  const emptied = appReducer(state, {
    type: 'DELETE_CHANNEL_PROFILE',
    id: FIRST_CHANNEL_PROFILE_ID,
  });
  assert.equal(emptied.channelProfiles.length, 0);
  assert.equal(emptied.activeChannelProfileId, '');
  assert.equal(emptied.profile.niche, '');
});

test('Prioritas 2 label: data baru tercatat milik profil aktif, data lama tidak dilabeli ulang', () => {
  let state = stateWithTwoProfiles(); // aktif: Sains
  const label = currentProfileLabel(state);
  assert.equal(label.profileId, 'profile-sains');
  assert.equal(label.niche, 'Sains dan fakta unik');

  state = appReducer(state, { type: 'UPSERT_HISTORY', entry: historyEntry('run-baru') });
  assert.equal(state.history[0].profileLabel?.profileId, 'profile-sains');
  assert.equal(state.history[0].input.profileLabel?.profileId, 'profile-sains');

  // Entri lama tanpa label yang diperbarui tetap tanpa label.
  state = { ...state, history: [historyEntry('run-lama')] };
  state = appReducer(state, { type: 'UPSERT_HISTORY', entry: historyEntry('run-lama') });
  assert.equal(state.history[0].profileLabel, undefined);

  const entry: VideoAnalyticsEntry = {
    id: 'metric-1',
    recordedAt: '2026-12-09T00:00:00.000Z',
    title: 'Video sains',
    platform: 'youtube_shorts',
    views: 100,
    impressions: 1000,
    ctrPercent: 5,
    avgViewPercent: 50,
    durationSec: 45,
  };
  state = appReducer(state, { type: 'ADD_ANALYTICS_ENTRY', entry });
  assert.equal(state.analyticsEntries?.[0].profileLabel?.profileId, 'profile-sains');
  assert.equal(state.analyticsEntries?.[0].niche, 'Sains dan fakta unik');

  state = appReducer(state, {
    type: 'SET_LAST_AUDIT',
    result: { agentId: 'compliance', output: {}, model: 'mock', latencyMs: 1 },
  });
  assert.equal(state.lastAudit?.profileLabel?.profileId, 'profile-sains');

  // Ringkasan analitik per profil tidak mencampur niche lain.
  const dramaEntry: VideoAnalyticsEntry = {
    ...entry,
    id: 'metric-drama',
    title: 'Video drama',
    niche: 'Drama percintaan',
    views: 9999,
    profileLabel: {
      profileId: FIRST_CHANNEL_PROFILE_ID,
      profileName: 'Drama',
      niche: 'Drama percintaan',
    },
  };
  const scoped = filterByActiveProfile(
    [entry, dramaEntry].map((e) =>
      e.id === 'metric-1' ? { ...e, profileLabel: label } : e
    ),
    (e) => e.profileLabel,
    'profile-sains',
    FIRST_CHANNEL_PROFILE_ID
  );
  const summary = buildAnalyticsSummary(scoped);
  assert.equal(summary.totalVideos, 1);
  assert.equal(summary.totals.views, 100);
});

test('Prioritas 2 preset user: simpan nama sendiri, persisten di state, bisa dihapus, bawaan tetap', () => {
  let state = buildDefaultState();
  const builtinCount = PROFILE_PRESETS.length;
  state = appReducer(state, {
    type: 'SAVE_USER_PROFILE_PRESET',
    preset: { id: 'preset-saya', name: 'Drama saya', profile: dramaProfile },
  });
  assert.equal(state.userProfilePresets.length, 1);
  assert.equal(state.userProfilePresets[0].name, 'Drama saya');
  assert.equal(PROFILE_PRESETS.length, builtinCount);

  state = appReducer(state, {
    type: 'DELETE_USER_PROFILE_PRESET',
    id: 'preset-saya',
  });
  assert.equal(state.userProfilePresets.length, 0);
  assert.equal(PROFILE_PRESETS.length, builtinCount);
});

test('Prioritas 2 ekspor/impor: multi-profil + preset user ikut, impor lama tetap terbaca', () => {
  let state = stateWithTwoProfiles();
  state = appReducer(state, {
    type: 'SAVE_USER_PROFILE_PRESET',
    preset: { id: 'preset-saya', name: 'Drama saya', profile: dramaProfile },
  });
  const exported = exportAll(extractPersistedSnapshot(state));
  assert.equal(exported.channelProfiles?.length, 2);
  assert.equal(exported.activeChannelProfileId, 'profile-sains');
  assert.equal(exported.userProfilePresets?.length, 1);
  assert.equal(exported.profile.niche, 'Sains dan fakta unik');

  const imported = importAll(JSON.stringify(exported));
  assert.equal(imported.ok, true);
  if (imported.ok) {
    const restored = appReducer(buildDefaultState(), {
      type: 'IMPORT_ALL',
      file: imported.file,
    });
    assert.equal(restored.channelProfiles.length, 2);
    assert.equal(restored.activeChannelProfileId, 'profile-sains');
    assert.equal(restored.userProfilePresets.length, 1);
  }

  // File lama: tanpa channelProfiles/preset -> profil pertama.
  const legacy = { ...exported } as Record<string, unknown>;
  delete legacy.channelProfiles;
  delete legacy.activeChannelProfileId;
  delete legacy.userProfilePresets;
  const legacyImported = importAll(JSON.stringify(legacy));
  assert.equal(legacyImported.ok, true);
  if (legacyImported.ok) {
    const restored = appReducer(buildDefaultState(), {
      type: 'IMPORT_ALL',
      file: legacyImported.file,
    });
    assert.equal(restored.channelProfiles.length, 1);
    assert.equal(restored.activeChannelProfileId, FIRST_CHANNEL_PROFILE_ID);
    assert.equal(restored.profile.niche, 'Sains dan fakta unik');
    assert.equal(restored.userProfilePresets.length, 0);
  }
});

const researchResult: ResearchResult = {
  nicheMap: 'Peta niche.',
  contentPillars: [
    { name: 'A', description: 'Pilar A' },
    { name: 'B', description: 'Pilar B' },
    { name: 'C', description: 'Pilar C' },
  ],
  series: [
    { name: 'Seri A', format: '45 detik', platform: 'youtube_shorts' },
    { name: 'Seri B', format: '45 detik', platform: 'youtube_shorts' },
  ],
  ideas: Array.from({ length: 5 }, (_, i) => ({
    title: `Ide ${i + 1}`,
    reason: 'Alasan',
    score: 80,
    originalAngle: 'Sudut',
    evidence: 'Bukti',
  })),
  calendar: [
    { day: 'Senin', topic: 'A', platform: 'youtube_shorts' },
    { day: 'Rabu', topic: 'B', platform: 'youtube_shorts' },
    { day: 'Jumat', topic: 'C', platform: 'youtube_shorts' },
  ],
};

test('Prioritas 2 cache: riset/draft profil lain tidak bocor, cache lama hanya profil pertama', () => {
  const dramaLabel: ProfileLabel = {
    profileId: FIRST_CHANNEL_PROFILE_ID,
    profileName: 'Drama',
    niche: 'Drama percintaan',
  };
  const sainsLabel: ProfileLabel = {
    profileId: 'profile-sains',
    profileName: 'Sains',
    niche: 'Sains dan fakta unik',
  };
  const entry = buildResearchCacheEntry({
    profile: dramaProfile,
    targetPlatform: 'youtube_shorts',
    result: researchResult,
    sourceTopic: 'Episode 1',
    profileLabel: dramaLabel,
  });
  assert.equal(
    validateResearchCache(entry, dramaProfile, 'youtube_shorts', dramaLabel, FIRST_CHANNEL_PROFILE_ID).valid,
    true
  );
  // Profil sama isi/niche pun tidak boleh memakai cache profil lain.
  assert.equal(
    validateResearchCache(entry, dramaProfile, 'youtube_shorts', sainsLabel, FIRST_CHANNEL_PROFILE_ID).valid,
    false
  );

  const legacy = buildResearchCacheEntry({
    profile: dramaProfile,
    targetPlatform: 'youtube_shorts',
    result: researchResult,
    sourceTopic: 'Episode lama',
  });
  assert.equal(
    validateResearchCache(legacy, dramaProfile, 'youtube_shorts', dramaLabel, FIRST_CHANNEL_PROFILE_ID).valid,
    true
  );
  assert.equal(
    validateResearchCache(legacy, dramaProfile, 'youtube_shorts', sainsLabel, FIRST_CHANNEL_PROFILE_ID).valid,
    false
  );

  const base = { topic: 'Topik sama', platform: 'youtube_shorts' as const, profile: dramaProfile };
  assert.notEqual(
    computeDraftContextFingerprint({ ...base, profileLabel: dramaLabel }),
    computeDraftContextFingerprint({ ...base, profileLabel: sainsLabel })
  );
});

test('Status profil satu suara: activeProfileStatus ikut workspace aktif, bukan cerminan lama', () => {
  const state = stateWithTwoProfiles();
  assert.equal(state.activeChannelProfileId, 'profile-sains');
  // Cerminan atas sengaja dibuat lama (niche drama) padahal workspace aktif sains.
  const staleMirror: AppState = {
    ...state,
    profile: structuredClone(dramaProfile),
    profileConfigured: true,
  };
  const status = activeProfileStatus(staleMirror);
  assert.equal(status.nicheLabel, 'Sains dan fakta unik');
  assert.equal(status.profile.niche, 'Sains dan fakta unik');
  assert.equal(status.configured, true);
  assert.equal(status.profileName, 'Sains');
});

test('Status profil satu suara: workspace aktif belum disimpan -> configured false', () => {
  let state = buildDefaultState();
  state = appReducer(state, { type: 'SET_PROFILE', profile: dramaProfile });
  state = appReducer(state, {
    type: 'ADD_CHANNEL_PROFILE',
    workspace: {
      id: 'profile-sains',
      name: 'Sains',
      profile: sainsProfile,
      configured: false,
    },
  });
  const status = activeProfileStatus(state);
  assert.equal(status.configured, false);
  assert.equal(status.nicheLabel, 'Sains dan fakta unik');
});

test('Hash tab: screenFromHash/hashForScreen bolak-balik semua tab, hash asing diabaikan', () => {
  assert.equal(screenFromHash('#/tab/studio'), 'studio');
  assert.equal(screenFromHash('#/tab/models'), 'models');
  assert.equal(screenFromHash('#/tab/ngawur'), null);
  assert.equal(screenFromHash('#main'), null);
  assert.equal(screenFromHash(''), null);
  assert.equal(screenFromHash(null), null);
  assert.equal(hashForScreen('analytics'), '#/tab/analytics');
  for (const id of SCREEN_IDS) {
    assert.equal(screenFromHash(hashForScreen(id)), id);
  }
  assert.equal(SCREEN_IDS.length, 11);
});
