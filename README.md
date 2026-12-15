# Faceless Studio

Aplikasi web multi-agent berbahasa Indonesia untuk merancang paket konten faceless per video pada YouTube (long-form dan Shorts) serta TikTok.

## Arsitektur 3 Lapisan

- `shared/` — Kontrak data Zod, konstanta, registry 8 agent, skema input/output, dan kontrak API.
- `server/` — Server Node.js + Express stateless: validasi, rate limiter, penghitung panggilan harian, PromptBuilder (dengan pembungkus anti prompt-injection), StyleAnalyzer, dan adapter provider (`mock`, `gemini`, `openrouter`, `nous`, `custom`).
- `src/` — Aplikasi React SPA: state global, persistensi `localStorage` tahan-korup (+ fallback in-memory & ekspor/impor JSON), ErrorBoundary, pipeline deterministik dengan dukungan pembatalan (`AbortController`), ekstraksi frame & metrik visual lokal, serta antarmuka 8 halaman + 10 renderer.

## Variabel Lingkungan (Server-Side)

Semua kunci API dan rahasia disimpan di sisi server (`.env` atau panel Secrets), **tidak pernah** dikirim ke browser atau dibundel ke client:

| Nama | Fungsi | Nilai Awal |
| --- | --- | --- |
| `PORT` | Port HTTP server Express | `3000` |
| `HOST` | Alamat bind HTTP server (`127.0.0.1` lokal; `0.0.0.0` untuk container/Cloud Run hanya di balik gateway privat) | `127.0.0.1` |
| `API_ACCESS_TOKEN` | Token akses API (minimal 16 karakter). Bila diisi, semua `/api/*` (kecuali `/api/healthz`) wajib header `Authorization: Bearer <token>`; UI akan meminta token sekali lalu menyimpannya di browser. **Wajib** bila `HOST` bukan loopback | Kosong |
| `DATA_DIR` | Folder data persisten server: profil, kunci API, state aplikasi, aset media, backup (lihat bagian *Penyimpanan Persisten*) | `~/.faceless-studio` |
| `BACKUP_KEEP` | Jumlah backup terbaru yang disimpan | `7` |
| `ALLOWED_HOSTS` | Host tambahan (dipisah koma) yang diizinkan saat mode lokal tanpa token, mis. domain tunnel Anda. Host selain localhost/127.0.0.1/[::1] ditolak (anti DNS-rebinding) | Kosong |
| `ALLOWED_ORIGINS` | Origin tambahan (dipisah koma) yang diizinkan saat mode tanpa token. Origin lintas-situs lain ditolak | Kosong |
| `ALLOW_UNAUTHENTICATED_NETWORK` | `true` = izinkan `HOST` non-loopback TANPA token (hanya bila akses sudah dibatasi gateway/VPN tepercaya). Tanpa ini dan tanpa token, server menolak start | `false` |
| `TRUST_PROXY` | Pengaturan `trust proxy` Express (`false`, atau jumlah hop numerik seperti `1` di Cloud Run; hindari `true` pada jaringan terbuka) | `false` |
| `GEMINI_API_KEY` | Kunci Google Gemini API (`@google/genai`) | Disiapkan server |
| `GEMINI_MODEL_ALLOWLIST` | Daftar ID model Gemini yang diizinkan (dipisah koma; saat `HOST` non-loopback dan kosong, otomatis dibatasi hanya ke model default `gemini-4-hydrogen`) | Kosong (`gemini-4-hydrogen` saat non-loopback) |
| `OPENROUTER_API_KEY` | Kunci opsional OpenRouter API | Kosong (Nonaktif) |
| `OPENROUTER_BASE_URL` | URL dasar OpenRouter; hanya `https://openrouter.ai/api/v1`, `http://127.0.0.1:8787/v1`, atau `http://localhost:8787/v1` | `https://openrouter.ai/api/v1` |
| `OPENROUTER_MODEL_ALLOWLIST` | Daftar ID model OpenRouter yang diizinkan (dipisah koma; saat `HOST` non-loopback dan kosong, otomatis mengizinkan model default, fallback gratis, pola `:free`, serta model gratis katalog; isi eksplisit menimpa aturan bawaan) | Kosong |
| `NOUS_API_KEY` | Kunci opsional Nous Portal (opsional selain login OAuth di UI) | Kosong (Nonaktif) |
| `NOUS_MODEL_ALLOWLIST` | Daftar ID model Nous Portal yang diizinkan (dipisah koma; saat `HOST` non-loopback dan kosong, otomatis mengizinkan model default, fallback gratis, pola `:free`, serta model gratis katalog; isi eksplisit menimpa aturan bawaan) | Kosong |
| `NOUS_OAUTH_CLIENT_ID` | Client ID OAuth Device Flow untuk Nous Portal | `hermes-cli` |
| `ENABLE_NOUS_OAUTH` | Izinkan rute `/api/oauth/nous/*` dan katalog `/api/providers/nous/models` saat `HOST` non-loopback (`true`/`false`; otomatis aktif jika loopback) | `false` |
| `CUSTOM_API_KEY` | Kunci API opsional Provider Kustom OpenAI-compatible | Kosong (Nonaktif) |
| `CUSTOM_BASE_URL_ALLOWLIST` | Allowlist base URL Provider Kustom milik operator (dipisah koma); base URL per agent di Pengaturan Model hanya dipakai bila persis sama dengan salah satu URL ini (fail-closed) | Kosong (Nonaktif) |
| `ELEVENLABS_API_KEY` | Kunci ElevenLabs server untuk TTS/dialog/SFX/musik; status + tes koneksi di Pengaturan Model (nilai kunci tidak ditampilkan) | Kosong (Nonaktif) |
| `RATE_LIMIT_PER_MIN` | Batas request API umum per menit per IP | `20` |
| `STRICT_RATE_LIMIT_PER_MIN` | Batas ketat per menit per IP untuk rute tes provider, tes agent, daftar model, dan OAuth Nous | `6` |
| `DAILY_CALL_CAP` | Batas panggilan model harian (best-effort di memori server) | `300` |
| `DAILY_TOKEN_CAP` | Batas estimasi token harian (best-effort di memori server) | `2000000` |
| `SERVER_MAX_TOKENS_CAP` | Plafon keras `maxTokens` per panggilan agent di server | `16384` |
| `BODY_LIMIT_MB` | Batas ukuran body JSON request (MB) | `10` |
| `AUTO_FREE_FALLBACK` | Beralih otomatis sekali ke model fallback gratis pilihan user di Pengaturan Model ketika provider mengembalikan HTTP 402 (`true`/`false`) | `true` |

