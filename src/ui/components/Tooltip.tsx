import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { HelpCircle } from 'lucide-react';

export interface TooltipProps {
  text: string;
  label?: string;
  position?: 'top' | 'bottom' | 'left' | 'right';
  /** Tampilkan teks "Panduan" di samping ikon ? (bukan ikon doang). */
  showLabel?: boolean;
  /** Teks pill yang terlihat; pakai bila dua panduan berdampingan harus beda. */
  visibleText?: string;
}

interface PopoverCoords {
  left: number;
  top: number;
  width: number;
}

/**
 * Panduan kecil di samping label/tombol.
 *
 * Popover diposisikan `fixed` dan dijepit (clamp) ke dalam viewport,
 * jadi tidak kepotong tepi kanan/kiri layar dan tidak tertutup
 * overflow induk — perilaku sama di semua tempat (konsisten).
 */
export const Tooltip: React.FC<TooltipProps> = ({
  text,
  label = 'Panduan fitur',
  position = 'top',
  showLabel = false,
  visibleText,
}) => {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [clickOpen, setClickOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  const containerRef = useRef<HTMLSpanElement>(null);
  const popoverRef = useRef<HTMLSpanElement>(null);
  const pointerDownRef = useRef(false);
  const tooltipId = useId();

  const open = hoverOpen || focusOpen || clickOpen;

  useEffect(() => {
    if (!open) return;

    const handlePointerDownOutside = (e: PointerEvent) => {
      if (
        containerRef.current &&
        e.target instanceof Node &&
        !containerRef.current.contains(e.target)
      ) {
        setClickOpen(false);
        setFocusOpen(false);
        setHoverOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setClickOpen(false);
        setFocusOpen(false);
        setHoverOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDownOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    const place = () => {
      const anchor = containerRef.current;
      const popover = popoverRef.current;
      if (!anchor || !popover) return;
      const pad = 12;
      const gap = 8;
      const width = Math.min(256, window.innerWidth - pad * 2);
      const height = popover.offsetHeight || 80;
      const rect = anchor.getBoundingClientRect();

      let left = rect.left + rect.width / 2 - width / 2;
      let top = rect.top - height - gap;
      if (position === 'bottom') {
        top = rect.bottom + gap;
      } else if (position === 'right') {
        left = rect.right + gap;
        top = rect.top + rect.height / 2 - height / 2;
        if (left + width > window.innerWidth - pad) {
          // Tidak muat di kanan: taruh di bawah tombol.
          left = rect.left + rect.width / 2 - width / 2;
          top = rect.bottom + gap;
        }
      } else if (position === 'left') {
        left = rect.left - width - gap;
        top = rect.top + rect.height / 2 - height / 2;
        if (left < pad) {
          left = rect.left + rect.width / 2 - width / 2;
          top = rect.bottom + gap;
        }
      }
      // Jepit ke viewport: tidak kepotong tepi mana pun.
      left = Math.max(pad, Math.min(left, window.innerWidth - width - pad));
      top = Math.max(pad, Math.min(top, window.innerHeight - height - pad));
      setCoords((prev) =>
        prev && prev.left === left && prev.top === top && prev.width === width
          ? prev
          : { left, top, width }
      );
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, position, text]);

  return (
    <span
      ref={containerRef}
      className="relative inline-flex items-center align-middle"
      onMouseEnter={() => setHoverOpen(true)}
      onMouseLeave={() => setHoverOpen(false)}
    >
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onPointerDown={() => {
          pointerDownRef.current = true;
        }}
        onClick={(e) => {
          e.stopPropagation();
          // Klik = tempel terbuka sampai diklik lagi / klik di luar / Esc.
          // Hover hanya pratinjau; jangan sampai klik membuka lalu
          // mouse-leave menutupnya sendiri tanpa penjelasan.
          setClickOpen((prev) => !prev);
          setHoverOpen(false);
        }}
        onFocus={() => {
          if (!pointerDownRef.current) {
            setFocusOpen(true);
          }
          pointerDownRef.current = false;
        }}
        onBlur={() => {
          // Hanya pratinjau fokus yang ditutup saat blur. Info yang dibuka
          // dengan klik tetap terbuka sampai diklik lagi / klik di luar /
          // Esc — tidak menutup sendiri.
          setFocusOpen(false);
        }}
        className={
          showLabel
            ? 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:border-sky-500/50 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 transition-colors'
            : 'inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 transition-colors'
        }
      >
        <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {showLabel && <span>{visibleText ?? 'Panduan'}</span>}
      </button>

      {open && (
        <span
          ref={popoverRef}
          id={tooltipId}
          role="tooltip"
          style={
            coords
              ? { left: coords.left, top: coords.top, width: coords.width }
              : { left: 12, top: 12, width: 256, visibility: 'hidden' }
          }
          className="pointer-events-none fixed z-50 max-h-[calc(100vh-1.5rem)] overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-normal leading-relaxed text-slate-200 shadow-xl"
        >
          {text}
        </span>
      )}
    </span>
  );
};
