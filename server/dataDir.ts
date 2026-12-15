import os from 'node:os';
import path from 'node:path';

/**
 * Folder data persisten server. Default `~/.faceless-studio`; ganti dengan
 * env `DATA_DIR` (mis. volume Docker). Profil channel, kunci provider,
 * dokumen aplikasi, aset media, dan backup semuanya di bawah folder ini.
 */
export function dataDir(): string {
  const override = (process.env.DATA_DIR ?? '').trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), '.faceless-studio');
}