## Menjalankan Aplikasi (Windows & Linux)

```bash
npm install
npm run dev      # Menjalankan Express + Vite dev middleware pada port 3000
npm run lint     # Memeriksa typecheck TypeScript strict
npm test         # Menjalankan suite unit test node:test
npm run build    # Membangun bundel produksi ke dist/
npm start        # Menjalankan server produksi (tsx server.ts --prod)
```

## Menjalankan via Docker / Cloud Run

```bash
docker build -t faceless-studio .
docker run -p 3000:3000 \
  -v faceless-data:/data \
  -e HOST="0.0.0.0" \
  -e API_ACCESS_TOKEN="isi-token-acak-minimal-16-karakter" \
  -e GEMINI_API_KEY="..." \
  -e GEMINI_MODEL_ALLOWLIST="gemini-4-hydrogen" \
  -e TRUST_PROXY="1" \
  faceless-studio
```

Peringatan keamanan & deployment:
- Autentikasi: setel `API_ACCESS_TOKEN` (minimal 16 karakter) untuk semua deployment yang bisa dijangkau dari jaringan. Dengan `HOST` non-loopback (mis. `0.0.0.0` di Docker) dan tanpa token, server **menolak start** kecuali `ALLOW_UNAUTHENTICATED_NETWORK=true` (hanya di balik gateway/VPN tepercaya). Pada mode lokal (`127.0.0.1`) tanpa token, server memeriksa header `Host` dan `Origin` (menutup DNS-rebinding dan permintaan lintas-situs); untuk tunnel/domain sendiri tambahkan ke `ALLOWED_HOSTS`. Token tidak menggantikan HTTPS: tetap pakai reverse proxy HTTPS. Batas harian/rate limit masih berbasis memori dan reset saat restart.
- Runtime: Node.js 22 atau 24 (Node 20 sudah end-of-life sejak 30 April 2026).
- Saat `HOST` non-loopback, endpoint `/api/oauth/nous/*` dan katalog `/api/providers/nous/models` otomatis dinonaktifkan (404) kecuali `ENABLE_NOUS_OAUTH=true`, dan model berbayar pilihan user di tab Pengaturan Model tidak ditolak hanya karena allowlist env kosong; allowlist eksplisit melalui variabel lingkungan (`GEMINI_MODEL_ALLOWLIST`, `OPENROUTER_MODEL_ALLOWLIST`, `NOUS_MODEL_ALLOWLIST`), bila diisi operator, tetap mengikat. Perlindungan biaya saat allowlist kosong adalah plafon server: `SERVER_MAX_TOKENS_CAP`, `DAILY_CALL_CAP`, `DAILY_TOKEN_CAP`, dan rate limit. Kebijakan efektif server (`modelPolicy`) dikirim via `/api/providers/status` sehingga UI menampilkan peringatan, memfilter rekomendasi Auto-Konfigurasi, dan memblokir pengiriman model yang akan ditolak server sebelum request dijalankan.
- Pada Google Cloud Run atau di belakang satu reverse proxy HTTPS tepercaya, set `TRUST_PROXY=1` (angka hop spesifik, bukan `true`) agar `rateLimiter` dan `strictRateLimiter` (`STRICT_RATE_LIMIT_PER_MIN`, default `6`/menit/IP) membaca IP klien asli dari `X-Forwarded-For`. Tanpa reverse proxy, biarkan `TRUST_PROXY=false`.
- Health check produksi tersedia di `GET /api/healthz` (`{ "ok": true }`).

