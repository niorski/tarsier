import React, { useEffect, useRef, useState } from 'react';
import { Clock, LocateFixed, Search, SlidersHorizontal, X } from 'lucide-react';
import { FEATURED_CITIES, searchLocations, type GeocodeMatch } from '../data/geocoder';
import { ACTIVITIES, searchActivities, SUGGESTED_ACTIVITY_IDS } from '../thermal/activities';
import { useMapStore } from '../store/useMapStore';
import { AboutButton } from './AboutButton';
import { COPY } from './copy';
import { TarsierMark } from './TarsierMark';

interface TopBarProps {
  optionsOpen: boolean;
  onToggleOptions: () => void;
  onSelectLocation?: (match: GeocodeMatch) => void;
}

export const TopBar: React.FC<TopBarProps> = ({ optionsOpen, onToggleOptions, onSelectLocation }) => {
  const requestFlyTo = useMapStore((s) => s.requestFlyTo);
  const showToast = useMapStore((s) => s.showToast);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodeMatch[]>([...FEATURED_CITIES]);
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  const setActivityId = useMapStore((s) => s.setActivityId);
  const activities = query.trim()
    ? searchActivities(query)
    : ACTIVITIES.filter((a) => SUGGESTED_ACTIVITY_IDS.includes(a.id));

  const searchBoxRef = useRef<HTMLDivElement>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([...FEATURED_CITIES]);
      return;
    }

    const timer = setTimeout(() => {
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      searchLocations(trimmed, ctrl.signal)
        .then((matches) => {
          if (!ctrl.signal.aborted) setResults(matches);
        })
        .catch(() => undefined);
    }, 320);

    return () => clearTimeout(timer);
  }, [query]);

  const handleSelectMatch = (m: GeocodeMatch) => {
    requestFlyTo([m.lng, m.lat], m.zoomHint);
    onSelectLocation?.(m);
    setQuery(m.name);
    setIsSearchOpen(false);
  };

  const handleSelectActivity = (id: string) => {
    setActivityId(id);
    setQuery('');
    setIsSearchOpen(false);
  };

  const handleMyLocation = () => {
    if (!navigator.geolocation) {
      showToast('warning', 'Geolocation unavailable in this browser');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lngLat: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        requestFlyTo(lngLat, 13);
        onSelectLocation?.({
          id: 'my-loc',
          name: 'My Location',
          subtitle: 'Device GPS',
          lat: lngLat[1],
          lng: lngLat[0],
          zoomHint: 13,
          source: 'coordinates',
        });
      },
      () => {
        showToast('warning', 'Location permission denied — use search or presets');
      },
      { enableHighAccuracy: false, timeout: 6000 }
    );
  };

  return (
    <header className="pointer-events-none fixed top-2.5 right-2.5 left-2.5 z-[35] flex items-center gap-1.5">
      <div className="pointer-events-auto flex min-w-0 flex-1 items-center gap-1.5 md:flex-initial">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            requestFlyTo([120.9842, 14.5995], 11);
          }}
          className="hc-panel flex h-11 shrink-0 items-center gap-2.5 rounded-xl px-2 transition hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 md:px-3"
          title="Tarsier — back to Metro Manila"
          aria-label="Tarsier, back to Metro Manila"
        >
          <TarsierMark className="h-7 w-7" />
          <div className="hidden leading-tight md:block">
            <h1 className="font-display m-0 text-sm font-bold tracking-tight">TARSIER</h1>
            <p className="text-[10px] font-medium tracking-wide uppercase opacity-80">
              Heat map
            </p>
          </div>
        </a>

        {/* Search Input & Autocomplete */}
        <div ref={searchBoxRef} className="relative min-w-0 flex-1 md:w-72 md:flex-none lg:w-80">
          <div className="hc-panel flex h-11 items-center gap-2 rounded-xl px-3">
            <Search className="h-4 w-4 shrink-0 opacity-70" aria-hidden="true" />
            <input
              id="hc-search-input"
              type="text"
              value={query}
              onFocus={() => setIsSearchOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setIsSearchOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setIsSearchOpen(false);
                if (e.key !== 'Enter') return;
                // Enter takes the first line of the list
                if (query.trim() && activities[0]) handleSelectActivity(activities[0].id);
                else if (results[0]) handleSelectMatch(results[0]);
              }}
              placeholder={
                window.matchMedia('(min-width: 768px)').matches
                  ? COPY.search.placeholder
                  : COPY.search.placeholderShort
              }
              className="w-full min-w-0 bg-transparent text-sm font-medium outline-none placeholder:text-[var(--hc-text-muted)]"
              aria-label={COPY.search.label}
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setResults([...FEATURED_CITIES]);
                }}
                className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md opacity-70 hover:opacity-100"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {isSearchOpen && (
            <div className="hc-panel-elevated hc-scrollbar absolute top-12 left-0 z-50 max-h-72 w-full min-w-[min(17rem,calc(100vw-5rem))] overflow-y-auto rounded-xl p-1.5">
              {activities.length > 0 && (
                <div id="hc-search-activities" role="group" aria-label={COPY.search.activities} className="mb-1">
                  <div className="px-2.5 py-1 text-[11px] font-semibold tracking-wider uppercase opacity-70">
                    {COPY.search.activities}
                  </div>
                  {activities.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      data-activity={a.id}
                      onClick={() => handleSelectActivity(a.id)}
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold transition hover:bg-black/5 dark:hover:bg-white/5"
                    >
                      <Clock className="h-4 w-4 shrink-0 text-orange-700 dark:text-orange-400" aria-hidden="true" />
                      {a.name}
                    </button>
                  ))}
                </div>
              )}
              <div className="px-2.5 py-1 text-[11px] font-semibold tracking-wider uppercase opacity-70">
                {query.trim() ? 'Matching places' : 'Popular places'}
              </div>
              {results.length === 0 ? (
                <div className="px-3 py-2.5 text-xs opacity-75">No matching places found.</div>
              ) : (
                results.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleSelectMatch(m)}
                    className="flex min-h-11 w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{m.name}</div>
                      <div className="truncate text-xs opacity-75">{m.subtitle}</div>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
        <button
          id="hc-my-location-btn"
          type="button"
          onClick={handleMyLocation}
          className="hc-panel flex h-11 w-11 items-center justify-center rounded-xl transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600"
          title="Jump to my location"
          aria-label="My location"
        >
          <LocateFixed className="h-5 w-5 text-orange-700 dark:text-orange-400" />
        </button>

        <AboutButton id="hc-about-header-btn" className="hidden md:flex" />

        <button
          id="hc-options-btn"
          type="button"
          onClick={onToggleOptions}
          aria-expanded={optionsOpen}
          aria-controls="hc-options-panel"
          aria-label={COPY.options.buttonAria}
          className={`hc-panel flex h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 ${
            optionsOpen ? 'ring-2 ring-orange-600/80 dark:ring-orange-400/80' : 'hover:opacity-90'
          }`}
        >
          <SlidersHorizontal className="h-4 w-4 text-orange-700 dark:text-orange-400" aria-hidden="true" />
          <span>{COPY.options.button}</span>
        </button>
      </div>
    </header>
  );
};
