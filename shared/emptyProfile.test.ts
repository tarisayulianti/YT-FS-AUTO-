import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EMPTY_CHANNEL_PROFILE,
  SEED_SCIENCE_PROFILE,
  stripUntouchedSeedProfiles,
} from './channelProfiles';
import { buildDefaultState, appReducer } from '../src/state/store';
import { PROFILE_PRESETS } from '../src/config/presets';

test('install baru mulai tanpa profil, tanpa niche karangan', () => {
  const state = buildDefaultState();
  assert.equal(state.channelProfiles.length, 0);
  assert.equal(state.activeChannelProfileId, '');
  assert.equal(state.profile.niche, '');
  assert.equal(state.profileConfigured, false);
});

test('seed persis preset Edukasi santai', () => {
  assert.deepEqual(SEED_SCIENCE_PROFILE, PROFILE_PRESETS[0].profile);
});

test('migrasi menghapus profil bawaan Sains belum disimpan', () => {
  const result = stripUntouchedSeedProfiles({
    profile: structuredClone(SEED_SCIENCE_PROFILE),
    profileConfigured: false,
    channelProfiles: [{
      id: 'profile-1',
      name: 'Sains dan fakta unik',
      profile: structuredClone(SEED_SCIENCE_PROFILE),
      configured: false,
    }],
    activeChannelProfileId: 'profile-1',
  });
  assert.equal(result.removed, true);
  assert.equal(result.channelProfiles.length, 0);
  assert.deepEqual(result.profile, EMPTY_CHANNEL_PROFILE);
});

test('profil Sains yang sudah disimpan user aman', () => {
  const result = stripUntouchedSeedProfiles({
    profile: structuredClone(SEED_SCIENCE_PROFILE),
    profileConfigured: true,
    channelProfiles: [{
      id: 'profile-1',
      name: 'Sains dan fakta unik',
      profile: structuredClone(SEED_SCIENCE_PROFILE),
      configured: true,
    }],
    activeChannelProfileId: 'profile-1',
  });
  assert.equal(result.removed, false);
  assert.equal(result.channelProfiles.length, 1);
  assert.equal(result.profileConfigured, true);
});

test('profil Sains yang sudah diedit user aman', () => {
  const edited = { ...structuredClone(SEED_SCIENCE_PROFILE), tone: 'Humor ringan' };
  const result = stripUntouchedSeedProfiles({
    profile: edited,
    profileConfigured: false,
    channelProfiles: [{ id: 'profile-1', name: 'Sains dan fakta unik', profile: edited, configured: false }],
    activeChannelProfileId: 'profile-1',
  });
  assert.equal(result.removed, false);
  assert.equal(result.channelProfiles.length, 1);
});

test('simpan profil pertama dari keadaan kosong membuat workspace', () => {
  const state = appReducer(buildDefaultState(), {
    type: 'SET_PROFILE',
    profile: { ...structuredClone(SEED_SCIENCE_PROFILE), niche: 'Drama percintaan' },
  });
  assert.equal(state.channelProfiles.length, 1);
  assert.equal(state.profileConfigured, true);
  assert.equal(state.channelProfiles[0].name, 'Drama percintaan');
});