## Penyimpanan Persisten (tahan restart server/VM dan ganti alamat tunnel)

Semua data pekerjaan disimpan di folder data server (`DATA_DIR`, default `~/.faceless-studio`; di Docker `/data` — pasang sebagai volume). Browser hanya memegang **cache**; server adalah sumber utama, jadi PC dan HP yang membuka server yang sama melihat data yang sama.

```
<DATA_DIR>/
  profiles.json         profil channel + preset (sudah ada sebelumnya)
  provider-keys.json    KUNCI API provider — mode 600, tidak pernah dikirim ke browser, TIDAK masuk backup
  kv/<kunci>.json       state aplikasi, aktor, timeline EDL, cache riset, dll (cermin localStorage)
  assets/<id>.bin|json  foto aktor, keyframe, media rakitan (cermin IndexedDB)
  backups/<id>/         snapshot (kv + aset + profil), rotasi BACKUP_KEEP terbaru
```

- **Migrasi data browser lama:** saat aplikasi dibuka, bila server belum punya sebuah dokumen dan browser punya, browser mengunggahnya sekali; aset IndexedDB yang belum ada di server juga diunggah di latar belakang. Bila server sudah punya data, **server menang**; isi lokal yang berbeda disimpan dulu di `localStorage` kunci `fs.replacedLocal.<kunci>` supaya tidak hilang diam-diam.
- **Server mati saat aplikasi dibuka:** aplikasi jalan dari cache browser dan **tidak** menulis ke server sampai halaman dimuat ulang (mencegah cache usang menimpa data server).
- **Dua perangkat sekaligus:** penulisan terakhir yang menang (tanpa penggabungan). Hindari mengedit di dua perangkat bersamaan; backup menjadi jaring pengaman.
- **Backup/pulihkan:** backup otomatis dibuat saat server start dan tiap 6 jam bila backup terakhir lebih dari 24 jam. Manual (tambahkan `-H "Authorization: Bearer $API_ACCESS_TOKEN"` bila token aktif):

```bash
curl -X POST   http://127.0.0.1:3000/api/storage/backups                 # buat backup
curl           http://127.0.0.1:3000/api/storage/backups                 # daftar
curl -X POST   http://127.0.0.1:3000/api/storage/backups/<id>/restore    # pulihkan (keadaan sekarang disimpan dulu sebagai "prapulih-...")
curl           http://127.0.0.1:3000/api/storage/status                  # jumlah data & backup
```

- **Keamanan kunci API:** `provider-keys.json` mode 600 di folder mode 700, tidak ikut backup/ekspor, tidak dikembalikan lewat API mana pun. Backup berisi data pekerjaan (riwayat, foto aktor) — lindungi folder `DATA_DIR` setara dengan datanya; cadangkan `provider-keys.json` terpisah bila perlu. Semua rute `/api/storage/*` berada di belakang `API_ACCESS_TOKEN`/pemeriksaan Host-Origin yang sama.
- **Hapus Semua Data Lokal** kini juga menghapus salinan di server (backup tidak ikut dihapus).
- Batas: ukuran satu dokumen ikut `BODY_LIMIT_MB` (default 10 MB), satu aset maksimum 250 MB.

## Catatan, Privasi & Asumsi Implementasi

