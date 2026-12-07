export interface QaFinalChecklistItem {
  id: string;
  category: 'music_license' | 'ai_label' | 'content_policy';
  title: string;
  description: string;
  required: boolean;
}

export const QA_FINAL_CHECKLIST: QaFinalChecklistItem[] = [
  {
    id: 'music_license_yt_audio_library',
    category: 'music_license',
    title: 'Lisensi Musik & Audio',
    description:
      'Sumber wajib YouTube Audio Library (filter "Attribution not required") atau trek CC-BY dengan kredit wajib di deskripsi. Setiap trek musik wajib mencatat bukti lisensi (ID/URL, tanggal unduh). Tanpa bukti lisensi tercatat → FAIL.',
    required: true,
  },
  {
    id: 'ai_label_required',
    category: 'ai_label',
    title: 'Label Konten Sintetis / AI',
    description: 'Pernyataan label konten AI/sintetis wajib dicantumkan pada metadata publikasi video.',
    required: true,
  },
  {
    id: 'youtube_ai_content_policy',
    category: 'content_policy',
    title: 'Kebijakan Konten AI YouTube',
    description:
      'Konten tidak melanggar kebijakan representasi realistis atau manipulasi menyesatkan dari YouTube AI Content Policy.',
    required: true,
  },
];
