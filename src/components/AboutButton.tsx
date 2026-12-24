import React from 'react';
import { Info } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { COPY } from './copy';

/** Opens the About page. Placed in the header on computers and beside "Pin a place" on phones. */
export const AboutButton: React.FC<{ id: string; className?: string }> = ({ id, className = '' }) => {
  const setAboutOpen = useMapStore((s) => s.setAboutOpen);
  return (
    <button
      id={id}
      type="button"
      data-about-opener
      aria-haspopup="dialog"
      title={COPY.about.buttonHint}
      onClick={() => setAboutOpen(true)}
      className={`hc-panel pointer-events-auto h-11 min-w-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-bold transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 ${className}`}
    >
      <Info className="h-4 w-4 text-orange-700 dark:text-orange-400" aria-hidden="true" />
      <span>{COPY.about.button}</span>
    </button>
  );
};