1. **Privasi & Pengiriman Data Pihak Ketiga**: Kunci API (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `NOUS_API_KEY`, `CUSTOM_API_KEY`) dan token OAuth disimpan hanya di server dan tidak pernah dicatat ke log atau dikirim ke klien. Profil channel, pengaturan model, suntingan pengetahuan, dan hingga 30 riwayat run disimpan di browser (`localStorage`). Video mentah tetap di browser; **namun** prompt, input topik, ringkasan teks, frame gambar ringkas (JPEG ≤ 768 px), dan kueri pencarian web dikirimkan ke provider AI pihak ketiga yang Anda pilih (Google Gemini, OpenRouter, Nous Portal, atau endpoint Kustom). Gunakan mode `Mock` untuk pengujian tanpa mengirim data ke pihak ketiga.
2. **Penghitung Memori Server**: Rate limiter, token OAuth Nous global sementara, dan penghitung batas harian (`DAILY_CALL_CAP` & `DAILY_TOKEN_CAP`) disimpan di memori proses server (*best-effort*) dan reset saat server restart. Ini bukan pengganti *billing cap* di akun provider.
3. **Deteksi Cut Lokal (`src/style/localMetrics.ts`)**: Menggunakan heuristik deterministik berbasis Mean Absolute Difference (MAD) piksel RGB pada thumbnail `64x36` setiap `0,25` detik (ambang adaptif `meanDiff + 2.0 * stdDev`, minimal `0.12`, jarak antar-cut minimal `0,5` detik). Hasilnya bersifat **perkiraan** dan hanya menjadi acuan bagi model.
4. **Bobot Referensi Gaya Default**: Jika bobot manual belum diatur pengguna, profil referensi digabung dengan bobot relatif seimbang (*equal weights*) sebagai nilai awal netral.
5. **Kepatuhan, Skor Ide, & Sumber Grounding**: Penilaian Kepatuhan dan skor ide `0–100` bersifat **perkiraan heuristik**, bukan jaminan lolos kebijakan platform. Panel Kepatuhan menampilkan label `Tidak ada temuan (heuristik)` untuk status `pass` beserta chip bukti (`Pencarian web: aktif/tidak aktif`, `Sumber grounding: N`, `Blok pengetahuan usang: M`, dan `Diperbaiki tanpa data pencarian` bila ada); bila verdict `pass` tidak didukung pencarian web, sumber grounding, atau terdapat blok usang, ikon serta badge tampil kuning disertai peringatan eksplisit. Tautan sumber pencarian disanitasi (`http:`/`https:`, dedupe, maks 20) langsung dari metadata grounding server (`AgentResult.sources`), bukan dari teks karangan model, dan dapat menyertakan URL pengalihan (redirect) milik provider.
6. **Provider OpenRouter, Nous Portal, & Kustom**: OpenRouter dan Nous Portal mendukung katalog model gratis dinamis; Provider Kustom diatur per agent di Pengaturan Model (base URL + model), tetapi server hanya memakainya bila URL persis ada di `CUSTOM_BASE_URL_ALLOWLIST` environment operator dan `CUSTOM_API_KEY` terisi; URL asing/berbahaya ditolak dan kunci tidak dikirim ke sana. Rencana editor productionPlan adalah rencana FFmpeg (render di Rakit Video); integrasi HyperFrames belum jalan. Ambang validasi niche (APV/retensi/kompetisi) diatur di halaman Analitik; skor kompetisi belum terhitung dari data tercatat, jadi validasi niche berstatus pending yang memblokir klaim lulus, bukan pass palsu.
7. **Auto-Fallback Model Gratis (HTTP 402)**: Bila model berbayar pada **OpenRouter** atau **Nous Portal** mengembalikan HTTP 402 (*Insufficient Balance*) dan `AUTO_FREE_FALLBACK=true` (bawaan), server memetakannya ke `insufficient_balance` dan mencoba model fallback gratis yang diisi user per agent di tab Pengaturan Model satu kali (preset mengisi saran awal yang terlihat dan bisa diubah/dikosongkan; kosong = nonaktif, model tidak diganti diam-diam); bila model fallback tetap gagal 402 atau mengalami error auth/400/404, eksekusi berhenti bersih. Model fallback ini tetap divalidasi terhadap `*_MODEL_ALLOWLIST` eksplisit sebelum dipakai. Peristiwa fallback dicatat dalam JSON log terstruktur stdout server dan dikembalikan ke UI (`fallbackUsed`, `requestedModel`).
8. **Ekspor Mentah Pemulihan Darurat & Cadangan Korup**: Jika `Ekspor JSON` gagal validasi skema (misalnya karena data lokal lama/rusak), tombol `Ekspor mentah (hanya pemulihan darurat)` menghasilkan file bertanda `recoveryExport: true`. Saat diimpor kembali, hanya bagian/entri yang valid yang dipulihkan (`IMPORT_RECOVERY`) sementara bagian yang dilewati tetap memakai nilai state saat ini. Cadangan korup otomatis di `localStorage` juga dibatasi ≤ 2 MB per bagian rusak.
9. **Label Riwayat Run (`HistoryPanel`)**: Setiap entri di panel riwayat (`maks HISTORY_MAX = 30`) menampilkan badge ringkas otomatis apabila langkahnya menggunakan mode `MOCK`, berjalan `Tanpa pencarian`, memicu `Fallback model`, atau `Diperbaiki tanpa data pencarian`.
10. **Lampiran Pribadi (`docs/attachments/`)**: Direktori `docs/attachments/` hanya berisi lampiran pribadi lokal dan dikecualikan dari pelacakan Git maupun image Docker melalui `.gitignore` dan `.dockerignore`.
