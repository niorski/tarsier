import React, { useEffect } from 'react';
import { MapPin, X } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { AboutButton } from './AboutButton';
import { COPY } from './copy';

/**
 * Turns on "the next tap drops the pin". Ordinary taps never pin anything. On phones the same row
 * holds the About button at its left end, hidden while pin mode needs the width.
 */
export const PinButton: React.FC = () => {
  const isPlacingPin = useMapStore((s) => s.isPlacingPin);
  const setPlacingPin = useMapStore((s) => s.setPlacingPin);
  const hasPin = useMapStore((s) => s.inspected !== null || s.activityId !== null || s.calendarOpen);

  useEffect(() => {
    document.getElementById('hc-map-canvas')?.classList.toggle('hc-placing-pin', isPlacingPin);
    if (!isPlacingPin) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPlacingPin(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPlacingPin, setPlacingPin]);

  return (
    <div
      className={`flex shrink-0 items-center justify-end gap-2 ${
        hasPin && !isPlacingPin ? 'max-md:hidden' : ''
      }`}
    >
      {!isPlacingPin && <AboutButton id="hc-about-phone-btn" className="mr-auto flex md:hidden" />}
      <button
        id="hc-pin-btn"
        type="button"
        aria-pressed={isPlacingPin}
        title={isPlacingPin ? COPY.pin.cancel : COPY.pin.buttonHint}
        onClick={() => setPlacingPin(!isPlacingPin)}
        className={`pointer-events-auto flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 ${
          isPlacingPin
            ? 'bg-slate-900 text-white shadow-lg dark:bg-slate-100 dark:text-slate-900'
            : 'hc-panel hover:opacity-90'
        }`}
      >
        <MapPin className={`h-4 w-4 ${isPlacingPin ? '' : 'text-orange-700 dark:text-orange-400'}`} aria-hidden="true" />
        <span role={isPlacingPin ? 'status' : undefined}>{isPlacingPin ? COPY.pin.placing : COPY.pin.button}</span>
        {isPlacingPin && <X className="h-4 w-4" aria-label={COPY.pin.cancel} />}
      </button>
    </div>
  );
};
