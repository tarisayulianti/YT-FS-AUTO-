# Faceless Studio

Aplikasi web multi-agent berbahasa Indonesia untuk merancang paket konten faceless per video pada YouTube (long-form dan Shorts) serta TikTok.

## Arsitektur 3 Lapisan

- `shared/` — Kontrak data Zod, konstanta, registry 8 agent, skema input/output, dan kontrak API.
- `server/` — Server Node.js + Express stateless: validasi, rate limiter, penghitung panggilan harian, PromptBuilder (dengan pembungkus anti prompt-injection), StyleAnalyzer, dan adapter provider (`mock`, `gemini`, `openrouter`, `nous`, `apinex`, `custom`).
- `src/` — Aplikasi React SPA: state global, persistensi `localStorage` tahan-korup (+ fallback in-memory & ekspor/impor JSON), ErrorBoundary, pipeline deterministik dengan dukungan pembatalan (`AbortController`), ekstraksi frame & metrik visual lokal, serta antarmuka 8 halaman + 10 renderer.

## Variabel Lingkungan (Server-Side)

Semua kunci API dan rahasia disimpan di sisi server (`.env` atau panel Secrets), **tidak pernah** dikirim ke browser atau dibundel ke client:

| Nama | Fungsi | Nilai Awal |
| --- | --- | --- |
| `PORT` | Port HTTP server Express | `3000` |
| `HOST` | Alamat bind HTTP server (`127.0.0.1` lokal; `0.0.0.0` untuk container/Cloud Run hanya di balik gateway privat) | `127.0.0.1` |
| `TRUST_PROXY` | Pengaturan `trust proxy` Express (`false`, atau jumlah hop numerik seperti `1` di Cloud Run; hindari `true` pada jaringan terbuka) | `false` |
| `APP_ACCESS_CODE` | Kode akses tunggal untuk mengunci seluruh halaman UI dan endpoint `/api/*` (wajib saat `HOST` non-loopback; server gagal start jika kosong) | Kosong (terbuka + warning pada loopback) |
| `GEMINI_API_KEY` | Kunci Google Gemini API (`@google/genai`) | Disiapkan server |
| `GEMINI_MODEL_ALLOWLIST` | Daftar ID model Gemini yang diizinkan (dipisah koma; saat `HOST` non-loopback dan kosong, otomatis dibatasi hanya ke model default `gemini-4-hydrogen`) | Kosong (`gemini-4-hydrogen` saat non-loopback) |
| `OPENROUTER_API_KEY` | Kunci opsional OpenRouter API | Kosong (Nonaktif) |
| `OPENROUTER_MODEL_ALLOWLIST` | Daftar ID model OpenRouter yang diizinkan (dipisah koma; saat `HOST` non-loopback dan kosong, otomatis mengizinkan model default, fallback gratis, pola `:free`, serta model gratis katalog; isi eksplisit menimpa aturan bawaan) | Kosong |
| `NOUS_API_KEY` | Kunci opsional Nous Portal (opsional selain login OAuth di UI) | Kosong (Nonaktif) |
| `NOUS_MODEL_ALLOWLIST` | Daftar ID model Nous Portal yang diizinkan (dipisah koma; saat `HOST` non-loopback dan kosong, otomatis mengizinkan model default, fallback gratis, pola `:free`, serta model gratis katalog; isi eksplisit menimpa aturan bawaan) | Kosong |
| `NOUS_OAUTH_CLIENT_ID` | Client ID OAuth Device Flow untuk Nous Portal | `hermes-cli` |
| `ENABLE_NOUS_OAUTH` | Izinkan rute `/api/oauth/nous/*` dan katalog `/api/providers/nous/models` saat `HOST` non-loopback (`true`/`false`; otomatis aktif jika loopback) | `false` |
| `APINEX_API_KEY` | Kunci opsional APInex (`https://apinex.bond`, format `sk-apx...`) untuk model gratis/berbayar & Web Search | Kosong (Nonaktif) |
| `APINEX_MODEL_ALLOWLIST` | Daftar ID model APInex yang diizinkan (dipisah koma; saat `HOST` non-loopback dan kosong, otomatis mengizinkan model default, fallback gratis, pola `free/*`, serta model gratis katalog; isi eksplisit menimpa aturan bawaan) | Kosong |
| `CUSTOM_API_KEY` | Kunci API opsional provider kustom OpenAI-compatible | Kosong (Nonaktif) |
| `RATE_LIMIT_PER_MIN` | Batas request API umum per menit per IP | `20` |
| `STRICT_RATE_LIMIT_PER_MIN` | Batas ketat per menit per IP untuk rute tes provider, tes agent, daftar model, dan OAuth Nous | `6` |
| `DAILY_CALL_CAP` | Batas panggilan model harian (best-effort di memori server) | `300` |
| `DAILY_TOKEN_CAP` | Batas estimasi token harian (best-effort di memori server) | `2000000` |
| `SERVER_MAX_TOKENS_CAP` | Plafon keras `maxTokens` per panggilan agent di server | `16384` |
| `BODY_LIMIT_MB` | Batas ukuran body JSON request (MB) | `10` |
| `AUTO_FREE_FALLBACK` | Beralih otomatis sekali ke model gratis bawaan provider ketika APInex, OpenRouter, atau Nous Portal mengembalikan HTTP 402 (`true`/`false`) | `true` |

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
  -e HOST="0.0.0.0" \
  -e APP_ACCESS_CODE="ganti-dengan-kode-akses-kuat" \
  -e GEMINI_API_KEY="..." \
  -e GEMINI_MODEL_ALLOWLIST="gemini-4-hydrogen" \
  -e TRUST_PROXY="1" \
  faceless-studio
