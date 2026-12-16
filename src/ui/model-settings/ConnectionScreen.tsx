import React, { useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import type { ModelSettingsController } from './useModelSettings';

interface ProviderRow {
  id: string;
  name: string;
  connected: boolean;
  source: 'app' | 'server' | 'none' | 'mock' | 'disabled' | 'login';
  statusNote?: string;
  info: string;
}

const btn =
  'rounded border border-slate-700 px-2 py-0.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50';

/**
 * Layar 1 — Koneksi. Satu baris per provider: status + Tes/Putuskan
 * atau Hubungkan (tempel kunci, disimpan di server saja, langsung dites).
 */
export const ConnectionScreen: React.FC<{ c: ModelSettingsController }> = ({ c }) => {
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState('');

  const statusOf = (id: string) => c.statusData?.providers.find((p) => p.id === id);
  const eleven = c.statusData?.elevenLabs;

  const rows: ProviderRow[] = [
    {
      id: 'gemini',
      name: 'Gemini',
      connected: Boolean(statusOf('gemini')?.available),
      source: statusOf('gemini')?.connectionSource ?? 'none',
      info: 'model teks, gambar & suara',
    },
    {
      id: 'claude-login',
      name: 'Claude (login)',
      connected: Boolean(statusOf('claude-login')?.available),
      source: statusOf('claude-login')?.connectionSource ?? 'none',
      info: 'model teks via login langganan, tanpa API key',
      statusNote: statusOf('claude-login')?.statusNote,
    },
    {
      id: 'elevenlabs',
      name: 'ElevenLabs',
      connected: Boolean(eleven?.keyConfigured),
      source: eleven?.connectionSource ?? 'none',
      info: 'suara dialog, SFX & musik',
    },
    {
      id: 'cloudflare',
      name: 'Cloudflare',
      connected: Boolean(statusOf('cloudflare')?.available),
      source: statusOf('cloudflare')?.connectionSource ?? 'none',
      info: 'gambar kunci gratis (FLUX/Leonardo)',
    },
    {
      id: 'mock',
      name: 'Mock',
      connected: Boolean(statusOf('mock')?.available),
      source: 'mock',
      info: 'simulasi gratis, tanpa kunci',
    },
  ];

  const submitKey = async (id: string) => {
    const ok = await c.handleConnectProvider(id, keyDraft.trim());
    setKeyDraft('');
    if (ok) setConnectingId(null);
  };

  return (
    <div className="rounded-md border border-slate-800">
      {c.statusError && (
        <p role="alert" className="px-2 py-1.5 text-xs text-rose-300">
          {c.statusError}
        </p>
      )}
      <div className="divide-y divide-slate-800/60">
        {rows.map((row) => {
          const busy =
            c.connectionBusyId === row.id || c.testingProviderId === row.id;
          const msg = c.connectionMsg[row.id] || c.providerTestMsg[row.id];
          return (
            <div key={row.id} className="px-2 py-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    row.connected ? 'bg-emerald-400' : 'bg-slate-600'
                  }`}
                />
                <span className="w-24 shrink-0 text-xs font-semibold text-slate-100">
                  {row.name}
                </span>
                <span className="min-w-0 flex-1 text-[11px] text-slate-400">
                  {!c.statusData ? (
                    'memeriksa…'
                  ) : row.id === 'mock' ? (
                    <>Siap · {row.info}</>
                  ) : row.connected ? (
                    <>
                      Terhubung ✓ · {row.info}
                      {row.source === 'server' && ' · dari server'}
                      {row.source === 'app' && ' · kunci dari app'}
                    </>
                  ) : row.source === 'disabled' ? (
                    <>Diputus dari app · kunci server tidak dipakai · {row.info}</>
                  ) : row.id === 'claude-login' ? (
                    <>{row.statusNote ?? 'Belum login'} · {row.info}</>
                  ) : (
                    <>Belum terhubung · {row.info}</>
                  )}
                </span>
                {row.id === 'claude-login' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void c.handleTestConnection(row.id)}
                    className={btn}
                  >
                    {busy ? 'Mengetes…' : 'Tes'}
                  </button>
                )}
                {row.id !== 'mock' && row.id !== 'claude-login' && row.id !== 'cloudflare' && row.connected && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void c.handleTestConnection(row.id)}
                      className={btn}
                    >
                      {busy ? 'Mengetes…' : 'Tes'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void c.handleDisconnectProvider(row.id)}
                      className={btn}
                    >
                      Putuskan
                    </button>
                  </>
                )}
                {(row.id === 'mock' || row.id === 'cloudflare') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void c.handleTestConnection(row.id)}
                    className={btn}
                  >
                    {busy ? 'Mengetes…' : 'Tes'}
                  </button>
                )}
                {row.id !== 'mock' && row.source === 'disabled' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void c.handleReconnectProvider(row.id)}
                    className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    {busy ? 'Menyambungkan…' : 'Sambungkan ulang'}
                  </button>
                )}
                {row.id !== 'mock' && row.id !== 'claude-login' && row.id !== 'cloudflare' && !row.connected && connectingId !== row.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setConnectingId(row.id);
                      setKeyDraft('');
                    }}
                    className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/20"
                  >
                    {row.source === 'disabled' ? 'Hubungkan kunci baru' : 'Hubungkan'}
                  </button>
                )}
              </div>

              {connectingId === row.id && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-3.5">
                  <input
                    type="password"
                    aria-label={`Kunci API ${row.name}`}
                    autoComplete="off"
                    value={keyDraft}
                    onChange={(e) => setKeyDraft(e.target.value)}
                    placeholder={`Tempel kunci API ${row.name} di sini`}
                    className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={busy || keyDraft.trim().length < 8}
                    onClick={() => void submitKey(row.id)}
                    className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    {busy ? 'Menyimpan & mengetes…' : 'Simpan & Tes'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConnectingId(null);
                      setKeyDraft('');
                    }}
                    className={btn}
                  >
                    Batal
                  </button>
                  <p className="w-full text-[11px] text-slate-500">
                    Kunci disimpan di server saja, tidak ditampilkan lagi, dan langsung
                    dites. Gagal tes = kunci tidak disimpan.
                  </p>
                </div>
              )}

              {msg && (
                <p
                  role="status"
                  className={`mt-1 pl-3.5 text-[11px] ${
                    /gagal|tidak bisa|belum/i.test(msg) && !/berhasil/i.test(msg)
                      ? 'text-rose-300'
                      : 'text-slate-400'
                  }`}
                >
                  {msg}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 px-2 py-1.5 text-[11px] text-slate-500">
        <span>
          Koneksi “dari server” bisa diputus dari app: kunci server tidak dihapus,
          hanya tidak dipakai sampai disambungkan ulang.
        </span>
        {c.statusData && (
          <span>
            Panggilan hari ini: {c.statusData.dailyCallsUsed}/{c.statusData.dailyCallCap}
          </span>
        )}
        <button
          type="button"
          disabled={c.loadingStatus}
          onClick={() => void c.fetchStatus(true)}
          className={`${btn} ml-auto inline-flex items-center gap-1`}
        >
          {c.loadingStatus ? (
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
          )}
          Segarkan
        </button>
      </div>
    </div>
  );
};
