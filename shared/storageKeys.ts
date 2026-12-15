/**
 * Kunci localStorage yang dicerminkan ke penyimpanan server (satu sumber
 * kebenaran untuk server dan browser). `fs.apiToken` SENGAJA tidak ada:
 * token akses harus tetap per-browser dan tidak boleh disimpan di server.
 */
export const KV_KEYS = [
  'faceless_studio_state_v1',
  'faceless_studio_actors_v1',
  'faceless_studio_edl_timeline_v1',
  'faceless_studio_research_cache_v1',
  'faceless_studio_selected_actors_v1',
  'faceless-studio-content-package',
  'faceless-studio-calendar-overrides',
  'faceless_music_license_evidence_v1',
] as const;
export type KvKey = (typeof KV_KEYS)[number];

export function isKvKey(key: string): key is KvKey {
  return (KV_KEYS as readonly string[]).includes(key);
}