```

Peringatan keamanan & deployment:
- Secara bawaan server mengikat ke `127.0.0.1` agar tidak terbuka ke LAN/internet secara tidak sengaja. Aplikasi kini mendukung gerbang akses kode tunggal `APP_ACCESS_CODE`:
  - **Fail-closed saat non-loopback**: apabila `HOST` non-loopback (`0.0.0.0`, Docker/Cloud Run/VPS) dan `APP_ACCESS_CODE` tidak diset, server **menolak untuk start**. Untuk pemakaian pribadi / tim internal, atur `APP_ACCESS_CODE` yang kuat (dan tetap disarankan melewati HTTPS/gateway/IAP/VPN di depan container).
  - **Mode loopback lokal**: apabila `HOST` loopback (`127.0.0.1`/`localhost`/`::1`) dan `APP_ACCESS_CODE` belum diset, server berjalan tanpa gerbang akses sambil mencatat peringatan keamanan keras di log startup.
  - **Sesi & proteksi brute-force**: verifikasi `POST /api/access/verify` memakai perbandingan timing-safe, membuat token sesi acak (`crypto.randomUUID()`) berdurasi 24 jam di memori proses (dikirim via cookie `httpOnly` + JSON body untuk header `Authorization: Bearer`), dan mengunci IP selama 15 menit (`HTTP 429`) setelah `5` kali percobaan kode salah (`AUTH_FAIL_LIMIT=5`). Seluruh endpoint `/api/*` selain `/api/healthz` dan `/api/access/*` mengembalikan `401` JSON bila sesi tidak valid.
- Saat `HOST` non-loopback, endpoint `/api/oauth/nous/*` dan katalog `/api/providers/nous/models` otomatis dinonaktifkan (404) kecuali `ENABLE_NOUS_OAUTH=true`, dan allowlist kosong otomatis membatasi tiap provider ke model default, fallback gratis, model pola gratis (`free/*` atau `:free`), serta model gratis katalog; allowlist eksplisit melalui variabel lingkungan (`GEMINI_MODEL_ALLOWLIST`, `OPENROUTER_MODEL_ALLOWLIST`, `NOUS_MODEL_ALLOWLIST`, `APINEX_MODEL_ALLOWLIST`) menggantikan seluruh aturan bawaan tersebut. Kebijakan efektif server (`modelPolicy`) dikirim via `/api/providers/status` sehingga UI menampilkan peringatan, memfilter rekomendasi Auto-Konfigurasi, dan memblokir pengiriman model yang akan ditolak server sebelum request dijalankan.
- Pada Google Cloud Run atau di belakang satu reverse proxy HTTPS tepercaya, set `TRUST_PROXY=1` (angka hop spesifik, bukan `true`) agar `rateLimiter`, `strictRateLimiter` (`STRICT_RATE_LIMIT_PER_MIN`, default `6`/menit/IP), dan penguncian kegagalan login membaca IP klien asli dari `X-Forwarded-For`. Tanpa reverse proxy, biarkan `TRUST_PROXY=false`.
- Health check produksi tersedia di `GET /api/healthz` (`{ "ok": true }`).

## Catatan, Privasi & Asumsi Implementasi

1. **Privasi & Pengiriman Data Pihak Ketiga**: Kunci API (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `NOUS_API_KEY`, `APINEX_API_KEY`, `CUSTOM_API_KEY`), `APP_ACCESS_CODE`, dan token OAuth disimpan hanya di server dan tidak pernah dicatat ke log atau dikirim ke klien. Profil channel, pengaturan model, suntingan pengetahuan, dan hingga 30 riwayat run disimpan di browser (`localStorage`). Video mentah tetap di browser; **namun** prompt, input topik, ringkasan teks, frame gambar ringkas (JPEG ≤ 768 px), dan kueri pencarian web dikirimkan ke provider AI pihak ketiga yang Anda pilih (Google Gemini, OpenRouter, Nous Portal, **APInex** yang berstatus gateway pihak ketiga belum terverifikasi kebijakan retensinya, atau endpoint Kustom). Gunakan mode `Mock` untuk pengujian tanpa mengirim data ke pihak ketiga.
2. **Penghitung & Sesi Memori Server**: Sesi login `APP_ACCESS_CODE` (TTL 24 jam), pelacak percobaan login salah per IP, rate limiter, token OAuth Nous global sementara, dan penghitung batas harian (`DAILY_CALL_CAP` & `DAILY_TOKEN_CAP`) disimpan di memori proses server (*best-effort*) dan reset saat server restart. Ini bukan pengganti *billing cap* di akun provider.
3. **Deteksi Cut Lokal (`src/style/localMetrics.ts`)**: Menggunakan heuristik deterministik berbasis Mean Absolute Difference (MAD) piksel RGB pada thumbnail `64x36` setiap `0,25` detik (ambang adaptif `meanDiff + 2.0 * stdDev`, minimal `0.12`, jarak antar-cut minimal `0,5` detik). Hasilnya bersifat **perkiraan** dan hanya menjadi acuan bagi model.
4. **Bobot Referensi Gaya Default**: Jika bobot manual belum diatur pengguna, profil referensi digabung dengan bobot relatif seimbang (*equal weights*) sebagai nilai awal netral.
5. **Kepatuhan, Skor Ide, & Sumber Grounding**: Penilaian Kepatuhan dan skor ide `0–100` bersifat **perkiraan heuristik**, bukan jaminan lolos kebijakan platform. Panel Kepatuhan menampilkan label `Tidak ada temuan (heuristik)` untuk status `pass` beserta chip bukti (`Pencarian web: aktif/tidak aktif`, `Sumber grounding: N`, `Blok pengetahuan usang: M`, dan `Diperbaiki tanpa data pencarian` bila ada); bila verdict `pass` tidak didukung pencarian web, sumber grounding, atau terdapat blok usang, ikon serta badge tampil kuning disertai peringatan eksplisit. Tautan sumber pencarian disanitasi (`http:`/`https:`, dedupe, maks 20) langsung dari metadata grounding server (`AgentResult.sources`), bukan dari teks karangan model, dan dapat menyertakan URL pengalihan (redirect) milik provider.
6. **Provider OpenRouter, Nous Portal, APInex, & Kustom**: OpenRouter, Nous Portal, dan APInex mendukung katalog model gratis dinamis; provider Kustom tetap nonaktif hingga URL tepercaya ditambahkan ke `BASE_URL_ALLOWLIST` pada `server/config.ts`. Tes koneksi APInex memverifikasi kunci melalui `/v1/models` namun tidak memeriksa saldo USD.
7. **Auto-Fallback Model Gratis (HTTP 402)**: Bila model berbayar pada **APInex**, **OpenRouter**, atau **Nous Portal** mengembalikan HTTP 402 (*Insufficient Balance*) dan `AUTO_FREE_FALLBACK=true` (bawaan), server memetakannya ke `insufficient_balance` dan mencoba model gratis bawaan provider (`free/gemini-4-hydrogen` untuk APInex, `nvidia/nemotron-3-ultra-550b-a55b:free` untuk OpenRouter, `qwen/qwen4-max:free` untuk Nous Portal) satu kali; bila model gratis tetap gagal 402 atau mengalami error auth/400/404, eksekusi berhenti bersih. Pemilihan internal 402 ini **tidak** divalidasi ulang terhadap `*_MODEL_ALLOWLIST` eksplisit (matikan `AUTO_FREE_FALLBACK=false` jika ingin menguncinya ketat). Peristiwa fallback dicatat dalam JSON log terstruktur stdout server dan dikembalikan ke UI (`fallbackUsed`, `requestedModel`).
8. **Ekspor Mentah Pemulihan Darurat & Cadangan Korup**: Jika `Ekspor JSON` gagal validasi skema (misalnya karena data lokal lama/rusak), tombol `Ekspor mentah (hanya pemulihan darurat)` menghasilkan file bertanda `recoveryExport: true`. Saat diimpor kembali, hanya bagian/entri yang valid yang dipulihkan (`IMPORT_RECOVERY`) sementara bagian yang dilewati tetap memakai nilai state saat ini. Cadangan korup otomatis di `localStorage` juga dibatasi ≤ 2 MB per bagian rusak.
9. **Label Riwayat Run (`HistoryPanel`)**: Setiap entri di panel riwayat (`maks HISTORY_MAX = 30`) menampilkan badge ringkas otomatis apabila langkahnya menggunakan mode `MOCK`, berjalan `Tanpa pencarian`, memicu `Fallback model`, atau `Diperbaiki tanpa data pencarian`.
10. **Lampiran Pribadi (`docs/attachments/`)**: Direktori `docs/attachments/` hanya berisi lampiran pribadi lokal dan dikecualikan dari pelacakan Git maupun image Docker melalui `.gitignore` dan `.dockerignore`.
