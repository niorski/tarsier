import React, { useEffect } from 'react';
import { MapPin, X } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { COPY } from './copy';

/** Turns on "the next tap drops the pin". Ordinary taps never pin anything. */
export const PinButton: React.FC = () => {
  const isPlacingPin = useMapStore((s) => s.isPlacingPin);
  const setPlacingPin = useMapStore((s) => s.setPlacingPin);
  const hasPin = useMapStore((s) => s.inspected !== null);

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
    <button
      id="hc-pin-btn"
      type="button"
      aria-pressed={isPlacingPin}
      title={isPlacingPin ? COPY.pin.cancel : COPY.pin.buttonHint}
      onClick={() => setPlacingPin(!isPlacingPin)}
      className={`pointer-events-auto flex h-11 shrink-0 items-center gap-1.5 self-end rounded-xl px-3 text-sm font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 ${
        isPlacingPin
          ? 'bg-slate-900 text-white shadow-lg dark:bg-slate-100 dark:text-slate-900'
          : `hc-panel hover:opacity-90 ${hasPin ? 'max-md:hidden' : ''}`
      }`}
    >
      <MapPin className={`h-4 w-4 ${isPlacingPin ? '' : 'text-orange-700 dark:text-orange-400'}`} aria-hidden="true" />
      <span role={isPlacingPin ? 'status' : undefined}>{isPlacingPin ? COPY.pin.placing : COPY.pin.button}</span>
      {isPlacingPin && <X className="h-4 w-4" aria-label={COPY.pin.cancel} />}
    </button>
  );
};
