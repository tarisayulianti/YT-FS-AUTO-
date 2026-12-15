import React, { useEffect, useState } from 'react';
import { Square, Volume2 } from 'lucide-react';

/** Kalimat contoh yang dibacakan pratinjau suara browser. */
export const VOICE_PREVIEW_SAMPLE =
  'Halo, ini contoh suara aktor untuk video berikutnya.';

function speechSupported(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof window.speechSynthesis?.speak === 'function'
    );
  } catch {
    return false;
  }
}

/**
 * Tombol "Dengar contoh suara" memakai suara bawaan browser
 * (speechSynthesis) — gratis, lokal, tanpa memanggil API berbayar apa pun.
 * Jujur di label: ini BUKAN suara ElevenLabs asli. Suara ElevenLabs asli
 * baru terdengar saat TTS dibuat di Rakit Video.
 */
export const VoicePreviewButton: React.FC<{
  sampleText?: string;
  characterName?: string;
}> = ({ sampleText, characterName }) => {
  const [supported] = useState(speechSupported);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () => () => {
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // Abaikan; pratinjau memang tidak tersedia di lingkungan ini.
      }
    },
    []
  );

  if (!supported) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled
          title="Pratinjau suara belum bisa di browser ini."
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-400 disabled:opacity-60"
        >
          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Dengar contoh suara</span>
        </button>
        <span className="text-[11px] text-amber-200">
          Belum bisa: pratinjau suara tidak tersedia di browser ini.
        </span>
        <span className="text-[11px] text-slate-400">
          Pratinjau suara browser, bukan suara ElevenLabs asli.
        </span>
      </span>
    );
  }

  const text =
    sampleText ??
    (characterName?.trim()
      ? `Halo, saya ${characterName.trim()}. Ini contoh suara untuk video berikutnya.`
      : VOICE_PREVIEW_SAMPLE);

  const handleToggle = () => {
    setError(null);
    if (playing) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Abaikan.
      }
      setPlaying(false);
      return;
    }
    try {
      const voices = window.speechSynthesis.getVoices?.() ?? [];
      if (voices.length === 0) {
        // Browser belum memuat daftar suara (sering di Chrome/HP saat baru
        // dibuka). Minta muat, lalu beri tahu cara pakainya — jangan
        // tampilkan error generik yang membingungkan.
        window.speechSynthesis.onvoiceschanged = () => {
          window.speechSynthesis.onvoiceschanged = null;
        };
        window.speechSynthesis.getVoices?.();
        setError(
          'Suara browser belum siap. Tunggu sebentar lalu klik lagi; bila tetap gagal, browser ini tidak punya suara bawaan — suara ElevenLabs asli baru terdengar saat TTS dibuat di Rakit Video.'
        );
        return;
      }
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'id-ID';
      const idVoice = voices.find((v) => v.lang?.toLowerCase().startsWith('id'));
      if (idVoice) utterance.voice = idVoice;
      utterance.onstart = () => setPlaying(true);
      utterance.onend = () => setPlaying(false);
      utterance.onerror = (event) => {
        setPlaying(false);
        // 'canceled'/'interrupted' muncul saat cancel() dipanggil sebelum
        // speak() — itu bukan kegagalan, jangan tampilkan error.
        if (event.error === 'canceled' || event.error === 'interrupted') return;
        setError(
          'Pratinjau suara gagal diputar di browser ini. Coba klik lagi, atau pakai browser lain; suara ElevenLabs asli baru terdengar saat TTS dibuat di Rakit Video.'
        );
      };
      window.speechSynthesis.resume?.();
      window.speechSynthesis.speak(utterance);
      setPlaying(true);
    } catch {
      setPlaying(false);
      setError(
        'Pratinjau suara gagal diputar di browser ini. Coba klik lagi, atau pakai browser lain; suara ElevenLabs asli baru terdengar saat TTS dibuat di Rakit Video.'
      );
    }
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={handleToggle}
        className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/20"
      >
        {playing ? (
          <Square className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{playing ? 'Berhenti' : 'Dengar contoh suara'}</span>
      </button>
      <span className="text-[11px] text-slate-400">
        Pratinjau suara browser, bukan suara ElevenLabs asli.
      </span>
      {error && (
        <span role="alert" className="text-[11px] text-rose-300">
          {error}
        </span>
      )}
    </span>
  );
};
