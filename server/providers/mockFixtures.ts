import {
  AI_DISCLOSURE_PLANNED_TEXT,
  analystDataSufficiency,
  expectedAnalystMainProblem,
  orchestratorReadinessBlockers,
  parseAnalystMetrics,
  type AnalystGateFacts,
  type OrchestratorGateFacts,
  type SchemaId,
  type StyleAnalystGateFacts,
  type StyleAnalystOutput,
} from '../../shared/agentSchemas';
import { buildHouseThresholdsBrief } from '../../shared/nicheValidationConfig';

export const FIXTURES: Record<SchemaId, unknown> = {
  orchestrator: {
    finalSummary:
      '[SIMULASI MOCK] Topik cara kerja sistem: hook "[SIMULASI MOCK] Pernah sadar kenapa detail kecil ini bekerja?" dan judul utama "[SIMULASI MOCK] Cara Kerja Sistem di Balik Kebiasaan Sehari-hari" dinilai dari paket simulasi ini. Paket belum siap; langkah berikutnya perbaiki penghambat simulasi dan tinjau manual sebelum render.',
    consistencyNotes: [
      '[SIMULASI MOCK] Naskah hook detail kecil ini bekerja selaras section Hook dan Konteks soal mekanisme aturan teknis.',
      '[SIMULASI MOCK] Visual close-up objek sehari-hari dan diagram filter masukan mengikuti section naskah simulasi.',
      '[SIMULASI MOCK] Packaging judul cara kerja sistem dan thumbnail cara kerja asli selaras hook detail kecil.',
    ],
    decision: 'blocked',
    blockers: ['[SIMULASI MOCK] Hasil simulasi; wajib ditinjau manual sebelum publikasi.'],
    userChecklist: {
      readyToRender: false,
      readyForManualUpload: false,
      reason:
        '[SIMULASI MOCK] Belum siap render atau upload manual karena hasil simulasi wajib ditinjau manual sebelum publikasi.',
    },
  },
  researcher: {
    contentMode: 'faceless',
    nicheMap: {
      summary:
        '[SIMULASI MOCK] Peta topik contoh simulasi: penjelasan konsep kompleks secara visual dan ringkas untuk penonton pemula hingga menengah tanpa klaim hasil instan.',
      saturatedAngles: [
        '[SIMULASI MOCK] Format daftar fakta acak tanpa mekanisme yang dijelaskan tuntas.',
      ],
      contentGaps: [
        {
          gap: '[SIMULASI MOCK] Penjelasan mekanisme benda sehari-hari dengan diagram sederhana.',
          evidenceBasis:
            '[SIMULASI MOCK] Bukti belum cukup: ini simulasi, bukan hasil pencarian atau data tren nyata.',
        },
        {
          gap: '[SIMULASI MOCK] Perbandingan mitos populer dengan cara kerja aslinya secara visual.',
          evidenceBasis:
            '[SIMULASI MOCK] Bukti belum cukup: ini simulasi, bukan hasil pencarian atau data tren nyata.',
        },
      ],
      platformNote:
        '[SIMULASI MOCK] Catatan platform contoh simulasi: format pendek vertikal dengan hook visual di detik awal.',
    },
    contentPillars: [
      {
        name: '[SIMULASI MOCK] Mekanisme di Balik Benda Sehari-hari',
        description: 'Mengurai cara kerja teknologi atau fenomena yang sering ditemui namun jarang dipahami.',
      },
      {
        name: '[SIMULASI MOCK] Perbandingan Fakta vs Mitos Populer',
        description: 'Meluruskan kesalahpahaman umum menggunakan penjelasan logis dan sumber tepercaya.',
      },
      {
        name: '[SIMULASI MOCK] Sejarah Singkat Standar Modern',
        description: 'Menjelaskan asal-usul aturan dan benda yang kini dianggap biasa.',
      },
    ],
    series: [
      {
        name: '[SIMULASI MOCK] 60 Detik Paham Sistem',
        format: 'Narasi cepat + diagram teks minimalis',
        platform: 'youtube_shorts',
        pillarName: '[SIMULASI MOCK] Mekanisme di Balik Benda Sehari-hari',
      },
      {
        name: '[SIMULASI MOCK] Bedah Fakta Tersembunyi',
        format: 'Storytelling visual berurutan',
        platform: 'tiktok',
        pillarName: '[SIMULASI MOCK] Perbandingan Fakta vs Mitos Populer',
      },
    ],
    ideas: [
      {
        title: '[SIMULASI MOCK] Mengapa Lampu Lalu Lintas Memakai Warna Merah, Kuning, Hijau',
        pillarName: '[SIMULASI MOCK] Mekanisme di Balik Benda Sehari-hari',
        reason: 'Relevan dengan audiens luas dan mudah divisualisasikan tanpa wajah.',
        score: 84,
        scoreBreakdown: { topicAppeal: 86, contentGap: 75, nicheFit: 85, productionEase: 80, policySafety: 95 },
        originalAngle: '[SIMULASI MOCK] Sudut pandang orisinal dari mekanisme yang jarang dibahas.',
        evidence: '[SIMULASI MOCK] Bukti belum cukup: simulasi, bukan data tren nyata.',
      },
      {
        title: '[SIMULASI MOCK] Bagaimana Kabel Bawah Laut Menghubungkan Internet Antarbenua',
        pillarName: '[SIMULASI MOCK] Perbandingan Fakta vs Mitos Populer',
        reason: 'Memiliki elemen rasa ingin tahu tinggi dan cocok untuk grafik peta.',
        score: 83,
        scoreBreakdown: { topicAppeal: 82, contentGap: 75, nicheFit: 85, productionEase: 80, policySafety: 95 },
        originalAngle: '[SIMULASI MOCK] Sudut pandang orisinal dari mekanisme yang jarang dibahas.',
        evidence: '[SIMULASI MOCK] Bukti belum cukup: simulasi, bukan data tren nyata.',
      },
      {
        title: '[SIMULASI MOCK] Kenapa Suara Kita Terdengar Berbeda di Rekaman',
        pillarName: '[SIMULASI MOCK] Sejarah Singkat Standar Modern',
        reason: 'Dekat dengan pengalaman sehari-hari dan memicu komentar diskusi.',
        score: 83,
        scoreBreakdown: { topicAppeal: 79, contentGap: 75, nicheFit: 85, productionEase: 80, policySafety: 95 },
        originalAngle: '[SIMULASI MOCK] Sudut pandang orisinal dari mekanisme yang jarang dibahas.',
        evidence: '[SIMULASI MOCK] Bukti belum cukup: simulasi, bukan data tren nyata.',
      },
      {
        title: '[SIMULASI MOCK] Kenapa Kode QR Tetap Terbaca Meski Sebagian Tertutup',
        pillarName: '[SIMULASI MOCK] Mekanisme di Balik Benda Sehari-hari',
        reason: 'Visualnya kuat dan jawabannya mengejutkan.',
        score: 82,
        scoreBreakdown: { topicAppeal: 80, contentGap: 72, nicheFit: 85, productionEase: 78, policySafety: 96 },
        originalAngle: '[SIMULASI MOCK] Demonstrasi visual kerusakan bertahap.',
        evidence: '[SIMULASI MOCK] Bukti belum cukup: simulasi, bukan data tren nyata.',
      },
      {
        title: '[SIMULASI MOCK] Bagaimana Lift Tahu Lantai Tujuan Tanpa Salah Berhenti',
        pillarName: '[SIMULASI MOCK] Perbandingan Fakta vs Mitos Populer',
        reason: 'Dekat dengan kehidupan kota dan mudah dibuat diagramnya.',
        score: 80,
        scoreBreakdown: { topicAppeal: 76, contentGap: 70, nicheFit: 82, productionEase: 76, policySafety: 96 },
        originalAngle: '[SIMULASI MOCK] Fokus pada sensor dan logika antrean lift.',
        evidence: '[SIMULASI MOCK] Bukti belum cukup: simulasi, bukan data tren nyata.',
      },
      {
        title: '[SIMULASI MOCK] Kenapa Antrean Kasir Sebelah Selalu Terlihat Lebih Cepat',
        pillarName: '[SIMULASI MOCK] Sejarah Singkat Standar Modern',
        reason: 'Pengalaman universal dengan penjelasan probabilitas sederhana.',
        score: 80,
        scoreBreakdown: { topicAppeal: 74, contentGap: 68, nicheFit: 80, productionEase: 82, policySafety: 97 },
        originalAngle: '[SIMULASI MOCK] Simulasi antrean dari sudut pandang pengamat.',
        evidence: '[SIMULASI MOCK] Bukti belum cukup: simulasi, bukan data tren nyata.',
      },
      {
        title: '[SIMULASI MOCK] Bagaimana Peta Digital Menebak Kemacetan Sebelum Terjadi',
        pillarName: '[SIMULASI MOCK] Mekanisme di Balik Benda Sehari-hari',
        reason: 'Relevan dengan pengguna jalan harian dan visual peta yang jelas.',
        score: 78,
        scoreBreakdown: { topicAppeal: 73, contentGap: 66, nicheFit: 82, productionEase: 74, policySafety: 94 },
        originalAngle: '[SIMULASI MOCK] Fokus pada data kecepatan anonim, bukan sekadar GPS.',
        evidence: '[SIMULASI MOCK] Bukti belum cukup: simulasi, bukan data tren nyata.',
      },
      {
        title: '[SIMULASI MOCK] Kenapa Baterai Ponsel Lebih Cepat Habis di Tempat Dingin',
        pillarName: '[SIMULASI MOCK] Perbandingan Fakta vs Mitos Populer',
        reason: 'Pertanyaan musiman yang mudah didemonstrasikan dengan grafik.',
        score: 78,
        scoreBreakdown: { topicAppeal: 70, contentGap: 64, nicheFit: 79, productionEase: 82, policySafety: 95 },
        originalAngle: '[SIMULASI MOCK] Bedakan persentase baterai tampil vs energi asli.',
        evidence: '[SIMULASI MOCK] Bukti belum cukup: simulasi, bukan data tren nyata.',
      },
      {
        title: '[SIMULASI MOCK] Bagaimana Mesin Cuci Tahu Beban Cucian Tidak Seimbang',
        pillarName: '[SIMULASI MOCK] Sejarah Singkat Standar Modern',
        reason: 'Mekanisme sensor sederhana yang dekat dengan rumah tangga.',
        score: 77,
        scoreBreakdown: { topicAppeal: 68, contentGap: 62, nicheFit: 78, productionEase: 80, policySafety: 96 },
        originalAngle: '[SIMULASI MOCK] Fokus pada getaran dan koreksi putaran drum.',
        evidence: '[SIMULASI MOCK] Bukti belum cukup: simulasi, bukan data tren nyata.',
      },
      {
        title: '[SIMULASI MOCK] Kenapa Menara Sinyal Dicat Merah Putih di Bagian Atas',
        pillarName: '[SIMULASI MOCK] Mekanisme di Balik Benda Sehari-hari',
        reason: 'Detail visual yang sering dilihat tetapi jarang dijelaskan.',
        score: 77,
        scoreBreakdown: { topicAppeal: 66, contentGap: 60, nicheFit: 76, productionEase: 84, policySafety: 97 },
        originalAngle: '[SIMULASI MOCK] Sudut keselamatan penerbangan, bukan sekadar dekorasi.',
        evidence: '[SIMULASI MOCK] Bukti belum cukup: simulasi, bukan data tren nyata.',
      },
    ],
  },
  scriptwriter: {
    hooks: [
      '[SIMULASI MOCK] Pernah sadar kenapa detail kecil ini bekerja?',
      '[SIMULASI MOCK] Banyak orang mengira proses ini otomatis, padahal ada mekanisme unik.',
      '[SIMULASI MOCK] Dalam 45 detik, kita bedah cara kerja sistem ini.',
    ],
    hookTypes: ['question', 'contrast', 'promise'],
    script: [
      {
        section: 'Hook',
        durationSec: 4,
        narration: '[SIMULASI MOCK] Pernah sadar kenapa detail kecil ini bekerja?',
        onScreenText: 'Mekanisme Tersembunyi',
      },
      {
        section: 'Konteks',
        durationSec: 7,
        narration:
          '[SIMULASI MOCK] Kebanyakan orang hanya melihat hasil akhirnya, padahal aturan teknis menjaga semuanya tetap stabil.',
        onScreenText: 'Bukan Kebetulan',
      },
      {
        section: 'Tahap Pertama',
        durationSec: 7,
        narration:
          '[SIMULASI MOCK] Pertama, sistem memfilter masukan awal sebelum diteruskan ke komponen utama.',
        onScreenText: 'Filter Masukan',
      },
      {
        section: 'Tahap Kedua',
        durationSec: 7,
        narration:
          '[SIMULASI MOCK] Kedua, komponen utama menyeimbangkan beban agar kesalahan tidak berulang.',
        onScreenText: 'Seimbangkan Beban',
      },
      {
        section: 'Contoh',
        durationSec: 7,
        narration:
          '[SIMULASI MOCK] Saat beban naik, koreksi kecil bekerja lebih dulu sebelum masalah membesar.',
        onScreenText: 'Koreksi Kecil',
      },
      {
        section: 'Nilai Tambah',
        durationSec: 7,
        narration:
          '[SIMULASI MOCK] Detail yang tampak sepele itulah yang membuat prosesnya terasa otomatis.',
        onScreenText: 'Detail Penentu',
      },
      {
        section: 'Penutup',
        durationSec: 6,
        narration:
          '[SIMULASI MOCK] Jadi, keandalannya lahir dari mekanisme kecil yang bekerja terus.',
        onScreenText: 'Tulis di Komentar',
      },
    ],
    cta: '[SIMULASI MOCK] Tulis topik berikutnya yang ingin Anda bedah di komentar.',
    estimatedDurationSec: 45,
    factualClaims: [
      {
        claim:
          '[SIMULASI MOCK] Kebanyakan orang hanya melihat hasil akhirnya, padahal aturan teknis menjaga semuanya tetap stabil.',
        basis: 'needs_verification',
        evidenceRef:
          '[SIMULASI MOCK] Perlu verifikasi: simulasi tanpa dasar bukti riset nyata.',
        sectionIndex: 1,
      },
    ],
  },
  visual: {
    shotList: [
      {
        no: 1,
        visual:
          '[SIMULASI MOCK] Close-up objek sehari-hari dengan transisi cepat ke teks pertanyaan besar di tengah layar.',
        assetSource: 'Rekaman stok Pexels berlisensi untuk objek pembuka + overlay tipografi dibuat sendiri (belum diunduh)',
        durationSec: 4,
      },
      {
        no: 2,
        visual: '[SIMULASI MOCK] Hasil akhir proses ditampilkan sebelum mekanisme di baliknya dibuka.',
        assetSource: 'Animasi motion graphic 2D hasil akhir dibuat sendiri, aset orisinal',
        durationSec: 7,
      },
      {
        no: 3,
        visual: '[SIMULASI MOCK] Diagram filter masukan awal dengan sorotan warna kontras.',
        assetSource: 'Diagram vektor filter masukan dibuat sendiri, aset orisinal',
        durationSec: 7,
      },
      {
        no: 4,
        visual: '[SIMULASI MOCK] Diagram penyeimbang beban komponen utama.',
        assetSource: 'Grafik vektor penyeimbang beban orisinal milik channel',
        durationSec: 7,
      },
      {
        no: 5,
        visual: '[SIMULASI MOCK] Contoh koreksi kecil saat beban proses naik.',
        assetSource: 'Animasi koreksi beban dibuat sendiri, aset orisinal',
        durationSec: 7,
      },
      {
        no: 6,
        visual: '[SIMULASI MOCK] Detail kecil mekanisme diperbesar sebagai titik fokus.',
        assetSource: 'Rekaman stok Pixabay berlisensi untuk detail mekanisme + overlay dibuat sendiri (belum diunduh)',
        durationSec: 7,
      },
      {
        no: 7,
        visual:
          '[SIMULASI MOCK] Ringkasan satu kalimat di atas latar gelap tenang beserta ajakan diskusi.',
        assetSource: 'Template penutup channel milik sendiri dengan latar orisinal',
        durationSec: 6,
      },
    ],
    voiceDirection:
      '[SIMULASI MOCK] Tempo sedang (sekitar 135-150 kata/menit), artikulasi jelas, jeda singkat 0,3 detik sebelum poin inti.',
    editingGuide: [
      '[SIMULASI MOCK] Pertahankan area aman teks agar tidak tertutup UI Shorts/TikTok.',
      '[SIMULASI MOCK] Gunakan transisi cut bersih tanpa efek kilatan berlebihan.',
    ],
    variationNotes: [
      '[SIMULASI MOCK] Ubah struktur visual pembuka dan palet aksen di episode berikutnya agar tidak identik.',
    ],
  },
  packaging: {
    titles: [
      '[SIMULASI MOCK] Cara Kerja Sistem di Balik Kebiasaan Sehari-hari',
      '[SIMULASI MOCK] Mengapa Detail Kecil Ini Sangat Menentukan Hasil Akhir',
      '[SIMULASI MOCK] Bedah Mekanisme Sederhana yang Sering Terlewatkan',
      '[SIMULASI MOCK] Fakta Teknis di Balik Proses yang Terlihat Biasa',
      '[SIMULASI MOCK] Penjelasan Singkat Cara Kerja Teknologi Harian Ini',
    ],
    thumbnailConcepts: [
      {
        mainText: 'CARA KERJA ASLI',
        visualElements: 'Ilustrasi skema dua tahap yang kontras dan bersih',
        colors: 'Latar gelap #0F172A, teks putih #F8FAFC, aksen biru #38BDF8',
      },
      {
        mainText: 'BUKAN KEBETULAN',
        visualElements: 'Perbandingan visual sebelum dan sesudah mekanisme bekerja',
        colors: 'Arang gelap, kuning lembut, putih bersih',
      },
    ],
    captions: [
      '[SIMULASI MOCK] Ringkasan cara kerja mekanisme harian dalam waktu kurang dari satu menit.',
      '[SIMULASI MOCK] Penjelasan edukatif singkat tanpa istilah berbelit.',
    ],
    keywords: ['edukasi singkat', 'cara kerja', 'fakta teknis', 'penjelasan visual', 'mekanisme sehari-hari'],
    hashtags: ['#Edukasi', '#FaktaSingkat', '#PenjelasanVisual'],
    playlistSuggestion: '[SIMULASI MOCK] Seri Bedah Cara Kerja Sehari-hari',
  },
  compliance: {
    verdict: 'pass',
    issues: [
      {
        severity: 'low',
        relatedAgent: 'scriptwriter',
        problem:
          '[SIMULASI MOCK] Klaim naskah simulasi masih perlu verifikasi sebelum dipakai nyata.',
        evidence:
          '[SIMULASI MOCK] Section Konteks naskah: aturan teknis menjaga semuanya tetap stabil, bukti belum cukup.',
        fix: '[SIMULASI MOCK] Verifikasi klaim section Konteks ke sumber resmi sebelum publikasi nyata.',
      },
    ],
    checks: {
      actorConsent: {
        status: 'pass',
        evidence:
          '[SIMULASI MOCK] Cek simulasi konsen aktor: consentConfirmed aktor terpilih pada input Kepatuhan diperiksa; tanpa aktor cek ini tidak berlaku.',
      },
      aiDisclosure: {
        status: 'pass',
        evidence:
          '[SIMULASI MOCK] Label AI: Konten ini dibuat/dibantu AI (naskah, suara, dan/atau visual sintetis). Aktifkan label konten AI/sintetis saat upload.',
      },
      musicLicense: {
        status: 'not_applicable',
        evidence:
          '[SIMULASI MOCK] Cek simulasi lisensi musik: tanpa musik pada rencana visual simulasi ini.',
      },
    },
    reviewedParts: {
      script:
        '[SIMULASI MOCK] Naskah section Hook dan Konteks soal detail kecil mekanisme dan aturan teknis diperiksa.',
      visual:
        '[SIMULASI MOCK] Visual close-up objek, diagram filter masukan, dan penyeimbang beban diperiksa.',
      packaging:
        '[SIMULASI MOCK] Packaging judul cara kerja sistem dan thumbnail cara kerja asli diperiksa.',
    },
    sensitiveNicheCheck: {
      status: 'not_applicable',
      framing: 'not_applicable',
      evidence:
        '[SIMULASI MOCK] Niche simulasi ini bukan niche sensitif dan tidak berisi saran personal.',
    },
    claimReviews: [
      {
        claim:
          '[SIMULASI MOCK] Kebanyakan orang hanya melihat hasil akhirnya, padahal aturan teknis menjaga semuanya tetap stabil.',
        basis: 'needs_verification',
        status: 'needs_verification',
        evidence:
          '[SIMULASI MOCK] Klaim aturan teknis ini perlu verifikasi, bukti belum cukup dari riset simulasi.',
      },
    ],
    openingSimilarity: {
      status: 'not_applicable',
      comparedTitles: [],
      evidence:
        '[SIMULASI MOCK] Tidak ada video terakhir pada simulasi statis ini untuk dibandingkan pembukanya.',
    },
    similarityRisks: [
      {
        referenceId: 'simulasi-mock',
        level: 'low',
        reason:
          '[SIMULASI MOCK] Pemeriksaan simulasi: struktur paket bersifat abstrak dan tidak menyalin identitas kreator lain.',
      },
    ],
    notes:
      '[SIMULASI MOCK] Naskah detail kecil mekanisme, visual diagram filter masukan, dan packaging judul cara kerja sistem diperiksa; klaim aturan teknis perlu verifikasi, bukti belum cukup. Ini simulasi lokal, bukan pemeriksaan model AI nyata.',
  },
  audit: {
    perVideo: [
      {
        title: '[SIMULASI MOCK] Contoh Video Audit',
        riskLevel: 'low',
        reasons: [
          '[SIMULASI MOCK] Judul dan ringkasan menunjukkan topik edukatif yang berbeda dan tidak repetitif.',
        ],
      },
    ],
    variationScore: 78,
    findings: [
      {
        severity: 'low',
        problem: '[SIMULASI MOCK] Pola pembuka video dapat dibuat lebih bervariasi antar-episode.',
        fix: '[SIMULASI MOCK] Variasikan jenis hook antara pertanyaan, kontras data, dan studi kasus.',
      },
    ],
    notes:
      '[SIMULASI MOCK] Hasil audit simulasi ini bukan penilaian kebijakan resmi platform.',
  },
  analyst: {
    diagnosis: [
      {
        finding:
          '[SIMULASI MOCK] Hierarki Shorts: retensi 3-5 detik pertama dinilai pertama, lalu APV, lalu CTR; simulasi ini tidak membaca angka data tempelan Anda.',
        evidence:
          '[SIMULASI MOCK] Bandingkan retensi 3-5 detik terhadap ambang rumah minRetentionEarlyPct dan APV terhadap minApvPct pada houseThresholds; skor kompetisi tidak dinilai di simulasi ini (penghitung nyata ada di validasi niche aplikasi, proxy dari data sendiri).',
        confidence: 'low',
      },
    ],
    recommendations: [
      '[SIMULASI MOCK] Bila retensi 3-5 detik di bawah ambang rumah, perbaiki dialog/hook 3-5 detik pertama sebelum mengubah judul/CTR.',
      '[SIMULASI MOCK] Bila APV di bawah ambang rumah, perbaiki pacing dan cliffhanger; CTR dibahas terakhir dalam hierarki.',
    ],
    testPlan: [
      {
        hypothesis:
          '[SIMULASI MOCK] Hook dialog spesifik di 3-5 detik pertama menaikkan retensi awal episode drama berikutnya.',
        change: 'Ubah kalimat pembuka 3-5 detik pertama pada 3 video berikutnya.',
        sampleSize: '3 video berikutnya',
        duration: 'Sampai 3 video terbit dan data awal terkumpul',
        successMetric:
          '[SIMULASI MOCK] Retensi 3-5 detik pertama mencapai ambang rumah minRetentionEarlyPct pada houseThresholds.',
      },
    ],
    dataWarnings: [
      '[SIMULASI MOCK] Output simulasi provider Mock: angka data tempelan tidak dianalisis, belum cukup data untuk vonis pola, dan skor kompetisi tidak dihitung di simulasi ini (penghitung nyata ada di validasi niche aplikasi). Gunakan provider AI nyata untuk analisis aktual.',
    ],
    mainConclusion: {
      mainProblem: 'belum_cukup_data',
      summary:
        '[SIMULASI MOCK] Belum cukup data untuk menentukan masalah utama karena ini simulasi, bukan analisis data tempelan.',
    },
  },
  styleAnalyst: {
    suggestedName: '[SIMULASI MOCK] Gaya Visual Edukatif Bersih',
    oneLineSummary:
      '[SIMULASI MOCK] Medium close-up statis, cahaya hangat dari samping, pakaian kasual harian polos.',
    attributes: {
      rhythm: {
        value: {
          pattern: '[SIMULASI MOCK] Ritme sedang dengan pergantian poin teratur',
          avgShotSec: null,
          cutsPerMin: null,
        },
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      hookVisual: {
        value: '[SIMULASI MOCK] Teks pembuka kontras tinggi di tengah bingkai',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      color: {
        value: {
          mood: '[SIMULASI MOCK] Gelap profesional dan bersih',
          dominantColors: ['#0F172A', '#38BDF8', '#E2E8F0'],
        },
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      onScreenText: {
        value: '[SIMULASI MOCK] Sans-serif tebal ringkas per 1 frasa kunci',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      subtitle: {
        value: '[SIMULASI MOCK] Subtitle terbaca di sepertiga bawah dengan kontras tinggi',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      assets: {
        value: '[SIMULASI MOCK] Kombinasi B-roll netral dan diagram sederhana',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      composition: {
        value: '[SIMULASI MOCK] Fokus objek di tengah dengan ruang aman atas-bawah',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      transitions: {
        value: '[SIMULASI MOCK] Hard cut bersih antar kalimat',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      audio: {
        value: '[SIMULASI MOCK] Narasi tenang dan jelas tanpa musik dominan',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      thumbnail: {
        value: '[SIMULASI MOCK] Maksimal 4 kata utama dengan latar kontras',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      camera: {
        value:
          '[SIMULASI MOCK] Medium close-up statis, dorong masuk perlahan pada momen pengakuan (simulasi, bukan hasil membaca referensi)',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      lighting: {
        value:
          '[SIMULASI MOCK] Cahaya hangat dari samping dengan latar gelap (simulasi, bukan hasil membaca referensi)',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      costume: {
        value:
          '[SIMULASI MOCK] Pakaian kasual harian polos tanpa logo (simulasi, bukan hasil membaca referensi)',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      keyframePromptTemplate: {
        value:
          '[SIMULASI MOCK] Vertikal 9:16, {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera medium close-up, cahaya hangat dari samping, tanpa tangan cacat, tanpa teks acak, wajah tidak berubah',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
      imageToVideoPromptTemplate: {
        value:
          '[SIMULASI MOCK] Gerakan dari gambar kunci mengikuti dialog {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera dorong masuk perlahan, wajah/kostum/cahaya tetap, tanpa tangan cacat, tanpa teks acak, tanpa wajah berubah/morphing',
        confidence: 'low',
        source: 'model',
        evidenceType: 'guess',
      },
    },
  },
};

/**
 * Analis Gaya mock sadar konteks bukti: link tanpa gambar/metrik/
 * deskripsi menghasilkan semua atribut belum teramati dan template
 * placeholder saja; konteks berbukti memakai fixture simulasi berlabel
 * dengan evidenceType guess (mock tidak membaca referensi), dan metrik
 * lokal yang diberikan dijangkar apa adanya.
 */
export function buildMockStyleAnalyst(ctx: StyleAnalystGateFacts): unknown {
  const description = (ctx.descriptionText ?? '').trim();
  const hasDescription =
    description.length >= 10 && !/^https?:\/\/\S+$/i.test(description);
  const metrics = ctx.localMetrics;
  const hasMetrics = Boolean(
    metrics &&
      (metrics.avgShotSec != null ||
        metrics.estimatedCutsPerMin != null ||
        (metrics.dominantColors?.length ?? 0) > 0 ||
        (metrics.sampledDurationSec ?? 0) > 0 ||
        (metrics.denseFrameCount ?? 0) > 0)
  );
  const hasVisual =
    ctx.hasVisualEvidence ??
    ((ctx.frameCountProvided ?? 0) > 0 || (ctx.imageCountProvided ?? 0) > 0);

  if (!hasVisual && !hasMetrics && !hasDescription) {
    const unobserved = {
      value: '[SIMULASI MOCK] Belum teramati dari referensi tanpa bukti',
      confidence: 'low' as const,
      source: 'model' as const,
      evidenceType: 'guess' as const,
    };
    return {
      suggestedName: '[SIMULASI MOCK] Profil Gaya Belum Teramati Tanpa Bukti',
      oneLineSummary:
        '[SIMULASI MOCK] Belum teramati dari referensi karena tidak ada bukti yang diberikan.',
      attributes: {
        rhythm: {
          value: {
            pattern: '[SIMULASI MOCK] Belum teramati dari referensi tanpa bukti',
            avgShotSec: null,
            cutsPerMin: null,
          },
          confidence: 'low',
          source: 'model',
          evidenceType: 'guess',
        },
        hookVisual: { ...unobserved },
        color: {
          value: {
            mood: '[SIMULASI MOCK] Belum teramati dari referensi tanpa bukti',
            dominantColors: [],
          },
          confidence: 'low',
          source: 'model',
          evidenceType: 'guess',
        },
        onScreenText: { ...unobserved },
        subtitle: { ...unobserved },
        assets: { ...unobserved },
        composition: { ...unobserved },
        transitions: { ...unobserved },
        audio: { ...unobserved },
        thumbnail: { ...unobserved },
        camera: { ...unobserved },
        lighting: { ...unobserved },
        costume: { ...unobserved },
        keyframePromptTemplate: {
          value:
            '[SIMULASI MOCK] Vertikal 9:16, {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera {kamera}, cahaya {cahaya}, tanpa tangan cacat, tanpa teks acak, wajah tidak berubah',
          confidence: 'low',
          source: 'model',
          evidenceType: 'guess',
        },
        imageToVideoPromptTemplate: {
          value:
            '[SIMULASI MOCK] Gerakan dari gambar kunci {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera {kamera}, wajah/kostum/cahaya tetap, tanpa tangan cacat, tanpa teks acak, tanpa wajah berubah/morphing',
          confidence: 'low',
          source: 'model',
          evidenceType: 'guess',
        },
      },
    };
  }

  const fixture = structuredClone(FIXTURES.styleAnalyst) as StyleAnalystOutput;
  if (metrics && (metrics.avgShotSec != null || metrics.estimatedCutsPerMin != null)) {
    fixture.attributes.rhythm = {
      value: {
        pattern: '[SIMULASI MOCK] Pola potongan terukur dari metrik lokal browser',
        avgShotSec: metrics.avgShotSec ?? null,
        cutsPerMin: metrics.estimatedCutsPerMin ?? null,
      },
      confidence: 'low',
      source: 'local_metric',
      evidenceType: 'local_metric',
    };
  }
  if (metrics?.dominantColors && metrics.dominantColors.length > 0) {
    fixture.attributes.color = {
      value: {
        mood: '[SIMULASI MOCK] Mood warna simulasi dengan warna dominan metrik lokal',
        dominantColors: [...metrics.dominantColors],
      },
      confidence: 'low',
      source: 'local_metric',
      evidenceType: 'local_metric',
    };
  }
  return fixture;
}

/**
 * Simulasi drama Periset berlabel jujur: 10 ide drama percintaan contoh
 * (konflik/hook/cliffhanger/kelayakan aktor) dengan bukti yang secara
 * eksplisit menyatakan simulasi, bukan data tren nyata. Dipakai provider
 * Mock hanya pada konteks drama; fixture faceless di atas tidak
 * menyamar jadi drama.
 */
export function buildMockDramaResearch(actorNames: readonly string[]): unknown {
  const actors =
    actorNames.length > 0 ? actorNames.join(' dan ') : 'aktor terdaftar';
  const ideas: Array<{
    title: string;
    conflict: string;
    hook: string;
    cliffhanger: string;
    angle: string;
    location: string;
  }> = [
    {
      title: 'Dia Bilang Cuma Teman, Tapi Chat-nya Tengah Malam',
      conflict: 'Chat mantan dibalas tengah malam padahal katanya cuma teman.',
      hook: 'Katanya cuma teman, tapi chat dia dibalas jam 23.47?',
      cliffhanger: 'Pesan masuk baru berbunyi "makasih semalam" dan belum terjawab.',
      angle: 'Sudut notifikasi chat jam 23.47 yang selalu dibalas cepat.',
      location: 'kafe kecil',
    },
    {
      title: 'Uang Pas-pasan, Kencan Tetap Jalan?',
      conflict: 'Gengsi mengaku uang pas-pasan saat pasangan mengajak makan mahal.',
      hook: 'Dompet tinggal lima puluh ribu, dia ngajak makan di tempat mahal.',
      cliffhanger: 'Struk tagihan datang dan dia membuka dompetnya perlahan.',
      angle: 'Sudut kencan hemat yang jujur tanpa drama berlebihan.',
      location: 'warung makan sederhana',
    },
    {
      title: 'Mantan Muncul di Hari yang Salah',
      conflict: 'Mantan tiba-tiba muncul saat hubungan baru mulai serius.',
      hook: 'Baru mau jadian, mantan datang bawa payung yang dulu dipinjam.',
      cliffhanger: 'Mantan berbisik "aku masih simpan foto kita" lalu pergi.',
      angle: 'Sudut barang pinjaman lama sebagai pemicu cemburu.',
      location: 'teras rumah',
    },
    {
      title: 'Menunggu Kepastian yang Tak Kunjung Datang',
      conflict: 'Satu pihak menunggu kepastian, pihak lain terus menghindar.',
      hook: 'Tiga bulan dekat, tapi ditanya "kita ini apa" dia diam.',
      cliffhanger: 'Dia akhirnya menjawab, tetapi jawabannya terpotong notifikasi.',
      angle: 'Sudut pertanyaan kepastian yang selalu ditunda.',
      location: 'taman kota sore hari',
    },
    {
      title: 'Restu Orang Tua Belum Turun',
      conflict: 'Hubungan serius terhalang restu orang tua yang belum diberikan.',
      hook: 'Ibu bilang boleh pacaran, asal bukan sama dia.',
      cliffhanger: 'Ayah tiba-tiba mengundang dia makan malam besok.',
      angle: 'Sudut undangan makan malam sebagai ujian restu.',
      location: 'ruang tamu rumah',
    },
    {
      title: 'Cemburu Sama Teman Kantor',
      conflict: 'Cemburu pada teman kantor yang terlalu sering membantu pasangan.',
      hook: 'Kenapa tiap lembur, yang antar pulang selalu dia?',
      cliffhanger: 'Foto berdua di galeri ponsel belum sempat dijelaskan.',
      angle: 'Sudut antar pulang lembur yang memicu curiga.',
      location: 'halte dekat kantor',
    },
    {
      title: 'Chat Terakhir Sebelum Dia Pergi',
      conflict: 'Chat lama yang tak dibalas akhirnya dibalas saat sudah move on.',
      hook: 'Chat terakhirku dibalas setelah enam bulan, pas aku sudah ikhlas.',
      cliffhanger: 'Balasannya hanya satu kata: "maaf" tanpa penjelasan.',
      angle: 'Sudut balasan terlambat enam bulan.',
      location: 'kamar kos',
    },
    {
      title: 'Gengsi Mengaku Duluan',
      conflict: 'Dua orang saling suka tetapi gengsi mengaku duluan.',
      hook: 'Dua-duanya nunggu, dua-duanya pura-pura biasa aja.',
      cliffhanger: 'Satu pihak akhirnya mengetik panjang, lalu menghapusnya.',
      angle: 'Sudut pesan yang diketik lalu dihapus.',
      location: 'kafe kecil',
    },
    {
      title: 'Dia Lupa Hari Jadi Kita',
      conflict: 'Hari jadi dilupakan dan dianggap bukti tidak peduli.',
      hook: 'Hari ini hari jadi kita, dan dia bahkan tidak ingat.',
      cliffhanger: 'Ternyata dia menyiapkan sesuatu, tetapi pintunya terkunci.',
      angle: 'Sudut lupa hari jadi versus kejutan yang gagal.',
      location: 'ruang makan rumah',
    },
    {
      title: 'Balikan atau Cuma Kangen?',
      conflict: 'Ajakan balikan membuat ragu antara cinta dan sekadar kangen.',
      hook: 'Dia bilang kangen, tapi dulu dia yang pergi tanpa pamit.',
      cliffhanger: 'Jawaban "kita coba lagi" menggantung tanpa kepastian.',
      angle: 'Sudut beda kangen dan siap berubah.',
      location: 'jalan pulang sore hari',
    },
  ];
  return {
    contentMode: 'drama_percintaan',
    nicheMap: {
      summary:
        '[SIMULASI MOCK] Peta topik drama percintaan relate contoh simulasi: konflik chat, cemburu, gengsi, dan menunggu kepastian untuk Shorts vertikal.',
      saturatedAngles: [
        '[SIMULASI MOCK] Format kisah cinta generik berakhir bahagia tuntas tanpa cliffhanger.',
      ],
      contentGaps: [
        {
          gap: '[SIMULASI MOCK] Konflik chat tengah malam yang relate dengan keseharian anak muda.',
          evidenceBasis:
            '[SIMULASI MOCK] Bukti belum cukup: ini simulasi, bukan hasil pencarian atau data tren nyata.',
        },
        {
          gap: '[SIMULASI MOCK] Episode gengsi mengaku dan menunggu kepastian dengan akhir belum terjawab.',
          evidenceBasis:
            '[SIMULASI MOCK] Bukti belum cukup: ini simulasi, bukan hasil pencarian atau data tren nyata.',
        },
      ],
      platformNote:
        '[SIMULASI MOCK] Catatan platform contoh simulasi: Shorts vertikal 9:16, hook dialog di 3-5 detik pertama.',
    },
    contentPillars: [
      {
        name: '[SIMULASI MOCK] Chat Terakhir',
        description: 'Konflik chat lama yang dibalas tengah malam (contoh simulasi).',
      },
      {
        name: '[SIMULASI MOCK] Gengsi vs Perasaan',
        description: 'Suka tetapi malu mengaku duluan (contoh simulasi).',
      },
      {
        name: '[SIMULASI MOCK] Menunggu Kepastian',
        description: 'Hubungan tanpa status yang jelas (contoh simulasi).',
      },
    ],
    series: [
      {
        name: '[SIMULASI MOCK] Chat Terakhir',
        format: 'Drama Shorts 45 detik vertikal 9:16 (simulasi)',
        platform: 'youtube_shorts',
        pillarName: '[SIMULASI MOCK] Chat Terakhir',
      },
      {
        name: '[SIMULASI MOCK] Cuma Teman?',
        format: 'Drama Shorts dialog dua aktor (simulasi)',
        platform: 'youtube_shorts',
        pillarName: '[SIMULASI MOCK] Gengsi vs Perasaan',
      },
    ],
    ideas: ideas.map((idea, index) => ({
      title: `[SIMULASI MOCK] ${idea.title}`,
      pillarName: [
        '[SIMULASI MOCK] Chat Terakhir',
        '[SIMULASI MOCK] Gengsi vs Perasaan',
        '[SIMULASI MOCK] Menunggu Kepastian',
      ][index % 3],
      reason: '[SIMULASI MOCK] Contoh ide drama simulasi yang relate dengan keseharian.',
      score: Math.round(((88 - index * 2) + 74 + 90 + 85 + 95) / 5),
      scoreBreakdown: {
        topicAppeal: 88 - index * 2,
        contentGap: 74,
        nicheFit: 90,
        productionEase: 85,
        policySafety: 95,
      },
      originalAngle: `[SIMULASI MOCK] ${idea.angle}`,
      evidence:
        '[SIMULASI MOCK] Bukti belum cukup: simulasi, bukan data tren nyata dan bukan hasil pencarian.',
      conflict: `[SIMULASI MOCK] ${idea.conflict}`,
      hook: `[SIMULASI MOCK] ${idea.hook}`,
      cliffhanger: `[SIMULASI MOCK] ${idea.cliffhanger}`,
      actorFeasibility: `[SIMULASI MOCK] Bisa dimainkan ${actors} di lokasi sederhana ${idea.location} dengan properti minim satu ponsel.`,
    })),
  };
}

/**
 * Simulasi drama Packaging berlabel jujur: judul konflik/cliffhanger,
 * wajah aktor di thumbnail, label episode/seri — semua berlabel
 * [SIMULASI MOCK], bukan hasil model nyata.
 */
export function buildMockDramaPackaging(params: {
  actorNames: readonly string[];
  seriesLabel?: string;
}): unknown {
  const firstActor = params.actorNames[0] ?? 'aktor terdaftar';
  const secondActor = params.actorNames[1] ?? firstActor;
  const series = (params.seriesLabel ?? 'Chat Terakhir')
    .replace(/\[simulasi mock\]/gi, '')
    .trim()
    .slice(0, 60);
  const episodeLabel = `[SIMULASI MOCK] ${series} — Episode Berikutnya`;
  return {
    titles: [
      '[SIMULASI MOCK] Katanya Cuma Teman, Tapi Chat Tengah Malam?',
      '[SIMULASI MOCK] Pesan Terakhir Itu dari Siapa?',
      '[SIMULASI MOCK] Dia Bilang Kangen, Tapi Dulu Pergi',
      '[SIMULASI MOCK] Kenapa Chat Mantan Masih Dibalas?',
      '[SIMULASI MOCK] Menunggu Kepastian Sampai Kapan?',
    ],
    thumbnailConcepts: [
      {
        mainText: 'CUMA TEMAN?',
        visualElements: `[SIMULASI MOCK] Wajah ${firstActor} kaget menatap layar ponsel menyala, subjek dominan kontras tinggi`,
        colors: 'Latar gelap, teks putih, aksen kuning',
        actorFace: `[SIMULASI MOCK] Wajah ${firstActor}, ekspresi kaget dan curiga menahan cemburu`,
      },
      {
        mainText: 'CHAT TENGAH MALAM',
        visualElements: `[SIMULASI MOCK] Wajah ${secondActor} gugup memegang ponsel di kafe kecil, gelembung chat besar`,
        colors: 'Arang gelap, putih bersih, aksen merah muda',
        actorFace: `[SIMULASI MOCK] Wajah ${secondActor}, ekspresi gugup dan defensif`,
      },
    ],
    captions: [
      `[SIMULASI MOCK] ${series} — Episode Berikutnya: katanya cuma teman, tapi chat-nya tengah malam.`,
      '[SIMULASI MOCK] Konflik percintaan relate contoh simulasi; akhir episode belum terjawab.',
    ],
    keywords: ['drama percintaan', 'chat terakhir', 'cuma teman', 'cliffhanger', 'drama shorts'],
    hashtags: ['#DramaPercintaan', '#ChatTerakhir', '#DramaShorts'],
    playlistSuggestion: episodeLabel,
    episodeLabel,
  };
}

/**
 * Simulasi beraktor umum Periset: 10 ide netral mengikuti fixture
 * faceless, contentMode beraktor_umum, tiap ide layak dimainkan aktor
 * terdaftar — tanpa formula percintaan. Berlabel [SIMULASI MOCK].
 */
export function buildMockActorResearch(actorNames: readonly string[]): unknown {
  const actors =
    actorNames.length > 0 ? actorNames.join(' dan ') : 'aktor terdaftar';
  const base = structuredClone(FIXTURES.researcher) as {
    ideas: Array<Record<string, unknown>>;
    [key: string]: unknown;
  };
  // Fixture dasar hanya 5 ide; gandakan sudutnya jadi 10 ide simulasi.
  const ideas = Array.from({ length: 10 }, (_, index) => {
    const source = base.ideas[index % base.ideas.length];
    return {
      ...source,
      title: `${String(source.title)} (bagian ${index + 1})`,
      actorFeasibility: `[SIMULASI MOCK] Bisa dibawakan ${actors} di lokasi sederhana ruang studio dengan properti minim sesuai topik.`,
    };
  });
  return { ...base, contentMode: 'beraktor_umum', ideas };
}

/**
 * Simulasi beraktor umum Packaging: packaging netral fixture faceless
 * ditambah wajah aktor di thumbnail, tanpa label episode/konflik
 * percintaan. Berlabel [SIMULASI MOCK].
 */
export function buildMockActorPackaging(actorNames: readonly string[]): unknown {
  const firstActor = actorNames[0] ?? 'aktor terdaftar';
  const base = structuredClone(FIXTURES.packaging) as {
    thumbnailConcepts: Array<Record<string, unknown>>;
    [key: string]: unknown;
  };
  return {
    ...base,
    thumbnailConcepts: base.thumbnailConcepts.map((concept) => ({
      ...concept,
      visualElements: `[SIMULASI MOCK] Wajah ${firstActor} sebagai subjek dominan, ${String(concept.visualElements)}`,
      actorFace: `[SIMULASI MOCK] Wajah ${firstActor}, ekspresi penasaran menghadap kamera`,
    })),
  };
}

/**
 * Simulasi Packaging sadar konteks audit: mode menentukan formula,
 * judul nyambung topik, draft/analitik digemakan, revisi menyentuh
 * issue — sama seperti gerbang model asli. Berlabel [SIMULASI MOCK].
 */
export function buildMockPackaging(
  ctx: import('../../shared/agentSchemas').PackagingGateFacts
): unknown {
  const actorNames = ctx.actorNames ?? [];
  const base =
    ctx.contentMode === 'drama_percintaan'
      ? buildMockDramaPackaging({ actorNames, seriesLabel: ctx.seriesLabel ?? undefined })
      : ctx.contentMode === 'beraktor_umum'
        ? buildMockActorPackaging(actorNames)
        : structuredClone(FIXTURES.packaging);
  const fixture = base as Record<string, unknown>;
  const topicWords = [
    ...new Set(
      (ctx.topic ?? '')
        .toLowerCase()
        .replace(/\[(?:simulasi mock|input contoh tes)\]/gi, ' ')
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4)
    ),
  ].slice(0, 4);
  const clampTitle = (title: string) => {
    if (title.length <= 70) return title;
    const cut = title.slice(0, 70);
    const lastSpace = cut.lastIndexOf(' ');
    return (lastSpace >= 20 ? cut.slice(0, lastSpace) : cut).trim();
  };
  if (ctx.contentMode !== 'drama_percintaan' && topicWords.length > 0) {
    const topicPhrase = topicWords.join(' ');
    fixture.titles = [
      `[SIMULASI MOCK] Cara Kerja ${topicPhrase} yang Sering Terlewatkan`,
      `[SIMULASI MOCK] Mengapa ${topicPhrase} Sangat Menentukan Hasil`,
      `[SIMULASI MOCK] Bedah ${topicPhrase} dalam Penjelasan Singkat`,
      `[SIMULASI MOCK] Fakta di Balik ${topicPhrase} yang Terlihat Biasa`,
      `[SIMULASI MOCK] Penjelasan ${topicPhrase} Tanpa Istilah Berbelit`,
    ].map(clampTitle);
    const keywords = [
      topicPhrase,
      ...topicWords.slice(0, 3),
      'penjelasan singkat',
      'fakta harian',
    ].filter((value, index, all) => all.indexOf(value) === index);
    while (keywords.length < 5) keywords.push(`topik simulasi ${keywords.length + 1}`);
    fixture.keywords = keywords;
  }
  const draft = ctx.draftTitleThumbnail;
  if (draft?.selectedTitle) {
    fixture.draftApplied = {
      draftTitleQuote: draft.selectedTitle,
      disposition: 'kept_angle',
      note: '[SIMULASI MOCK] Sudut draft judul user dipertahankan dan disempurnakan jadi judul final simulasi.',
    };
    const titles = fixture.titles as string[];
    if (titles.length > 0) titles[0] = clampTitle(`[SIMULASI MOCK] ${draft.selectedTitle}`);
  }
  if (ctx.analyticsSummary?.trim()) {
    fixture.analyticsApplied = {
      patternUsed: `[SIMULASI MOCK] ${ctx.analyticsSummary.trim().slice(0, 300)}`,
      note: '[SIMULASI MOCK] Pola judul dari ringkasan analitik diterapkan pada pilihan judul simulasi ini.',
    };
  }
  const revisionIssues = (ctx.revisionFeedback?.issues ?? []).filter(
    (issue) => !issue.relatedAgent || issue.relatedAgent === 'packaging'
  );
  if (revisionIssues.length > 0) {
    fixture.revisionApplied = {
      addressedIssues: revisionIssues.map((issue) => issue.problem),
      changes: revisionIssues.map(
        (issue) => `[SIMULASI MOCK] Perbaikan packaging diterapkan: ${issue.fix}`
      ),
    };
    const captions = fixture.captions as string[];
    if (captions.length > 0) {
      captions[0] =
        `${captions[0]} Perbaikan revisi: ${revisionIssues
          .map((issue) => `${issue.problem} ${issue.fix}`)
          .join(' ')
          .slice(0, 300)}`;
    }
  }
  return fixture;
}

export interface MockComplianceContext {
  actors?: readonly { actorId: string; characterName?: string; consentConfirmed: boolean }[] | null;
  aiDisclosurePlannedText?: string | null;
  script?: {
    hooks?: string[];
    script?: Array<{ section: string; narration: string; onScreenText: string }>;
    factualClaims?: Array<{ claim: string; basis: string; evidenceRef?: string }>;
  } | null;
  visual?: {
    shotList?: Array<{ visual: string; assetSource: string }>;
    productionPlan?: { audio?: { music?: boolean }; shots?: Array<{ musicDirection?: string }> };
  } | null;
  packaging?: { titles?: string[]; thumbnailConcepts?: Array<{ mainText: string }> } | null;
  researchSummary?: string | null;
  recentVideos?: readonly { title: string; hook?: string; openingPattern?: string }[] | null;
  activeStyleReferenceIds?: readonly string[] | null;
  sensitiveNiche?: boolean;
}

const MOCK_DISCLOSURE =
  'Label AI: Konten ini dibuat/dibantu AI (naskah, suara, dan/atau visual sintetis). Aktifkan label konten AI/sintetis saat upload.';

/** Kepatuhan mock sadar konteks: bukti mengutip paket input, berlabel simulasi. */
export function buildMockCompliance(ctx: MockComplianceContext): unknown {
  const fixture = structuredClone(FIXTURES.compliance) as Record<string, any>;
  const scriptText = [
    ...(ctx.script?.hooks ?? []),
    ...(ctx.script?.script ?? []).flatMap((s) => [s.section, s.narration, s.onScreenText]),
  ].join(' ');
  const visualText = (ctx.visual?.shotList ?? [])
    .flatMap((s) => [s.visual, s.assetSource])
    .join(' ');
  const packagingText = [
    ...(ctx.packaging?.titles ?? []),
    ...(ctx.packaging?.thumbnailConcepts ?? []).map((c) => c.mainText),
  ].join(' ');
  const snippet = (text: string, fallback: string) =>
    (text.replace(/\[(?:simulasi mock|input contoh tes)\]/gi, '').trim() || fallback).slice(0, 220);
  fixture.reviewedParts = {
    script: `[SIMULASI MOCK] Naskah diperiksa: ${snippet(scriptText, 'section naskah simulasi')}`,
    visual: `[SIMULASI MOCK] Visual diperiksa: ${snippet(visualText, 'shot visual simulasi')}`,
    packaging: `[SIMULASI MOCK] Packaging diperiksa: ${snippet(packagingText, 'judul thumbnail simulasi')}`,
  };
  const actors = ctx.actors ?? [];
  fixture.checks.actorConsent =
    actors.length > 0
      ? {
          status: actors.every((a) => a.consentConfirmed) ? 'pass' : 'fail',
          evidence: `[SIMULASI MOCK] Konsen aktor ${actors.map((a) => a.characterName ?? a.actorId).join(', ')}: consentConfirmed diperiksa pada input Kepatuhan simulasi.`,
        }
      : {
          status: 'not_applicable',
          evidence:
            '[SIMULASI MOCK] Tanpa aktor pada run simulasi ini, cek konsen aktor tidak berlaku.',
        };
  fixture.checks.aiDisclosure = {
    status: 'pass',
    evidence: `[SIMULASI MOCK] ${ctx.aiDisclosurePlannedText?.trim() || MOCK_DISCLOSURE}`,
  };
  const planMusic = ctx.visual?.productionPlan?.audio?.music;
  const shotMusic = (ctx.visual?.shotList ?? []).find((s) =>
    /musik|music|lagu|soundtrack/i.test(`${s.visual} ${s.assetSource}`)
  );
  if (planMusic) {
    fixture.checks.musicLicense = {
      status: 'pass',
      evidence:
        '[SIMULASI MOCK] Lisensi musik ElevenLabs hasil generate: ID+tanggal bukti lisensi dicatat saat audio dibuat.',
    };
  } else if (shotMusic && /audio library/i.test(shotMusic.assetSource)) {
    fixture.checks.musicLicense = {
      status: 'pass',
      evidence: `[SIMULASI MOCK] Lisensi musik YouTube Audio Library dari sumber visual: ${shotMusic.assetSource.slice(0, 160)}`,
    };
  } else if (shotMusic && /cc-by/i.test(shotMusic.assetSource)) {
    fixture.checks.musicLicense = {
      status: 'pass',
      evidence: `[SIMULASI MOCK] Lisensi musik CC-BY dengan kredit dari sumber visual: ${shotMusic.assetSource.slice(0, 160)}`,
    };
  } else if (shotMusic && /elevenlabs/i.test(shotMusic.assetSource)) {
    fixture.checks.musicLicense = {
      status: 'pass',
      evidence: `[SIMULASI MOCK] Lisensi musik ElevenLabs dari sumber visual: ${shotMusic.assetSource.slice(0, 160)}`,
    };
  } else if (shotMusic && /lisensi|berlisensi|royalty/i.test(shotMusic.assetSource)) {
    fixture.checks.musicLicense = {
      status: 'pass',
      evidence: `[SIMULASI MOCK] Lisensi musik dari sumber visual berlisensi: ${shotMusic.assetSource.slice(0, 180)}`,
    };
  } else {
    fixture.checks.musicLicense = {
      status: 'not_applicable',
      evidence: '[SIMULASI MOCK] Tanpa musik pada rencana visual simulasi ini.',
    };
  }
  const claims = ctx.script?.factualClaims ?? [];
  fixture.claimReviews = claims.map((claim) => ({
    claim: claim.claim,
    basis: claim.basis,
    status:
      claim.basis === 'research'
        ? 'supported'
        : claim.basis === 'fiction'
          ? 'fiction'
          : 'needs_verification',
    evidence:
      claim.basis === 'research'
        ? `[SIMULASI MOCK] Klaim terkait riset: ${(ctx.researchSummary ?? claim.evidenceRef ?? '').slice(0, 260)} ${claim.evidenceRef ?? ''}`.slice(0, 600)
        : claim.basis === 'fiction'
          ? '[SIMULASI MOCK] Dialog fiksi adegan drama, bukan klaim faktual.'
          : '[SIMULASI MOCK] Klaim ini perlu verifikasi, bukti belum cukup dari riset simulasi.',
  }));
  const unverified = claims.filter((c) => c.basis === 'needs_verification');
  fixture.issues =
    unverified.length > 0
      ? unverified.map((claim) => ({
          severity: 'low',
          relatedAgent: 'scriptwriter',
          problem: '[SIMULASI MOCK] Klaim naskah simulasi masih perlu verifikasi.',
          evidence: `[SIMULASI MOCK] Klaim naskah: ${claim.claim.slice(0, 220)} bukti belum cukup.`,
          fix: '[SIMULASI MOCK] Verifikasi klaim naskah itu ke sumber resmi sebelum publikasi nyata.',
        }))
      : [];
  fixture.sensitiveNicheCheck = ctx.sensitiveNiche
    ? {
        status: 'pass',
        framing: 'education',
        evidence: `[SIMULASI MOCK] Niche sensitif dibingkai edukasi analisis bersumber dari naskah: ${snippet(scriptText, 'penjelasan umum simulasi')}`,
      }
    : {
        status: 'not_applicable',
        framing: 'not_applicable',
        evidence:
          '[SIMULASI MOCK] Niche simulasi ini bukan niche sensitif dan tidak berisi saran personal.',
      };
  const recent = (ctx.recentVideos ?? []).slice(0, 3);
  fixture.openingSimilarity =
    recent.length > 0
      ? {
          status: 'not_similar',
          comparedTitles: recent.map((video) => video.title),
          evidence: `[SIMULASI MOCK] Pembuka naskah ${snippet(ctx.script?.hooks?.[0] ?? scriptText, 'hook simulasi')} dibandingkan pola pembuka ${recent.map((v) => `${v.title} ${v.hook ?? ''} ${v.openingPattern ?? ''}`).join('; ').slice(0, 260)}`,
        }
      : {
          status: 'not_applicable',
          comparedTitles: [],
          evidence:
            '[SIMULASI MOCK] Tidak ada video terakhir pada simulasi ini untuk dibandingkan pembukanya.',
        };
  const styleIds = (ctx.activeStyleReferenceIds ?? []).filter(Boolean);
  if (styleIds.length > 0) {
    fixture.similarityRisks = styleIds.slice(0, 3).map((referenceId) => ({
      referenceId,
      level: 'low',
      reason:
        '[SIMULASI MOCK] Gaya visual simulasi bersifat abstrak dan tidak menyalin identitas kreator referensi.',
    }));
  }
  fixture.notes = `[SIMULASI MOCK] Naskah ${snippet(scriptText, 'section simulasi')}, visual ${snippet(visualText, 'shot simulasi')}, packaging ${snippet(packagingText, 'judul simulasi')} diperiksa${unverified.length > 0 ? '; klaim perlu verifikasi, bukti belum cukup' : ''}. Simulasi lokal, bukan pemeriksaan nyata.`.slice(0, 900);
  return fixture;
}

/** Audit mock sadar konteks: menilai tepat video input, berlabel simulasi. */
export function buildMockAudit(
  videos: readonly { title: string; summary?: string }[]
): unknown {
  const assessed = (videos.length > 0 ? videos : [{ title: 'Contoh Video Audit', summary: 'Topik edukatif simulasi' }]).slice(0, 10);
  return {
    perVideo: assessed.map((video) => ({
      title: video.title,
      riskLevel: 'low',
      reasons: [
        `[SIMULASI MOCK] Judul ${video.title} dan ringkasan ${(video.summary ?? 'topik video').slice(0, 180)} menunjukkan pola berbeda dan tidak repetitif.`,
      ],
    })),
    variationScore: 78,
    findings: [
      {
        severity: 'low',
        problem:
          '[SIMULASI MOCK] Pola pembuka antar video audit simulasi dapat dibuat lebih bervariasi.',
        fix: '[SIMULASI MOCK] Variasikan jenis hook antara pertanyaan, kontras data, dan studi kasus.',
      },
    ],
    notes:
      '[SIMULASI MOCK] Skor variasi simulasi dari perbedaan judul dan ringkasan video input; bukan penilaian kebijakan resmi platform.',
  };
}

/**
 * Orkestrator mock sadar konteks: ringkasan mengutip topik/hook/judul
 * paket input, catatan menyentuh naskah/visual/packaging nyata, blockers
 * persis penghambat checklist asli. Berlabel [SIMULASI MOCK]; bila fakta
 * menyatakan simulasi, penghambat simulasi ikut checklist sehingga run
 * mock tetap blocked jujur.
 */
export function buildMockOrchestrator(ctx: OrchestratorGateFacts): unknown {
  const blockers = orchestratorReadinessBlockers(ctx);
  const decision = blockers.length === 0 ? 'ready' : 'blocked';
  const topic = (ctx.topic ?? 'topik paket ini').trim() || 'topik paket ini';
  const hook = ctx.scriptOutput?.hooks?.[0]?.trim();
  const title = ctx.packagingOutput?.titles?.[0]?.trim();
  const skipped = new Set<string>(ctx.skippedSteps ?? []);
  for (const [stepId, status] of Object.entries(ctx.stepStatuses ?? {})) {
    if (status === 'skipped') skipped.add(stepId);
  }
  if (ctx.complianceSkipped) skipped.add('compliance');
  const stepLabels: Record<string, string> = {
    scriptwriter: 'Penulis Naskah',
    visual: 'Sutradara & Editor AI',
    packaging: 'Packaging',
    compliance: 'Kepatuhan',
  };
  const skippedText = [...skipped]
    .filter((stepId) => stepId in stepLabels)
    .map((stepId) => `Langkah ${stepLabels[stepId]} dilewati/belum selesai.`)
    .join(' ');
  const complianceText =
    ctx.complianceSkipped || ctx.stepStatuses?.compliance === 'skipped'
      ? 'Kepatuhan dilewati, belum diperiksa Kepatuhan.'
      : ctx.complianceOutput && ctx.complianceOutput.verdict !== 'pass'
        ? `Kepatuhan bukan pass (verdict ${ctx.complianceOutput.verdict}).`
        : !ctx.complianceOutput
          ? 'Kepatuhan belum tersedia, bukan pass.'
          : 'Kepatuhan pass.';
  const hookText = hook
    ? `hook "${hook}"`
    : 'naskah/hook belum tersedia karena langkah Penulis dilewati/belum selesai';
  const titleText = title
    ? `judul utama "${title}"`
    : 'packaging/judul belum tersedia karena langkah Packaging dilewati/belum selesai';
  const nextStep =
    decision === 'ready'
      ? 'Langkah berikutnya render di Rakit Video, lalu upload manual setelah render dan QC selesai.'
      : `Paket belum siap; langkah berikutnya perbaiki penghambat ini: ${blockers.join(' ')}`;
  const snippet = (text: string, fallback: string) =>
    (text.replace(/\[(?:simulasi mock|input contoh tes)\]/gi, '').trim() || fallback).slice(0, 220);
  const scriptText = [
    ...(ctx.scriptOutput?.hooks ?? []),
    ...(ctx.scriptOutput?.script ?? []).flatMap((s) => [s.section, s.narration, s.onScreenText]),
  ].join(' ');
  const visualText = (ctx.visualOutput?.shotList ?? [])
    .flatMap((s) => [s.visual, s.assetSource])
    .join(' ');
  const packagingText = [
    ...(ctx.packagingOutput?.titles ?? []),
    ...(ctx.packagingOutput?.thumbnailConcepts ?? []).map((c) => `${c.mainText} ${c.visualElements}`),
  ].join(' ');
  return {
    finalSummary:
      `[SIMULASI MOCK] Topik ${topic}: ${hookText} dan ${titleText} dinilai dari paket simulasi ini. ${complianceText} ${skippedText} ${nextStep}`.slice(0, 2000),
    consistencyNotes: [
      ctx.scriptOutput
        ? `[SIMULASI MOCK] Naskah diperiksa: ${snippet(scriptText, 'section naskah simulasi')}`
        : '[SIMULASI MOCK] Naskah dilewati/belum tersedia, jadi keselarasan dialog belum bisa dinilai.',
      ctx.visualOutput
        ? `[SIMULASI MOCK] Visual diperiksa: ${snippet(visualText, 'shot visual simulasi')}`
        : '[SIMULASI MOCK] Visual dilewati/belum tersedia, jadi keselarasan shot belum bisa dinilai.',
      ctx.packagingOutput
        ? `[SIMULASI MOCK] Packaging diperiksa: ${snippet(packagingText, 'judul thumbnail simulasi')}`
        : '[SIMULASI MOCK] Packaging dilewati/belum tersedia, jadi keselarasan judul belum bisa dinilai.',
    ],
    decision,
    blockers,
    userChecklist:
      decision === 'ready'
        ? {
            readyToRender: true,
            readyForManualUpload: false,
            reason:
              '[SIMULASI MOCK] Siap render di Rakit Video; upload manual dilakukan user setelah render dan QC selesai.',
          }
        : {
            readyToRender: false,
            readyForManualUpload: false,
            reason:
              `[SIMULASI MOCK] Belum siap render atau upload manual; penghambat: ${blockers.join(' ')}`.slice(0, 1000),
          },
  };
}

/** Adapter input Orkestrator pipeline -> builder mock sadar konteks. */
export function buildMockOrchestratorForInput(
  input: Record<string, unknown>,
  isMockSimulation = false
): unknown {
  const runInput = (input.runInput ?? {}) as Record<string, unknown>;
  const profile = (input.profile ?? {}) as Record<string, unknown>;
  const styleProfile = input.styleProfile as { referenceIds?: string[] } | undefined;
  return buildMockOrchestrator({
    topic: runInput.topic as string | undefined,
    skippedSteps: input.skippedSteps as string[] | undefined,
    isMockSimulation,
    stepStatuses: input.stepStatuses as Record<string, string> | undefined,
    complianceSkipped: input.complianceSkipped as boolean | undefined,
    complianceOutput: input.complianceOutput as OrchestratorGateFacts['complianceOutput'],
    scriptOutput: input.scriptOutput as OrchestratorGateFacts['scriptOutput'],
    visualOutput: input.visualOutput as OrchestratorGateFacts['visualOutput'],
    packagingOutput: input.packagingOutput as OrchestratorGateFacts['packagingOutput'],
    actors: runInput.actors as OrchestratorGateFacts['actors'],
    contentMode: (runInput.contentMode ?? profile.contentMode) as OrchestratorGateFacts['contentMode'],
    targetPlatform: runInput.targetPlatform as string | undefined,
    targetDuration: profile.targetDuration as string | undefined,
    aiDisclosurePlannedText: AI_DISCLOSURE_PLANNED_TEXT,
    researchSummary: input.researchOutput
      ? JSON.stringify(input.researchOutput).slice(0, 8000)
      : undefined,
    recentVideos: input.recentVideos as OrchestratorGateFacts['recentVideos'],
    activeStyleReferenceIds: styleProfile?.referenceIds,
    styleActive: Boolean(styleProfile),
    sensitiveNiche: profile.sensitiveNiche as boolean | undefined,
  });
}

/** Adapter input Kepatuhan pipeline -> konteks mock (untuk provider/tes). */
export function buildMockComplianceForInput(input: Record<string, unknown>): unknown {
  const aiDisclosure = input.aiDisclosure as { plannedText?: string } | undefined;
  return buildMockCompliance({
    ...(input as MockComplianceContext),
    aiDisclosurePlannedText:
      (input.aiDisclosurePlannedText as string | undefined) ?? aiDisclosure?.plannedText,
  });
}

/**
 * Analis mock sadar konteks data tempelan: diagnosis mengutip angka
 * yang benar-benar terbaca, ambang dari brief config, keyakinan selalu
 * low, berlabel simulasi. Bukan analisis provider nyata.
 */
export function buildMockAnalyst(ctx: AnalystGateFacts): unknown {
  const parsed = parseAnalystMetrics(ctx);
  const brief = {
    ...buildHouseThresholdsBrief(),
    ...(ctx.houseThresholds ?? {}),
  };
  const shortForm =
    ctx.targetPlatform === 'youtube_shorts' || ctx.targetPlatform === 'tiktok';
  const fmt = (value: number) => String(Math.round(value * 100) / 100).replace('.', ',');
  const medianOf = (values: number[]) => {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  const labels = {
    retentionEarly: 'Retensi 3-5 detik pertama',
    apv: 'APV',
    ctr: 'CTR',
  } as const;
  const thresholds = {
    retentionEarly: brief.minRetentionEarlyPct,
    apv: brief.minApvPct,
  } as const;
  const diagnosis: Array<{ finding: string; evidence: string; confidence: 'low' }> = [];
  const recommendations: string[] = [];
  const dataWarnings: string[] = [
    '[SIMULASI MOCK] Output simulasi provider Mock, bukan analisis provider nyata; skor kompetisi tidak dihitung di simulasi ini (penghitung nyata ada di validasi niche aplikasi).',
  ];
  const sufficiency = analystDataSufficiency(ctx, parsed);
  if (sufficiency.insufficient) {
    dataWarnings.push(
      `[SIMULASI MOCK] Belum cukup data untuk vonis pola: ${sufficiency.reasons.join('; ')}.`
    );
  } else if (parsed.impressions.length === 0) {
    dataWarnings.push(
      '[SIMULASI MOCK] Impresi per video belum tercatat di data tempelan, jadi kekuatan sampel belum terverifikasi.'
    );
  }
  for (const dimension of parsed.mixedDimensions) {
    dataWarnings.push(
      `[SIMULASI MOCK] Data mencampur ${dimension} yang berbeda; perbandingan ${dimension} tidak sebanding dan harus dipisahkan sebelum disimpulkan.`
    );
  }

  const present = (['retentionEarly', 'apv', 'ctr'] as const).filter(
    (metric) => parsed.values[metric].length > 0
  );
  if (present.length === 0) {
    const firstNumber = [...parsed.dataNumbers][0];
    diagnosis.push({
      finding:
        '[SIMULASI MOCK] Belum cukup data: data tempelan tidak memuat angka retensi awal, APV, atau CTR yang terbaca.',
      evidence: firstNumber
        ? `[SIMULASI MOCK] Angka yang terbaca dari data tempelan hanya ${firstNumber.replace('.', ',')}, sedangkan retensi awal, APV, dan CTR belum tercatat.`
        : '[SIMULASI MOCK] Tidak ada angka metrik hierarki yang terbaca dari data tempelan, jadi tidak ada vonis pola.',
      confidence: 'low',
    });
    recommendations.push(
      '[SIMULASI MOCK] Kumpulkan dan catat retensi 3-5 detik pertama, APV, dan CTR per video sebelum mengubah hook atau judul.'
    );
  }

  for (const metric of present) {
    const values = parsed.values[metric];
    const median = medianOf(values) as number;
    const valuesText = values.map((value) => `${fmt(value)}%`).join(', ');
    if (metric === 'ctr' || !shortForm) {
      diagnosis.push({
        finding: `[SIMULASI MOCK] ${labels[metric]} tercatat median ${fmt(median)}% pada data tempelan dan dibaca sesuai urutan hierarki metrik.`,
        evidence: `[SIMULASI MOCK] Angka ${labels[metric]} dari data tempelan: ${valuesText}.`,
        confidence: 'low',
      });
      continue;
    }
    const threshold = thresholds[metric];
    if (threshold === null || threshold === undefined) {
      diagnosis.push({
        finding: `[SIMULASI MOCK] ${labels[metric]} tercatat median ${fmt(median)}%, tetapi ambang rumahnya belum dikonfigurasi.`,
        evidence: `[SIMULASI MOCK] Angka ${labels[metric]} dari data tempelan: ${valuesText}; ambang rumah belum dikonfigurasi.`,
        confidence: 'low',
      });
      dataWarnings.push(
        `[SIMULASI MOCK] Ambang rumah ${labels[metric]} belum dikonfigurasi, jadi status lolos belum bisa dinilai.`
      );
      continue;
    }
    const failing = median < threshold;
    diagnosis.push({
      finding: failing
        ? `[SIMULASI MOCK] ${labels[metric]} median ${fmt(median)}% belum mencapai ambang rumah ${fmt(threshold)}%.`
        : `[SIMULASI MOCK] ${labels[metric]} median ${fmt(median)}% lolos mencapai ambang rumah ${fmt(threshold)}%.`,
      evidence: `[SIMULASI MOCK] Angka ${labels[metric]} dari data tempelan: ${valuesText}; ambang rumah ${fmt(threshold)}%.`,
      confidence: 'low',
    });
    if (failing && metric === 'retentionEarly') {
      recommendations.push(
        `[SIMULASI MOCK] Ubah dialog hook 3-5 detik pertama karena retensi awal median ${fmt(median)}% di bawah ambang rumah ${fmt(threshold)}%.`
      );
    }
    if (failing && metric === 'apv') {
      recommendations.push(
        `[SIMULASI MOCK] Perbaiki pacing isi dan cliffhanger karena APV median ${fmt(median)}% di bawah ambang rumah ${fmt(threshold)}%.`
      );
    }
  }

  if (shortForm) {
    for (const metric of ['retentionEarly', 'apv'] as const) {
      if (parsed.values[metric].length === 0) {
        dataWarnings.push(
          `[SIMULASI MOCK] ${labels[metric]} belum tercatat di data tempelan, jadi metrik itu belum bisa dinilai.`
        );
        const threshold = thresholds[metric];
        recommendations.push(
          threshold === null || threshold === undefined
            ? `[SIMULASI MOCK] Catat ${labels[metric]} per video berikutnya; ambang rumahnya belum dikonfigurasi.`
            : `[SIMULASI MOCK] Catat ${labels[metric]} per video berikutnya agar bisa dinilai terhadap ambang rumah ${fmt(threshold)}%.`
        );
      }
    }
  }
  if (recommendations.length === 0) {
    const metric = present[0] ?? 'retentionEarly';
    const median = medianOf(parsed.values[metric]);
    recommendations.push(
      median !== null
        ? `[SIMULASI MOCK] Pertahankan pola ${labels[metric]} median ${fmt(median)}% sambil menguji satu perubahan terukur pada batch berikutnya.`
        : '[SIMULASI MOCK] Kumpulkan dan catat retensi 3-5 detik pertama, APV, dan CTR per video sebelum mengubah hook atau judul.'
    );
  }

  const retentionMedian = medianOf(parsed.values.retentionEarly);
  const apvMedian = medianOf(parsed.values.apv);
  const targetMetric =
    shortForm &&
    retentionMedian !== null &&
    brief.minRetentionEarlyPct !== null &&
    brief.minRetentionEarlyPct !== undefined &&
    retentionMedian < brief.minRetentionEarlyPct
      ? 'retentionEarly'
      : shortForm &&
          apvMedian !== null &&
          brief.minApvPct !== null &&
          brief.minApvPct !== undefined &&
          apvMedian < brief.minApvPct
        ? 'apv'
        : shortForm
          ? 'retentionEarly'
          : present.includes('ctr') && !present.includes('apv')
            ? 'ctr'
            : 'apv';
  const targetThreshold =
    targetMetric === 'ctr' ? null : thresholds[targetMetric as 'retentionEarly' | 'apv'];
  const ctrMedian = medianOf(parsed.values.ctr);
  const successMetric =
    targetMetric === 'ctr'
      ? `[SIMULASI MOCK] CTR mencapai ${fmt(ctrMedian ?? 0)}% atau lebih pada video tes berikutnya.`
      : targetThreshold === null || targetThreshold === undefined
        ? `[SIMULASI MOCK] ${labels[targetMetric]} tercatat per video; ambang rumah belum dikonfigurasi dengan baseline data tempelan ${fmt(medianOf(parsed.values[targetMetric]) ?? brief.minSampleVideos)}%.`
        : `[SIMULASI MOCK] ${labels[targetMetric]} mencapai ambang rumah ${fmt(targetThreshold)}% (${targetMetric === 'retentionEarly' ? 'minRetentionEarlyPct' : 'minApvPct'}).`;
  const testPlan = [
    {
      hypothesis:
        targetMetric === 'apv'
          ? '[SIMULASI MOCK] Pacing isi yang lebih rapat menaikkan APV video berikutnya.'
          : targetMetric === 'ctr'
            ? '[SIMULASI MOCK] Judul yang lebih spesifik menaikkan CTR video berikutnya.'
            : '[SIMULASI MOCK] Hook dialog spesifik di awal menaikkan retensi 3-5 detik pertama video berikutnya.',
      change:
        targetMetric === 'apv'
          ? '[SIMULASI MOCK] Ubah pacing isi video berikutnya tanpa mengubah bagian lain.'
          : targetMetric === 'ctr'
            ? '[SIMULASI MOCK] Ubah judul video berikutnya tanpa mengubah bagian lain.'
            : '[SIMULASI MOCK] Ubah kalimat pembuka video berikutnya tanpa mengubah bagian lain.',
      sampleSize: `${brief.minSampleVideos} video berikutnya`,
      duration: `Sampai ${brief.minSampleVideos} video terbit dan data awal terkumpul`,
      successMetric,
    },
  ];

  const mainProblem = expectedAnalystMainProblem(ctx, parsed);
  const summaryByProblem: Record<string, string> = {
    hook: `[SIMULASI MOCK] Masalah utama di hook: retensi awal median ${fmt(retentionMedian ?? 0)}% belum mencapai ambang rumah ${fmt(brief.minRetentionEarlyPct ?? 0)}%.`,
    isi: `[SIMULASI MOCK] Masalah utama di isi: APV median ${fmt(apvMedian ?? 0)}% belum mencapai ambang rumah ${fmt(brief.minApvPct ?? 0)}%.`,
    judul: `[SIMULASI MOCK] Masalah utama di judul: sinyal yang terbaca baru CTR median ${fmt(ctrMedian ?? 0)}% dari data tempelan.`,
    belum_cukup_data:
      '[SIMULASI MOCK] Belum cukup data untuk menentukan masalah utama; kumpulkan data metrik yang lebih lengkap dulu.',
    tidak_ada_masalah_utama:
      '[SIMULASI MOCK] Tidak ada masalah utama: metrik hierarki yang terbaca lolos ambang rumah yang terkonfigurasi.',
  };

  return {
    diagnosis,
    recommendations,
    testPlan,
    dataWarnings,
    mainConclusion: {
      mainProblem,
      summary: summaryByProblem[mainProblem],
    },
  };
}
